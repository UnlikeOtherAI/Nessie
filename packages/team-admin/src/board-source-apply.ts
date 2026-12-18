import { isLiveCompletionDenied } from './ticket-live-verification-state.js'
import type { BoardSourceResultAuthority } from './board-source-result-authority.js'
import { Prisma, type PrismaClient, type TaskStatus } from '@prisma/client'
import {
  type NormalisedItem,
  itemFingerprint,
} from '@nessie/board-sources'
import { renumberTicketWorkQueuesForTaskInTransaction } from '@nessie/executor-manage'
import {
  type BoardSourceFieldMapping,
  BoardSourceFieldMappingSchema,
  type BoardSourceStateMapping,
  BoardSourceStateMappingsSchema,
  type ColumnCategory,
  linearIssueDestination, parseLinearBoardConfig,
} from '@nessie/schemas'

import { applyFieldMappings } from './board-source-fields.js'
import { loadStoredAssetUrls, rewriteProviderUrls } from './board-source-apply-activity.js'
import { recordInboundItemEvents } from './board-source-apply-events.js'
import { lockTicketForWork } from './ticket-work-lock.js'
import { withLockedInboundItem, type LockedBoardSource, type LockedSourceLink } from './board-source-item-lock.js'
import { createLinearSourceAuthorityReader, assertLinearSourceAuthoritySnapshot, type LinearSourceAuthoritySnapshot }
  from './linear-source-authority-snapshot.js'
import { canModifyProject } from './resource-authority.js'
import { linearSourceFieldMappings } from './linear-source-fields.js'
import { reconcileLinearTaskPlacements, rehomeLinearTask } from './linear-task-route.js'
import { applyTicketWorkAssignment } from './ticket-work-teardown.js'
import { managedLocalPin, readManagedOutcome, reconcileManagedOutcome } from './linear-managed-outcome.js'
import { syncTaskSourceLabels } from './board-source-labels.js'
export * from './board-source-labels.js'

/**
 * Turning one external item into one Nessie task.
 *
 * Shared rather than worker-only because the API applies the vendor's echo on a
 * write-back through exactly this function — the mirror is always written from
 * what the provider actually stored, never from what was asked for.
 */

export type BoardSourceApplyContext = {
  sourceAuthority?: BoardSourceResultAuthority
  id: string
  organizationId: string
  projectId: string
  provider: string
  stateMapping: BoardSourceStateMapping[]
  fieldMappings: BoardSourceFieldMapping[]
  /** externalUserId → the Nessie identity a person or an auto-match resolved. */
  identityByExternalUserId: Map<string, { userId: string | null; agentId: string | null }>
}

/**
 * What changed, for the board watchers. Deliberately two values: nothing
 * branches on more yet, and a wider vocabulary now would be speculative.
 */
export type ApplyChange = 'status' | 'assignee'

export type ApplyOutcome =
  | {
      applied: 'created' | 'updated'
      taskId: string
      /**
       * The inbound fingerprint this apply wrote. A sweep page and a webhook
       * can both apply one change, so whoever tells the watchers claims on it.
       */
      fingerprint: string
      changes: ApplyChange[]
    }
  | { applied: 'echo'; taskId: string }
  | { applied: 'unchanged'; taskId: string }
  | { applied: 'unmapped_state'; stateName: string }
  | { applied: 'paused' }
  | { applied: 'filtered' }

export const parseStateMapping = (value: unknown): BoardSourceStateMapping[] => {
  const parsed = BoardSourceStateMappingsSchema.safeParse(value)
  return parsed.success ? parsed.data : []
}

export const parseFieldMappings = (value: unknown): BoardSourceFieldMapping[] => {
  const parsed = BoardSourceFieldMappingSchema.array().safeParse(value)
  return parsed.success ? parsed.data : []
}

/** The external field keys a fingerprint covers: only what this source maps. */
export const mappedFieldKeys = (mappings: BoardSourceFieldMapping[]): string[] =>
  mappings.map((mapping) => mapping.externalKey)

const CATEGORY_STATUS: Record<ColumnCategory, TaskStatus> = {
  todo: 'inbox',
  in_progress: 'in_progress',
  review: 'review',
  done: 'done',
}


/**
 * The status an item's external state lands on.
 *
 * `todo` becomes `assigned` rather than `inbox` when somebody is on it, because
 * that is what the two statuses mean here; `archived` becomes `cancelled`.
 */
const statusForItem = (
  category: ColumnCategory | 'archived',
  hasAssignee: boolean,
): TaskStatus => {
  if (category === 'archived') return 'cancelled'
  if (category === 'todo') return hasAssignee ? 'assigned' : 'inbox'
  return CATEGORY_STATUS[category]
}

/**
 * Apply one item. Returns what happened so the caller can decide whether to
 * publish, and so a state nobody has mapped becomes a visible misconfiguration
 * rather than a silently ignored item.
 */
export const applyInboundItem = async (
  prisma: PrismaClient,
  source: BoardSourceApplyContext,
  item: NormalisedItem,
  reader = createLinearSourceAuthorityReader(prisma, source.id, false,
    { originalAuthority: source.sourceAuthority }),
): Promise<ApplyOutcome> => withLockedInboundItem(prisma, source, item, (tx, current, existing, authority) =>
  applyInboundItemInTransaction(prisma, tx, source, item, current, existing, authority ?? undefined), reader)

/** One operation/page-local roster reader; each item still prepares fresh canonical owner standing. */
export const createInboundItemApplier = (prisma: PrismaClient, source: BoardSourceApplyContext) => {
  const reader = createLinearSourceAuthorityReader(prisma, source.id, false,
    { originalAuthority: source.sourceAuthority })
  return (item: NormalisedItem) => applyInboundItem(prisma, source, item, reader)
}

/** Shared provider echo writer. Caller holds this issue's task and sorted project locks. */
export const applyInboundItemInTransaction = async (
  prisma: PrismaClient,
  tx: Prisma.TransactionClient,
  captured: BoardSourceApplyContext,
  item: NormalisedItem,
  currentSource: LockedBoardSource | null,
  existing: LockedSourceLink | null,
  preparedAuthority?: LinearSourceAuthoritySnapshot,
  confirmedOutbound = false,
  /** Managed outbound actor/target checks share this fresh owner boundary, before any write. */
  beforeApply?: () => Promise<void>,
): Promise<ApplyOutcome> => {
  void prisma // Retained shared writer signature; authority preparation always happens before locks.
  if (!currentSource || currentSource.healthState === 'paused' || currentSource.board?.archivedAt) {
    return { applied: 'paused' }
  }
  const config = parseLinearBoardConfig(currentSource.linearBoardConfig)
  const fingerprint = itemFingerprint(item, mappedFieldKeys(config
    ? parseFieldMappings(currentSource.fieldMappings) : captured.fieldMappings))
  const route = config ? linearIssueDestination(config, item.externalProjectId ?? null) : null
  if (config && item.externalProjectId === undefined) throw new Error('LINEAR_PROJECT_UNREADABLE')
  if (config && !preparedAuthority) throw new Error('LINEAR_SOURCE_CHANGED_RETRY')
  if (config && preparedAuthority) await assertLinearSourceAuthoritySnapshot(tx, currentSource, preparedAuthority)
  await beforeApply?.()
  const authority = config ? preparedAuthority! : null
  if (authority && ((route && !await canModifyProject(tx, authority.viewer, route.projectId))
    || (existing?.task.projectId && !await canModifyProject(tx, authority.viewer, existing.task.projectId)))) {
    throw new Error('LINEAR_OWNER_ACCESS_REVOKED')
  }
  const evidence = config && existing ? readManagedOutcome(existing, currentSource) : null
  const ownEcho = evidence?.providerUpdatedAt === new Date(item.updatedAt).toISOString()
    && evidence.fingerprint === fingerprint && existing
    && managedLocalPin(existing) === (evidence.reconciledPin ?? evidence.baselinePin)
  if (ownEcho && evidence.reconciledPin && existing) return { applied: 'echo', taskId: existing.taskId }
  if (existing?.managedWriteOutcome && !ownEcho && !confirmedOutbound) {
    await tx.taskExternalLink.update({ where: { id: existing.id }, data: {
      managedWriteOutcome: Prisma.DbNull, updatedAt: existing.updatedAt,
    } })
  }
  const source = { ...captured, projectId: route?.projectId ?? captured.projectId,
    stateMapping: config ? parseStateMapping(currentSource.stateMapping) : captured.stateMapping,
    fieldMappings: config ? await linearSourceFieldMappings(tx, { organizationId: captured.organizationId,
      sourceProjectId: captured.projectId, projectId: route?.projectId ?? captured.projectId,
      mappings: parseFieldMappings(currentSource.fieldMappings) }) : captured.fieldMappings }
  const linked = item.assignee ? source.identityByExternalUserId.get(item.assignee.externalUserId) ?? null : null
  const identity = linked && (linked.userId || linked.agentId)
    && (!authority || linked.userId && authority.liveUserIds.has(linked.userId)) ? linked : null
  if (config && !route) {
    if (existing) {
      await tx.taskBoardPlacement.deleteMany({ where: { taskId: existing.taskId, sourceId: source.id } })
      await applyTicketWorkAssignment(tx, { taskId: existing.taskId, assigneeAgentId: null, by: `source:${source.id}`,
        news: 'post' })
      await tx.task.update({ where: { id: existing.taskId }, data: {
        assigneeAgentId: null, assigneeUserId: identity?.userId ?? null } })
      await tx.taskExternalLink.update({ where: { id: existing.id }, data: {
        remoteProjectKnown: true, remoteProjectId: item.externalProjectId ?? null, localAgentAssignment: false } })
    }
    return { applied: 'filtered' }
  }
  if (config && existing) {
    await rehomeLinearTask(tx, { taskId: existing.taskId, config, sourceId: source.id,
      organizationId: source.organizationId, externalProjectId: item.externalProjectId ?? null,
      providerUserId: identity?.userId ?? null })
    existing = await tx.taskExternalLink.findUniqueOrThrow({ where: { id: existing.id },
      include: { task: { include: { board: { select: { archivedAt: true } } } } } })
  }
  const echo = confirmedOutbound || ownEcho || existing && fingerprint === existing.outboundFingerprint
  const unchanged = existing && fingerprint === existing.inboundFingerprint
  const previousColumn = config && existing ? await tx.taskBoardPlacement.findUnique({ where: {
    taskId_boardId: { taskId: existing.taskId, boardId: existing.task.boardId! } }, select: { columnId: true } }) : null
  if (existing?.task.board?.archivedAt) return { applied: 'paused' }

  // The GitHub issue node can resolve on a later poll without any change to
  // the issue fingerprint. Pin only the original source and issue, once.
  if (currentSource.provider === 'github' && item.repositoryId && existing
    && existing.task.importedRepositoryId === null && existing.task.importedSourceId === currentSource.id
    && existing.sourceId === currentSource.id && existing.externalId === item.externalId) {
    await tx.task.updateMany({ where: { id: existing.taskId, importedSourceId: currentSource.id,
      importedRepositoryId: null }, data: { importedRepositoryId: item.repositoryId } })
  }

  const mappedCategory = source.stateMapping.find(row => row.externalStateId === item.stateId)?.category
  const stateCurrent = existing && mappedCategory && existing.task.status === statusForItem(
    item.archived ? 'archived' : mappedCategory,
    Boolean(existing.task.assigneeUserId || existing.task.assigneeAgentId),
  )
  // Repair old projection drift even when the provider fingerprint is unchanged.
  // Our own write coming back, or nothing we can see having changed. Either
  // way the item is current: advance the clock and write no event.
  if (
    !confirmedOutbound && !config && existing && stateCurrent
    && (fingerprint === existing.outboundFingerprint
      || fingerprint === existing.inboundFingerprint)
  ) {
    await tx.taskExternalLink.update({
      where: { id: existing.id },
      data: {
        inboundFingerprint: fingerprint,
        externalUpdatedAt: new Date(item.updatedAt),
        lastInboundAt: new Date(),
        remoteStateId: item.stateId,
        remoteStateName: item.stateName,
        ...(item.externalProjectId !== undefined
      ? { remoteProjectKnown: true, remoteProjectId: item.externalProjectId } : {}),
        remoteAssigneeExternalId: item.assignee?.externalUserId ?? null,
      },
    })
    return {
      applied: fingerprint === existing.outboundFingerprint ? 'echo' : 'unchanged',
      taskId: existing.taskId,
    }
  }

  const stateRow = source.stateMapping.find(
    (entry) => entry.externalStateId === item.stateId,
  )
  const providerArchived = config ? item.providerArchived ?? item.archived : item.archived
  const category = item.archived ? 'archived' : stateRow?.category ?? null
  if (category === null) {
    // Unknown status mapping cannot preserve revoked local work after a
    // real provider handoff. Its status stays put, but its worker ends now.
    if (existing?.localAgentAssignment
      && existing.remoteAssigneeExternalId !== (item.assignee?.externalUserId ?? null)) {
      const previous = await tx.task.findUniqueOrThrow({
        where: { id: existing.taskId },
        select: { status: true, archivedAt: true, assigneeUserId: true,
          assigneeAgentId: true, boardId: true, detail: true },
      })
      const next = { ...previous,
        assigneeUserId: identity?.userId ?? null, assigneeAgentId: identity?.agentId ?? null }
      await tx.task.update({ where: { id: existing.taskId }, data: {
        assigneeUserId: next.assigneeUserId, assigneeAgentId: next.assigneeAgentId,
      } })
      await tx.taskExternalLink.update({ where: { id: existing.id }, data: {
        localAgentAssignment: false, remoteAssigneeExternalId: item.assignee?.externalUserId ?? null,
        remoteAssigneeDisplay: identity ? null : item.assignee?.displayName ?? null,
      } })
      await applyTicketWorkAssignment(tx, { taskId: existing.taskId, assigneeAgentId: null, by: `source:${source.id}`,
        news: 'post' })
      await recordInboundItemEvents(tx, {
        source, taskId: existing.taskId, boardId: previous.boardId, previous, next, remoteStateId: item.stateId,
      })
    }
    // Nothing guesses what an unmapped state means. The source says so, and a
    // person maps it — docs/standards/capability-health-alerts.md.
    return { applied: 'unmapped_state', stateName: item.stateName || item.stateId }
  }

  const { taskData, fieldValues, labels } = applyFieldMappings(item, source.fieldMappings)
  if (existing) await lockTicketForWork(tx, existing.taskId)
  let status = statusForItem(category, identity !== null)
  const projectedDone = status === 'done'
  const completionHeld = projectedDone && (existing
    ? await isLiveCompletionDenied(tx, existing.taskId, {})
    : Boolean(await tx.project.findFirst({ where: { id: source.projectId, liveVerificationRequired: true },
      select: { id: true } })))
  if (completionHeld) status = existing ? (await tx.task.findUniqueOrThrow({ where: { id: existing.taskId },
    select: { status: true } })).status : 'in_progress'

  const base = {
    title: item.title,
    detail: item.description,
    status,
    assigneeUserId: identity?.userId ?? null,
    assigneeAgentId: identity?.agentId ?? null,
    archivedAt: providerArchived ? new Date() : null,
    ...taskData,
  }
  // A provider image already stored here keeps its Nessie path: without this
  // every changed item would flip the description back to the provider URL,
  // which only the connection's owner can open.
  if (existing && base.detail) {
    const stored = await loadStoredAssetUrls(tx, source.id, [existing.taskId])
    base.detail = rewriteProviderUrls(base.detail, stored.get(existing.taskId) ?? [])
  }

  const changes: ApplyChange[] = []
  let id = existing?.taskId
  // New imports use the source's stable home; existing tickets keep the
  // board a person moved them to, and their labels live there.
  let boardId: string | null = route?.boardId ?? currentSource.boardId
  let localAgentAssignment = false
  if (id) {
    const previous = await tx.task.findUnique({
      where: { id },
      select: {
        status: true,
        archivedAt: true,
        assigneeUserId: true,
        assigneeAgentId: true,
        boardId: true,
        detail: true,
        priority: true,
      },
    })
    boardId = previous?.boardId ?? null
    localAgentAssignment = Boolean(existing?.localAgentAssignment && previous?.assigneeAgentId
      && !item.archived && !route?.archived
    && existing.remoteAssigneeExternalId === (item.assignee?.externalUserId ?? null))
    if (localAgentAssignment && previous) {
      base.assigneeUserId = null
      base.assigneeAgentId = previous.assigneeAgentId
      if (!completionHeld) status = statusForItem(category, true)
      base.status = status
    }
    await tx.task.update({ where: { id }, data: base })
    if (item.archived || existing?.remoteAssigneeExternalId !== (item.assignee?.externalUserId ?? null)
      || previous?.assigneeAgentId !== base.assigneeAgentId || previous?.assigneeUserId !== base.assigneeUserId) {
      await applyTicketWorkAssignment(tx, {
        taskId: id, assigneeAgentId: item.archived || (existing?.localAgentAssignment && !localAgentAssignment)
          ? null : base.assigneeAgentId,
        by: `source:${source.id}`,
        news: 'post',
      })
    }
    // A queued ticket's new priority re-sorts the machine queue it waits in.
    if (base.priority !== undefined && previous && previous.priority !== base.priority) {
      await renumberTicketWorkQueuesForTaskInTransaction(tx, id)
    }
    if (previous && !config && !echo && !unchanged) {
      await recordInboundItemEvents(tx, {
        source, taskId: id, boardId, previous, next: base, remoteStateId: item.stateId,
      })
    }
    if (
      previous &&
      (previous.assigneeUserId !== base.assigneeUserId ||
        previous.assigneeAgentId !== base.assigneeAgentId)
    ) {
      changes.push('assignee')
    }
    if (previous && previous.status !== status) changes.push('status')
  } else {
    const created = await tx.task.create({
      data: {
        organizationId: source.organizationId,
        projectId: source.projectId,
        importedSourceId: currentSource.id,
        importedRepositoryId: currentSource.provider === 'github' ? item.repositoryId : undefined,
        boardId,
        priority: 'medium',
        ...base,
      },
      select: { id: true },
    })
    id = created.id
    if (!config) await recordInboundItemEvents(tx, {
      source, taskId: id, boardId, previous: null, next: base, remoteStateId: item.stateId,
      providerCreatedAt: item.createdAt,
    })
  }

  if (Object.keys(fieldValues).length > 0) {
    const merge = JSON.stringify(fieldValues)
    await tx.$executeRaw`
      UPDATE "tasks"
         SET "field_values" = "field_values" || ${merge}::jsonb
       WHERE "id" = ${id}::uuid
    `
  }

  if (labels) {
    await syncTaskSourceLabels(tx, source, { id: id as string, boardId }, item.labels, {
      recordEvent: Boolean(existing) && (Boolean(config) || (!echo && !unchanged)),
    })
  }

  const linkData = {
    organizationId: source.organizationId,
    sourceId: source.id,
    externalId: item.externalId,
    externalKey: item.externalKey,
    externalUrl: item.url,
    remoteStateId: item.stateId,
    remoteStateName: item.stateName,
    ...(item.externalProjectId !== undefined
      ? { remoteProjectKnown: true, remoteProjectId: item.externalProjectId } : {}),
    remoteAssigneeExternalId: item.assignee?.externalUserId ?? null,
    // What the card shows when no identity link resolves. Provider data about
    // a provider user — never promoted into a Nessie person.
    remoteAssigneeDisplay: identity ? null : item.assignee?.displayName ?? null,
    externalUpdatedAt: new Date(item.updatedAt),
    localAgentAssignment,
    remoteDeletedAt: providerArchived ? new Date() : null,
    inboundFingerprint: fingerprint,
    ...(!config && !echo ? { outboundFingerprint: null } : {}),
    lastInboundAt: new Date(),
  }
  await tx.taskExternalLink.upsert({
    where: { sourceId_externalId: { sourceId: source.id, externalId: item.externalId } },
    create: { taskId: id as string, ...linkData },
    update: linkData,
  })

  if (config) {
    if (!completionHeld) await reconcileLinearTaskPlacements(tx, { taskId: id as string, sourceId: source.id, config,
      externalProjectId: item.externalProjectId ?? null, stateId: item.stateId })
    if (!echo && !unchanged) await recordInboundItemEvents(tx, {
      source, taskId: id as string, boardId, previous: existing?.task ?? null, next: base,
      remoteStateId: item.stateId, fromColumnId: previousColumn?.columnId ?? null,
      toColumnId: (await tx.taskBoardPlacement.findUnique({ where: {
        taskId_boardId: { taskId: id as string, boardId: boardId! } }, select: { columnId: true } }))?.columnId ?? null,
    })
  }
  if (ownEcho && evidence && !confirmedOutbound) await reconcileManagedOutcome(tx, id as string, evidence)
  if (echo || unchanged) return { applied: echo ? 'echo' : 'unchanged', taskId: id as string }
  return {
    applied: existing ? 'updated' : 'created',
    taskId: id as string,
    fingerprint,
    changes,
  }
}
