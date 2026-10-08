import type { PrismaClient, TaskStatus } from '@prisma/client'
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
} from '@nessie/schemas'

import { loadStoredAssetUrls, rewriteProviderUrls } from './board-source-apply-activity.js'
import { recordInboundItemEvents } from './board-source-apply-events.js'
import { lockTicketForWork } from './ticket-work-lock.js'
import { applyTicketWorkAssignment } from './ticket-work-teardown.js'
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

const PRIORITY_TOKENS = new Set(['low', 'medium', 'high', 'urgent'])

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
 * The native task columns a field mapping may write. Plain values rather than
 * `Prisma.TaskUncheckedUpdateInput`, because the same object is spread into a
 * create as well as an update, and the update type also admits the
 * `{ set: … }` operation objects a create will not take.
 */
type MappedNativeFields = {
  storyPoints?: number | null
  title?: string
  detail?: string | null
  priority?: 'low' | 'medium' | 'high' | 'urgent'
  dueDate?: Date | null
}

type FieldTargets = {
  taskData: MappedNativeFields
  fieldValues: Record<string, unknown>
  /** The source maps the item's labels onto native project labels. */
  labels: boolean
}

const applyFieldMappings = (
  item: NormalisedItem,
  mappings: BoardSourceFieldMapping[],
): FieldTargets => {
  const taskData: MappedNativeFields = {}
  const fieldValues: Record<string, unknown> = {}
  let labels = false

  for (const mapping of mappings) {
    // Fed from `item.labels`, not `item.fields.labels`: labels are first-class
    // on the item and carry their colour, which a field value cannot.
    if (mapping.target === 'native:labels') {
      labels = true
      continue
    }
    const raw = item.fields[mapping.externalKey]
    const mapped = mapping.valueMap
      ? Array.isArray(raw)
        ? raw.map((entry) => mapping.valueMap?.[String(entry)] ?? String(entry))
        : mapping.valueMap[String(raw)] ?? raw
      : raw

    switch (mapping.target) {
      case 'native:storyPoints':
        taskData.storyPoints = typeof mapped === 'number' ? Math.round(mapped) : null
        break
      case 'native:title':
        if (typeof mapped === 'string') taskData.title = mapped
        break
      case 'native:detail':
        taskData.detail = typeof mapped === 'string' ? mapped : null
        break
      case 'native:priority':
        if (typeof mapped === 'string' && PRIORITY_TOKENS.has(mapped)) {
          taskData.priority = mapped as MappedNativeFields['priority']
        }
        break
      case 'native:dueDate':
        taskData.dueDate =
          typeof mapped === 'string' ? new Date(`${mapped.slice(0, 10)}T00:00:00Z`) : null
        break
      default: {
        // `field:<definitionId>` — a custom field of this project.
        const definitionId = mapping.target.slice('field:'.length)
        if (mapped !== undefined) fieldValues[definitionId] = mapped ?? null
      }
    }
  }
  return { taskData, fieldValues, labels }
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
): Promise<ApplyOutcome> => {
  const fingerprint = itemFingerprint(item, mappedFieldKeys(source.fieldMappings))

  return prisma.$transaction(async (tx): Promise<ApplyOutcome> => {
    // Removal and apply take the same project lock. Re-read after acquiring it:
    // a job's captured source is not authority to recreate a deleted board.
    await tx.$executeRaw`SELECT id FROM projects WHERE id = ${source.projectId}::uuid FOR UPDATE`
    const currentSource = await tx.boardSource.findUnique({
      where: { id: source.id },
      select: { boardId: true, healthState: true, board: { select: { archivedAt: true } } },
    })
    if (!currentSource || currentSource.healthState === 'paused' || currentSource.board?.archivedAt) {
      return { applied: 'paused' }
    }
    // The whole apply is one read-then-insert: the link lookup below decides
    // whether a task is created, and `Task` carries no constraint on
    // (sourceId, externalId) to catch a second one. A provider retry that two
    // workers both pick up would otherwise create two tasks, and the loser's is
    // an orphan nobody can reach. So appliers of the same external item
    // serialise here and the second sees the first's link — the two-int
    // `pg_advisory_xact_lock` idiom `deepsignal-digest.ts` uses per thread.
    await tx.$executeRaw`
      SELECT pg_advisory_xact_lock(
        hashtext(${source.id}),
        hashtext(${item.externalId})
      )
    `

    let existing = await tx.taskExternalLink.findUnique({
      where: { sourceId_externalId: { sourceId: source.id, externalId: item.externalId } },
      select: {
        id: true,
        taskId: true,
        inboundFingerprint: true,
        outboundFingerprint: true,
        remoteAssigneeExternalId: true,
        localAgentAssignment: true,
        task: { select: { board: { select: { archivedAt: true } } } },
      },
    })

    if (existing) {
      await lockTicketForWork(tx, existing.taskId)
      existing = await tx.taskExternalLink.findUnique({
        where: { id: existing.id },
        select: {
          id: true, taskId: true, inboundFingerprint: true, outboundFingerprint: true,
          remoteAssigneeExternalId: true, localAgentAssignment: true,
          task: { select: { board: { select: { archivedAt: true } } } },
        },
      })
    }

    if (existing?.task.board?.archivedAt) return { applied: 'paused' }

    // Our own write coming back, or nothing we can see having changed. Either
    // way the item is current: advance the clock and write no event.
    if (
      existing
      && (fingerprint === existing.outboundFingerprint
        || fingerprint === existing.inboundFingerprint)
    ) {
      await tx.taskExternalLink.update({
        where: { id: existing.id },
        data: {
          externalUpdatedAt: new Date(item.updatedAt),
          lastInboundAt: new Date(),
          remoteStateId: item.stateId,
          remoteStateName: item.stateName,
          remoteAssigneeExternalId: item.assignee?.externalUserId ?? null,
        },
      })
      return {
        applied: fingerprint === existing.outboundFingerprint ? 'echo' : 'unchanged',
        taskId: existing.taskId,
      }
    }

    // A link row that names nobody — a person left them unmapped, or an email
    // match found no account — is the same as no link at all here: the card
    // must still show who the provider says is on it.
    const linked = item.assignee
      ? source.identityByExternalUserId.get(item.assignee.externalUserId) ?? null
      : null
    const identity = linked?.userId || linked?.agentId ? linked : null

    const stateRow = source.stateMapping.find(
      (entry) => entry.externalStateId === item.stateId,
    )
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
        await applyTicketWorkAssignment(tx, { taskId: existing.taskId, assigneeAgentId: null, by: `source:${source.id}` })
        await recordInboundItemEvents(tx, {
          source, taskId: existing.taskId, boardId: previous.boardId, previous, next, remoteStateId: item.stateId,
        })
      }
      // Nothing guesses what an unmapped state means. The source says so, and a
      // person maps it — docs/standards/capability-health-alerts.md.
      return { applied: 'unmapped_state', stateName: item.stateName || item.stateId }
    }

    const { taskData, fieldValues, labels } = applyFieldMappings(item, source.fieldMappings)
    let status = statusForItem(category, identity !== null)

    const base = {
      title: item.title,
      detail: item.description,
      status,
      assigneeUserId: identity?.userId ?? null,
      assigneeAgentId: identity?.agentId ?? null,
      archivedAt: item.archived ? new Date() : null,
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
    let boardId: string | null = currentSource.boardId
    let localAgentAssignment = false
    if (id) {
      await lockTicketForWork(tx, id)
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
        && !item.archived && existing.remoteAssigneeExternalId === (item.assignee?.externalUserId ?? null))
      if (localAgentAssignment && previous) {
        base.assigneeUserId = null
        base.assigneeAgentId = previous.assigneeAgentId
        status = statusForItem(category, true)
        base.status = status
      }
      await tx.task.update({ where: { id }, data: base })
      if (item.archived || existing?.remoteAssigneeExternalId !== (item.assignee?.externalUserId ?? null)
        || previous?.assigneeAgentId !== base.assigneeAgentId || previous?.assigneeUserId !== base.assigneeUserId) {
        await applyTicketWorkAssignment(tx, {
          taskId: id, assigneeAgentId: item.archived || (existing?.localAgentAssignment && !localAgentAssignment)
            ? null : base.assigneeAgentId,
          by: `source:${source.id}`,
        })
      }
      // A queued ticket's new priority re-sorts the machine queue it waits in.
      if (base.priority !== undefined && previous && previous.priority !== base.priority) {
        await renumberTicketWorkQueuesForTaskInTransaction(tx, id)
      }
      if (previous) {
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
          boardId,
          priority: 'medium',
          ...base,
        },
        select: { id: true },
      })
      id = created.id
      await recordInboundItemEvents(tx, {
        source, taskId: id, boardId, previous: null, next: base, remoteStateId: item.stateId,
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
        recordEvent: Boolean(existing),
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
      remoteAssigneeExternalId: item.assignee?.externalUserId ?? null,
      // What the card shows when no identity link resolves. Provider data about
      // a provider user — never promoted into a Nessie person.
      remoteAssigneeDisplay: identity ? null : item.assignee?.displayName ?? null,
      externalUpdatedAt: new Date(item.updatedAt),
      localAgentAssignment,
      remoteDeletedAt: item.archived ? new Date() : null,
      inboundFingerprint: fingerprint,
      lastInboundAt: new Date(),
    }
    await tx.taskExternalLink.upsert({
      where: { sourceId_externalId: { sourceId: source.id, externalId: item.externalId } },
      create: { taskId: id as string, ...linkData },
      update: linkData,
    })

    return {
      applied: existing ? 'updated' : 'created',
      taskId: id as string,
      fingerprint,
      changes,
    }
  })
}
