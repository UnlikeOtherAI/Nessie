import { BoardSourceAuthorityError } from './board-source-authority.js'
import { consumeBoardSourceResultAuthority, boardSourceResultAuthorityFor } from './board-source-result-authority.js'
import { randomUUID } from 'node:crypto'
import { Prisma, type PrismaClient } from '@prisma/client'
import { AT_REST_SECRET_PURPOSE, openSecret } from '@nessie/runtime'
import { itemFingerprint, resolveBoardSourceAdapter, SourceRejectedError, type OutboundChange,
  type NormalisedItem } from '@nessie/board-sources'
import { BoardColumnStateBindingsSchema, linearIssueRouteMatches, managedColumnTargetState,
  parseLinearBoardConfig } from '@nessie/schemas'
import type { ProjectTaskMoveError, ProjectTaskMoveResult } from './project-task-move.js'
import type { WriteBackDeps, BoardSourceWriteBackError } from './board-source-writeback.js'
import { authorizeManagedTaskMove, type ManagedTaskMoveActor } from './linear-managed-move-authority.js'
import { linearReadableProjectIds } from './linear-board-reader.js'
import { LINEAR_SOURCE_RETRY_LIMIT, LinearSourceContentionError, isLinearSourceReadRetry, waitForLinearSourceRetry }
  from './linear-source-retry.js'
import { linearOutboundMatches } from './linear-outbound-match.js'
import { createLinearSourceAuthorityReader, assertLinearSourceAuthoritySnapshot }
  from './linear-source-authority-snapshot.js'
import { readLinearSourceAuthority } from './linear-source-authority.js'
import { lockTaskRows } from './task-hierarchy.js'
import { isBoardSourceCredentialError, loadBoardSourceConnectionContext } from './board-source-credential.js'
import { externalTenantKeyFor, loadIdentityLinks } from './board-source-identity.js'
import { applyInboundItemInTransaction, mappedFieldKeys, parseFieldMappings, parseStateMapping }
  from './board-source-apply.js'
import { projectTaskInclude } from './project-task-records.js'
import { mapProjectTaskWithCount } from './task-attachments.js'
import { resolveHomeColumnId } from './task-column-events.js'
import { taskEventAuthorship } from './task-access.js'
import { managedLocalPin, managedSourcePin, readManagedOutcome, reconcileManagedOutcome }
  from './linear-managed-outcome.js'

export type ManagedTaskMoveInput = ManagedTaskMoveActor & {
  taskId: string; organizationId: string; columnId: string; position?: number
  /** Mapped field edits use the same canonical effect fence without changing workflow or display order. */
  change?: Omit<OutboundChange, 'stateId'>
}
class MovePoolChanged extends Error {}
class AlreadyApplied extends Error {
  constructor(readonly item: NormalisedItem) { super('Provider already has the absolute change') }
}
class ManagedMoveRefusal extends Error {
  constructor(readonly result: ProjectTaskMoveError) { super('Managed move refused') }
}
const sourceInclude = { board: { select: { archivedAt: true } } } as const
const taskInclude = { board: { select: { archivedAt: true } } } as const
const rejected = (code: string, detail: string): BoardSourceWriteBackError =>
  ({ error: 'SOURCE_REJECTED', code, detail })

/** The existing write-back factory supplies this managed branch; the same adapter applies the exact state. */
export const moveManagedLinearTask = async (
  deps: WriteBackDeps, input: ManagedTaskMoveInput,
): Promise<ProjectTaskMoveResult | ProjectTaskMoveError> => {
  const { prisma } = deps
  let accepted = false
  try {
    const first = await prisma.taskExternalLink.findUnique({ where: { taskId: input.taskId },
      include: { source: { include: sourceInclude }, task: { include: taskInclude } } })
    if (!first || first.organizationId !== input.organizationId || first.source.provider !== 'linear') {
      return { error: 'NOT_FOUND' }
    }
    const config = parseLinearBoardConfig(first.source.linearBoardConfig)
    if (!config || !first.remoteProjectKnown || !linearIssueRouteMatches({ config,
      externalProjectId: first.remoteProjectId, projectId: first.task.projectId, boardId: first.task.boardId })) {
      return rejected('LINEAR_ROUTE_CHANGED',
        'Sync this ticket before moving it; its Linear project route is not current.')
    }
    const target = await prisma.boardColumn.findFirst({ where: { id: input.columnId,
      organizationId: input.organizationId, board: { managedSourceId: first.sourceId, archivedAt: null } },
    include: { board: true } })
    if (!target || target.board.id !== first.task.boardId && target.board.id !== config.aggregateBoardId) {
      return { error: 'COLUMN_NOT_FOUND' }
    }
    const actorInput = { ...input, projectId: first.task.projectId!, boardId: first.task.boardId!,
      displayProjectId: target.board.projectId, displayBoardId: target.board.id }
    const actor = await authorizeManagedTaskMove(prisma, prisma, actorInput)
    if (!actor) return { error: 'NOT_FOUND' }
    await readLinearSourceAuthority(prisma, first.sourceId, {}, { humanAuthority: deps.humanAuthority,
      projectId: first.source.projectId })
    const context = await loadBoardSourceConnectionContext(prisma, first.source.connectionId,
      deps.encryptionSecret, { humanAuthority: deps.humanAuthority, projectId: first.source.projectId })
    if (isBoardSourceCredentialError(context)) {
      return { error: 'SOURCE_UNAVAILABLE', detail: 'The saved Linear connection needs to be reconnected in Sources.' }
    }
    const adapter = (deps.resolveAdapter ?? resolveBoardSourceAdapter)('linear')
    const readable = actor.userId === null ? [actorInput.projectId]
      : await linearReadableProjectIds(prisma, target.board.id, actor) ?? []
    const pool = (db: PrismaClient | Prisma.TransactionClient) => db.taskBoardPlacement.findMany({ where: {
      boardId: target.board.id, columnId: target.id, sourceId: first.sourceId,
      task: { projectId: { in: readable } },
    }, select: { taskId: true, position: true, task: { select: { projectId: true, parentTaskId: true } } },
    orderBy: [{ position: 'asc' }, { task: { updatedAt: 'desc' } }, { taskId: 'asc' }] })
    const assertSource = (source: typeof first.source) => {
      if (source.connectionId !== context.connectionId || source.provider !== context.provider
        || source.projectId !== first.source.projectId || source.boardId !== first.source.boardId
        || source.containerKey !== first.source.containerKey
        || JSON.stringify(source.container) !== JSON.stringify(first.source.container)) {
        throw new ManagedMoveRefusal(rejected('LINEAR_CONNECTION_CHANGED',
          'The saved Linear connection or destination changed. Sync the source before retrying.'))
      }

      if (JSON.stringify(source.linearBoardConfig) !== JSON.stringify(first.source.linearBoardConfig)
        || JSON.stringify(source.stateMapping) !== JSON.stringify(first.source.stateMapping)
        || JSON.stringify(source.fieldMappings) !== JSON.stringify(first.source.fieldMappings)
        || source.writeMode !== first.source.writeMode) {
        throw new ManagedMoveRefusal(rejected('LINEAR_ROUTE_CHANGED', 'Sync this source before retrying the change.'))
      }
    }
    const assertLive = async (tx: Prisma.TransactionClient, source: typeof first.source,
      link: typeof first, prepared?: Parameters<typeof authorizeManagedTaskMove>[3], alreadyReconciled = false) => {
      const currentActor = await authorizeManagedTaskMove(prisma, tx, actorInput, prepared)
      if (alreadyReconciled && !currentActor) throw new ManagedMoveRefusal(rejected('LINEAR_CHANGE_ALREADY_RECONCILED',
        'Linear accepted and Nessie reconciled this change. Ticket work ended or access changed; do not repeat it.'))
      if (!link.remoteProjectKnown || !linearIssueRouteMatches({ config, externalProjectId: link.remoteProjectId,
        projectId: link.task.projectId, boardId: link.task.boardId }) || !currentActor) {
        throw new ManagedMoveRefusal({ error: 'NOT_FOUND' })
      }
      const display = await tx.board.findUnique({ where: { id: target.board.id },
        select: { projectId: true, managedSourceId: true, archivedAt: true } })
      if (!display || display.projectId !== actorInput.displayProjectId
        || display.managedSourceId !== source.id || display.archivedAt) {
        throw new ManagedMoveRefusal({ error: 'NOT_FOUND' })
      }
      await consumeBoardSourceResultAuthority(tx, { id: source.id,
        sourceAuthority: boardSourceResultAuthorityFor(context) })
      const connection = await tx.boardSourceConnection.findUnique({ where: { id: context.connectionId } })
      const credential = context.authorityEpochId ? await tx.boardSourceAuthorityEpoch.findUnique({
        where: { id: context.authorityEpochId } }) : null
      if (!connection || connection.status !== 'active' || !credential
        || connection.currentAuthorityEpochId !== credential.id || connection.selectedTeamId !== context.teamId
        || credential.expiresAt && credential.expiresAt.getTime() <= Date.now()
        || openSecret(deps.encryptionSecret, credential.accessTokenCiphertext,
          AT_REST_SECRET_PURPOSE.boardSourceCredential) !== context.credential.accessToken) {
        throw new ManagedMoveRefusal(rejected('LINEAR_CONNECTION_CHANGED',
          'This Linear connection changed or needs authorization. Reconnect it in Sources before retrying.'))
      }
      if (source.healthState === 'paused' || source.board?.archivedAt || link.task.board?.archivedAt) {
        throw new ManagedMoveRefusal({ error: 'NOT_FOUND' })
      }
      return currentActor
    }

    // Capture the attempt under canonical locks, then release every product lock before provider HTTP.
    // A durable attempt claim must survive a later uncertain provider result/transaction rollback.
    const claim = await prisma.$transaction(async tx => {
      await lockTaskRows(tx, [input.taskId])
      await tx.$queryRaw`SELECT id FROM board_sources WHERE id = ${first.sourceId}::uuid FOR NO KEY UPDATE`
      const link = await tx.taskExternalLink.findUniqueOrThrow({ where: { taskId: input.taskId },
        include: { source: { include: sourceInclude }, task: { include: taskInclude } } })
      assertSource(link.source)
      if (link.task.projectId !== first.task.projectId || link.task.boardId !== first.task.boardId) {
        throw new ManagedMoveRefusal({ error: 'NOT_FOUND' })
      }
      await assertLive(tx, link.source, link)
      const attemptId = randomUUID()
      const claimed = await tx.taskExternalLink.update({ where: { id: link.id },
        data: { managedWriteAttemptId: attemptId, managedWriteOutcome: Prisma.DbNull } })
      return { attemptId, localPin: managedLocalPin({ ...claimed, task: link.task }) }
    }, { timeout: 30_000 })
    const attempt = await prisma.$transaction(async tx => {
      await lockTaskRows(tx, [input.taskId])
      await tx.$queryRaw`SELECT id FROM board_sources WHERE id = ${first.sourceId}::uuid FOR NO KEY UPDATE`
      const link = await tx.taskExternalLink.findUniqueOrThrow({ where: { taskId: input.taskId },
        include: { source: { include: sourceInclude }, task: { include: taskInclude } } })
      const source = link.source
      assertSource(source)
      if (link.task.projectId !== first.task.projectId || link.task.boardId !== first.task.boardId) {
        throw new ManagedMoveRefusal({ error: 'NOT_FOUND' })
      }
      const column = await tx.boardColumn.findFirst({ where: { id: input.columnId,
        boardId: target.board.id, board: { managedSourceId: source.id, archivedAt: null } } })
      const mapping = parseStateMapping(source.stateMapping)
      const validStateIds = link.task.archivedAt ? [] : mapping.filter(row => !row.retired && row.category !== null)
        .map(row => row.externalStateId)
      const stateId = column && managedColumnTargetState({ sourceId: link.sourceId, validStateIds },
        { ...column, stateBindings: BoardColumnStateBindingsSchema.parse(column.stateBindings) }, source.id)
      if (!stateId) throw new ManagedMoveRefusal(rejected('INVALID_MANAGED_STATE',
        'Choose an available Linear workflow column for this ticket.'))

      await assertLive(tx, source, link)
      if (link.managedWriteAttemptId !== claim.attemptId || managedLocalPin(link) !== claim.localPin) {
        throw new ManagedMoveRefusal(rejected('LINEAR_RECONCILIATION_SUPERSEDED',
          'This ticket changed before the provider update. Sync it before another change.'))
      }
      return { source, link, stateId, mapping, fromColumnId: await resolveHomeColumnId(tx, link.task) }
    }, { timeout: 30_000 })
    const { source, link, stateId, mapping, fromColumnId } = attempt
    const effect = await (async () => {
      const change: OutboundChange = input.change ?? { stateId }
      const controller = new AbortController()
      const deadline = setTimeout(() => controller.abort(), 15_000)
      const bound = { ...context, signal: context.signal
        ? AbortSignal.any([context.signal, controller.signal]) : controller.signal }
      let echo: NormalisedItem
      try {
        const beforeEffect = async () => {
          await context.assertCurrent?.()
          const description = await adapter.describeContainer(bound, source.container as Record<string, unknown>)
          const targetState = description.states.find(row => row.id === stateId)
          const knownState = mapping.find(row => row.externalStateId === stateId)
          if (!targetState || targetState.suggestedCategory !== knownState?.category) {
            throw new ManagedMoveRefusal(rejected('LINEAR_WORKFLOW_CHANGED',
              'Linear changed its workflow. Sync the source before moving this ticket.'))
          }
          const [fresh] = await adapter.fetchItems(bound,
            source.container as Record<string, unknown>, [link.externalId])
          if (!fresh || fresh.externalId !== link.externalId || fresh.externalProjectId === undefined
            || fresh.externalProjectId !== link.remoteProjectId || fresh.providerArchived === true
            || input.change && fresh.stateId !== link.remoteStateId) {
            throw new ManagedMoveRefusal(rejected('LINEAR_ROUTE_CHANGED',
              'The Linear ticket changed project or was archived. Sync it before moving it.'))
          }
          await prisma.$transaction(async tx => {
            const current = await tx.taskExternalLink.findUniqueOrThrow({ where: { id: link.id },
              include: { source: { include: sourceInclude }, task: { include: taskInclude } } })
            assertSource(current.source)
            if (current.managedWriteAttemptId !== claim.attemptId) throw new MovePoolChanged()
            await assertLive(tx, current.source, current)
          })
          if (linearOutboundMatches(fresh, change)) throw new AlreadyApplied(fresh)
          if (source.writeMode === 'read_only') throw new ManagedMoveRefusal({ error: 'SOURCE_READ_ONLY',
            provider: 'linear', detail: 'Enable read and write in Sources to change this Linear ticket.' })
        }
        try {
          echo = await adapter.applyChange(bound, source.container as Record<string, unknown>,
            { externalId: link.externalId, externalKey: link.externalKey }, change, { beforeEffect })
        } catch (cause) {
          if (!(cause instanceof AlreadyApplied)) throw cause
          echo = cause.item
        }
        accepted = true
        if (echo.externalId !== link.externalId || echo.externalProjectId !== link.remoteProjectId
          || echo.stateId !== stateId || echo.providerArchived === true || !linearOutboundMatches(echo, change)) {
          throw new ManagedMoveRefusal(rejected('LINEAR_RECONCILIATION_REQUIRED',
            'Linear returned different ticket details. Sync the source before another change.'))
        }
        await prisma.taskExternalLink.updateMany({ where: { id: link.id,
          managedWriteAttemptId: claim.attemptId }, data: {
          managedWriteOutcome: { attemptId: claim.attemptId, providerUpdatedAt: new Date(echo.updatedAt).toISOString(),
            fingerprint: itemFingerprint(echo,
            mappedFieldKeys(parseFieldMappings(source.fieldMappings))), sourcePin: managedSourcePin(source),
          baselinePin: claim.localPin, reconciledPin: null, projectId: actorInput.projectId,
          boardId: actorInput.boardId, beforeStatus: link.task.status,
          fromColumnId, authorityEpochId: context.authorityEpochId,
          authorship: taskEventAuthorship({ ...input, userId: input.actorId }) },
          updatedAt: link.updatedAt,
        } })
        return { echo, stateId, ...claim }
      } finally { clearTimeout(deadline) }
    })()
    const readOwner = createLinearSourceAuthorityReader(prisma, first.sourceId, false,
      { originalAuthority: boardSourceResultAuthorityFor(context), humanAuthority: deps.humanAuthority })
    const reconcileStartedAt = Date.now()
    for (let attempt = 0; attempt < LINEAR_SOURCE_RETRY_LIMIT; attempt += 1) {
      try {
        // Structural discovery can wait on the database. Finish it before the
        // fresh authority's one-second lock budget; recheck its pins under locks.
        const snapshot = await pool(prisma)
        const aggregate = await prisma.board.findUnique({ where: { id: config.aggregateBoardId },
          select: { projectId: true } })
        const projects = [...new Set([actorInput.projectId, target.board.projectId, first.source.projectId,
          ...(aggregate ? [aggregate.projectId] : []), ...snapshot.flatMap(row => row.task.projectId
            ? [row.task.projectId] : [])])].sort()
        const authority = await readOwner()
        if (!authority) throw new ManagedMoveRefusal({ error: 'NOT_FOUND' })
        return await prisma.$transaction(async tx => {
          await tx.$queryRaw`SELECT set_config('lock_timeout', '750ms', true)`
          await lockTaskRows(tx, [input.taskId, ...(first.task.parentTaskId ? [first.task.parentTaskId] : []),
            ...snapshot.flatMap(row => [row.taskId, ...(row.task.parentTaskId ? [row.task.parentTaskId] : [])])])
          await tx.$queryRaw(Prisma.sql`SELECT id FROM projects
            WHERE id = ANY(${projects}::uuid[]) ORDER BY id FOR UPDATE`)
          await tx.$queryRaw`SELECT id FROM board_sources WHERE id = ${first.sourceId}::uuid FOR UPDATE NOWAIT`
          // Read the task/link/source together only after all canonical locks.
          // A changed route or attempt still refuses before any local mutation.
          const link = await tx.taskExternalLink.findUniqueOrThrow({ where: { taskId: input.taskId },
            include: { source: { include: sourceInclude }, task: { include: taskInclude } } })
          const source = link.source
          assertSource(source)
          const currentAggregate = await tx.board.findUnique({ where: { id: config.aggregateBoardId },
            select: { projectId: true } })
          if (currentAggregate?.projectId !== aggregate?.projectId) throw new MovePoolChanged()
          if (link.task.projectId !== first.task.projectId || link.task.boardId !== first.task.boardId
            || link.task.parentTaskId !== first.task.parentTaskId) throw new ManagedMoveRefusal({ error: 'NOT_FOUND' })
          const evidence = readManagedOutcome(link, link.source)
          const reconciled = evidence?.providerUpdatedAt === new Date(effect.echo.updatedAt).toISOString()
            && evidence.fingerprint === itemFingerprint(effect.echo,
            mappedFieldKeys(parseFieldMappings(link.source.fieldMappings)))
            && evidence.reconciledPin === managedLocalPin(link)
          if (link.managedWriteAttemptId !== effect.attemptId
            || !reconciled && managedLocalPin(link) !== effect.localPin) {
            throw new ManagedMoveRefusal(rejected('LINEAR_RECONCILIATION_SUPERSEDED',
              'This ticket changed after Linear accepted the update. Sync it before another change.'))
          }
          const currentPool = await pool(tx)
          const fingerprint = (rows: typeof snapshot) => rows.map(row =>
            `${row.taskId}:${row.task.projectId}:${row.task.parentTaskId ?? ''}`).sort().join(',')
          if (fingerprint(currentPool) !== fingerprint(snapshot)) throw new MovePoolChanged()
          const beforeApply = async () => {
            const currentActor = await assertLive(tx, source, link, undefined, Boolean(reconciled))
            const currentReadable = currentActor.userId === null ? [actorInput.projectId]
              : await linearReadableProjectIds(tx as PrismaClient, target.board.id, currentActor) ?? []
            if (currentPool.some(row => !row.task.projectId || !currentReadable.includes(row.task.projectId))) {
              throw new ManagedMoveRefusal({ error: 'NOT_FOUND' })
            }
            const column = await tx.boardColumn.findFirst({ where: { id: input.columnId,
              boardId: target.board.id, board: { managedSourceId: source.id, archivedAt: null } } })
            const validStateIds = link.task.archivedAt ? [] : parseStateMapping(source.stateMapping)
              .filter(row => !row.retired && row.category !== null).map(row => row.externalStateId)
            if (!column || managedColumnTargetState({ sourceId: source.id, validStateIds },
              { ...column, stateBindings: BoardColumnStateBindingsSchema.parse(column.stateBindings) }, source.id)
              !== effect.stateId) throw new ManagedMoveRefusal(rejected('INVALID_MANAGED_STATE',
                'Choose an available Linear workflow column for this ticket.'))
          }
          if (!reconciled) {
            const outcome = await applyInboundItemInTransaction(prisma, tx, { ...source,
              stateMapping: parseStateMapping(source.stateMapping),
              fieldMappings: parseFieldMappings(source.fieldMappings),
              sourceAuthority: boardSourceResultAuthorityFor(context),
              identityByExternalUserId: await loadIdentityLinks(tx as PrismaClient, {
                organizationId: source.organizationId,
                provider: 'linear', externalTenantKey: externalTenantKeyFor(source) }) },
            effect.echo, source, link, authority, true, beforeApply)
            if (!('taskId' in outcome) || outcome.taskId !== input.taskId) {
              throw new ManagedMoveRefusal(rejected('LINEAR_RECONCILIATION_REQUIRED',
                'Linear accepted the change but Nessie needs to sync the ticket before another change.'))
            }
            if (!evidence || evidence.authorityEpochId !== context.authorityEpochId) {
              throw new ManagedMoveRefusal({ error: 'NOT_FOUND' })
            }
            await reconcileManagedOutcome(tx, input.taskId, evidence)
          } else {
            await assertLinearSourceAuthoritySnapshot(tx, source, authority)
            await beforeApply()
          }
          const task = await tx.task.findUniqueOrThrow({ where: { id: input.taskId }, include: projectTaskInclude })
          if (!input.change) {
            const ordered = currentPool.filter(row => row.taskId !== input.taskId).map(row => row.taskId)
            ordered.splice(Math.min(Math.max(input.position ?? 0, 0), ordered.length), 0, input.taskId)
            for (const [position, taskId] of ordered.entries()) {
              await tx.taskBoardPlacement.update({ where: { taskId_boardId: { taskId, boardId: target.board.id } },
                data: { position } })
            }
          }
          return { ...await mapProjectTaskWithCount(tx, task), leftEpicId: null }
        }, { timeout: 30_000 })
      } catch (cause) {
        if (!(cause instanceof MovePoolChanged) && !isLinearSourceReadRetry(cause)) throw cause
        if (!await waitForLinearSourceRetry(prisma, first.sourceId, cause, reconcileStartedAt)) throw cause
      }
    }
    throw new LinearSourceContentionError()
  } catch (cause) {
    if (cause instanceof ManagedMoveRefusal) return cause.result
    if (cause instanceof BoardSourceAuthorityError && cause.reason === 'denied') {
      return rejected('LINEAR_CONNECTION_CHANGED', 'This Linear connection needs to be reconnected in Sources.')
    }
    if (cause instanceof SourceRejectedError) return rejected(cause.code, 'Linear refused this workflow move.')
    return { error: 'SOURCE_UNAVAILABLE', detail: accepted
      ? 'Linear accepted the move, but Nessie could not finish updating it. Sync the source before another move.'
      : 'Linear could not confirm this move. Sync the source before trying again.' }
  }
}
