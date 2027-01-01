import { DevSessionOrganizeStateSchema } from '@nessie/schemas'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import { followHandedOffSession } from '../run/dev-ticket-handoff.js'
import { deliveryReceipt } from '../run/ticket-work-delivery.js'
import { inactivePage, pullLinks, type Page } from '../run/dev-ticket-import-proof.js'
import { verifyRetiredPulls } from '../run/dev-ticket-linked-pulls.js'
import { observeActiveImports } from '../run/dev-ticket-import.js'
import { settleMergedWriter } from './ticket-merge-reconciliation.js'
import { coordinationSession, retireCoordination } from '../run/dev-ticket-coordination.js'
import { reconcilePublication, publisher } from '../run/dev-ticket-pull-request.js'
import { lockT3PhysicalThread, lockT3WriterRows, physicalT3OrganizePolicy } from '@nessie/executor-manage'
import type { PrismaClient } from '@prisma/client'
import { devT3Connection, DevT3Refusal, observeDevThread, type SecretResolver } from '@nessie/mcp-manage'
import {
  currentWorkspace, currentWriter, readWriter, WriterGrantChanged, WriterWithdrawn,
} from '../run/dev-ticket-writer.js'
import { ticketWorkspaces, type WorkspaceReader } from '../run/dev-ticket-workspace.js'

/** An interruption is a cleanup operation, never permission to read the conversation,
 * send a turn, publish a PR or accept a result under a former assignee's authority. */
export async function reconcileWithdrawnWriter(db: PrismaClient, id: string, resolver: SecretResolver,
  connect = devT3Connection, routes: WorkspaceReader = ticketWorkspaces(db), publicationHost = publisher,
  encryption?: EncryptionKeyRingInput) {
  const writer = await readWriter(db, id)
  if (!writer) return
  if (writer.releasedAt) {
    if (writer.withdrawnAt) await reconcilePublication(db, writer, routes, publicationHost)
    if (writer.withdrawnAt && writer.prNumber && !writer.workUnitId) {
      const archived = await db.devThreadLink.findUnique({ where: { id } })
      if (archived) await settleMergedWriter(db, writer, archived, resolver, connect, routes, publicationHost)
    }
    return
  }
  const link = await db.devThreadLink.findUnique({ where: { id } })
  if (!link || writer.sessionId !== link.threadId || link.organizationId !== writer.organizationId
    || link.teamId !== writer.teamId || writer.taskId !== link.taskId || writer.agentId !== link.agentId) return
  if (!writer.withdrawnAt) {
    const work = await db.agentTicketWork.findUnique({ where: { id: writer.workId },
      select: { status: true, endedAt: true, triggerId: true, deliveryReceipt: true,
        task: { select: { assignmentRevision: true, startGeneration: true } } } })
    // Parking or waiting for a Computer retains the reservation and the original outcome.
    const parked = work && !work.endedAt && ['parked', 'waiting_machine', 'queued'].includes(work.status)
      && work.task.assignmentRevision === writer.assignmentRevision
      && work.task.startGeneration === writer.generation
    let changed: WriterGrantChanged | undefined
    let observedMove = false
    try {
      const route = parked
        ? await currentWorkspace(db, writer, link, routes) : await currentWriter(db, writer, link, routes)
      if (parked && (writer.intent.importWatch || writer.pendingTurn)) return
      // A log refresh can independently observe the archived source as closed. Check for a
      // move before withdrawing. Re-arm the ordinary poll even if the last turn already woke it.
      if (!parked && encryption && work?.triggerId && !writer.workUnitId && !writer.pendingTurn
        && route.isolation === 'stock' && link.threadId
        && (link.state === 'closed' || link.state === 'failed' || writer.intent.importWatch)) {
        const wasWatching = !!writer.intent.importWatch
        const scan = await observeActiveImports({ db, writer, link, route, readRoutes: routes, resolver, connect,
          encryption, triggerId: work.triggerId, ownerUserId: null }).catch(error => {
          if (error instanceof DevT3Refusal && error.code === 'thread_not_found') return null
          throw error
        })
        // Clearing the last watch can coincide with a reopened original. Let the poll
        // refresh a stale terminal label before any withdrawal or interruption.
        if (wasWatching || scan?.movedTo || scan?.held || scan?.candidates.length) {
          if (link.state === 'closed' || link.state === 'failed') {
            await db.devThreadLink.updateMany({ where: { id, threadId: link.threadId, updatedAt: link.updatedAt,
              state: link.state }, data: { state: 'idle', requestCheckAt: null } })
          }
          return
        }
      }
      if (!parked && writer.intent.importWatch && !writer.pendingTurn) return
      if (!parked && writer.prNumber && !writer.pendingTurn && !writer.workUnitId && link.threadId
        && await settleMergedWriter(db, writer, link, resolver, connect, routes, publicationHost)) return
      const coordination = await coordinationSession(db, writer)
      if (coordination?.status === 'stopped' && coordination.requestId && link.threadId && link.state !== 'closed') {
        const remote = await connect(db, resolver, writer.organizationId, writer.intent.instanceId, null)
        if (remote.credentialDigest !== link.credentialDigest) return
        const { thread } = await remote.client.read(link.threadId, { limit: 1 }, 50)
        if (thread.activeRunId) await remote.client.interrupt(link.threadId,
          id + '/' + coordination.requestId + '/' + thread.activeRunId)
        else await db.$transaction(async tx => {
          if (link.threadId) await lockT3PhysicalThread(tx, link.threadId)
          await lockT3WriterRows(tx, [writer])
          if (await tx.devTicketCoordination.count({ where: { writerId: id, leaseUntil: { gt: new Date() } } })) return
          const unknownRun = (thread.latestRunId ?? null) !== writer.lastRunId
          const cleared = await tx.devTicketWriter.updateMany({ where: { id, releasedAt: null, withdrawnAt: null,
            lastRunId: writer.lastRunId, pendingTurn: writer.pendingTurn },
          data: { pendingTurn: null, pendingDigest: null,
            ...(unknownRun ? { withdrawnAt: new Date(), checkedAt: null } : {}) } })
          if (cleared.count) await tx.devTicketCoordination.updateMany({
            where: { id: coordination.id, requestId: coordination.requestId }, data: { requestId: null },
          })
        })
        return
      }
      // The normal request poll excludes unconfirmed sends. A handoff can
      // finish while a reply is lost, even if the log already looks closed.
      const live = link.state !== 'closed' && (coordination?.kind === 'session' || link.state !== 'failed')
      if (!writer.pendingTurn && live) return
      if (writer.pendingTurn && link.threadId) {
        const remote = await connect(db, resolver, writer.organizationId, writer.intent.instanceId, null)
        if (remote.credentialDigest !== link.credentialDigest) return
        try {
          const { thread } = await remote.client.read(link.threadId, { limit: 1 }, 50)
          if (thread.movedTo) {
            observedMove = true
            if (encryption && work?.triggerId && !writer.workUnitId && route.isolation === 'stock'
              && !deliveryReceipt.parse(work.deliveryReceipt ?? {}).hold && coordination?.kind !== 'session') {
              await followHandedOffSession({ db, writer, link, route, readRoutes: routes, resolver, connect,
                encryption, triggerId: work.triggerId, ownerUserId: null, pendingMove: thread.movedTo })
            }
            return
          }
          if (!thread.archived && !thread.settled
            && (coordination?.kind === 'session' || thread.status !== 'failed')) return
        } catch (readError) {
          if (observedMove || !(readError instanceof DevT3Refusal && readError.code === 'thread_not_found')) {
            throw readError
          }
        }
      }
    } catch (error) {
      if (observedMove || !(error instanceof WriterWithdrawn)) throw error
      if (!parked && error instanceof WriterGrantChanged && error.triggerId === work?.triggerId) changed = error
    }
    // Mark only the withdrawal that won the race. A descriptor edit, manual retirement,
    // workspace removal or ordinary archive must not look like a pickup rule change.
    if (!await db.$executeRaw`UPDATE dev_ticket_writers SET withdrawn_at = now(),
        intent = CASE WHEN ${changed?.grantUpdatedAt ?? null}::timestamp <= created_at
          AND intent->>'grant' = ${writer.intent.grant}
          THEN intent || jsonb_build_object('pickupChange', id::text, 'pickupRevision',
            ${changed?.launchRevision ?? null}::text)
          ELSE intent - 'pickupChange' - 'pickupRevision' END
      WHERE id = ${id}::uuid AND released_at IS NULL AND withdrawn_at IS NULL
        AND pending_turn IS NOT DISTINCT FROM ${writer.pendingTurn}::uuid
        AND last_run_id IS NOT DISTINCT FROM ${writer.lastRunId}
        AND session_id IS NOT DISTINCT FROM ${writer.sessionId}
        AND intent->'importWatch' IS NOT DISTINCT FROM ${writer.intent.importWatch
          ? JSON.stringify(writer.intent.importWatch) : null}::jsonb`) return
  }
  if (await db.devTicketCoordination.count({ where: { writerId: id, leaseUntil: { gt: new Date() } } })) return
  // A crash between reservation and dispatch is provably local. The launch
  // CAS excludes withdrawn rows, so no host call can start after this point.
  if (!writer.sessionId && await db.$transaction(async tx => {
    if (!await tx.$executeRaw`UPDATE dev_ticket_writers SET no_work = true, released_at = now(),
        intent = intent - 'sealedStart' WHERE id = ${id}::uuid AND dispatched_at IS NULL
        AND withdrawn_at IS NOT NULL AND released_at IS NULL AND session_id IS NULL`) return false
    await retireCoordination(tx, id)
    await tx.devThreadLink.update({ where: { id }, data: { state: 'failed', waitingKind: null } })
    return true
  })) return
  // The immutable instance and credential bind cleanup even when the Dev
  // registration has been removed. Never re-launch a withdrawn assignment.
  const remote = await connect(db, resolver, writer.organizationId, writer.intent.instanceId, null)
  if (remote.credentialDigest !== link.credentialDigest) return
  const { client } = remote
  const threadId = link.threadId ?? await client.findLaunch(writer.intent.t3ProjectId,
    // Launches from before the title was kept carry their id in it.
    writer.intent.threadTitle ?? '[' + id + ']', writer.branch)
  if (!threadId) return
  let receipt: { threadId: string; archived: boolean; missing?: boolean } = { threadId, archived: true }
  // Where the ticket's next session continues, also when nobody read this one.
  let worktree: string | null = null
  let observed: ReturnType<typeof observeDevThread>['snapshot'] | undefined
  const moved = writer.intent.settledMoveAt
  // The recovery decision covered only the settled destination. A later turn
  // is never ours to interrupt, even if the archive was delayed by an outage.
  const sameSettlement = (page: Page) => {
    const t = page.thread
    return t.threadId === threadId && t.projectId === writer.intent.t3ProjectId && t.branch === writer.branch
      && t.worktreePath === writer.worktree && t.latestRunId === writer.lastRunId && t.settled && t.settledAt === moved
      && inactivePage(page)
  }
  try {
    const initial = await client.read(threadId, { limit: 1 }, 50)
    if (moved && !sameSettlement(initial)) return
    const { thread } = initial
    if (thread.movedTo || thread.projectId !== writer.intent.t3ProjectId
      || !link.threadId && thread.branch !== writer.branch) return
    if (thread.branch === writer.branch) worktree = thread.worktreePath ?? null
    if (!thread.archived || thread.activeRunId) {
      const cancelled = await db.$transaction(async tx => {
        const all = await physicalT3OrganizePolicy(tx, {
          threadId, registrationId: link.environmentId, executorId: writer.machineId,
        }, { lock: true, retiringWriterId: id })
        if (all.holds.length) return false
        if (moved) {
          const work = await tx.agentTicketWork.findUniqueOrThrow({ where: { id: writer.workId },
            select: { deliveryReceipt: true, awaitingAnswerAt: true } })
          const gate = deliveryReceipt.parse(work.deliveryReceipt ?? {})
          if (work.awaitingAnswerAt || gate.hold || gate.deliveryPolicy || gate.approval || gate.consent) return false
          const route = await currentWorkspace(tx, writer, link, routes)
          await verifyRetiredPulls(writer, thread.pullRequests ?? [], await publicationHost(route))
          const fresh = await client.read(threadId, { limit: 1 }, 50)
          if (!sameSettlement(fresh) || pullLinks(thread) !== pullLinks(fresh.thread)) return false
          if (!fresh.thread.archived) await client.archive(threadId, 5000)
          return true
        }
        const stopped = await client.interrupt(threadId, id + '/withdrawn/' + (thread.activeRunId ?? 'idle'), 5000)
        if (stopped.status === 'interrupt_requested') return false
        if (!thread.archived) await client.archive(threadId, 5000)
        return true
      }, { timeout: 12_000 })
      if (!cancelled) return
    }
    const archived = await client.read(threadId, { limit: 1 }, 50)
    if (archived.thread.threadId !== threadId || archived.thread.projectId !== link.remoteProjectId
      || !archived.thread.archived || archived.thread.activeRunId || (moved && !sameSettlement(archived))) return
    observed = observeDevThread(link, archived).snapshot
    // A cleanup connection may no longer have authority to expose a group name.
    observed.organizeState.group = DevSessionOrganizeStateSchema.safeParse(link.organizeState).data?.group ?? null
  } catch (readError) {
    if (moved || !(readError instanceof DevT3Refusal && readError.code === 'thread_not_found')) throw readError
    receipt = { threadId, archived: true, missing: true }
  }
  if (!await reconcilePublication(db, writer, routes, publicationHost)) return
  await db.$transaction(async tx => {
    await lockT3PhysicalThread(tx, receipt.threadId)
    await lockT3WriterRows(tx, [writer])
    if (!await tx.$executeRaw`UPDATE dev_ticket_writers SET released_at = now(),
        pending_turn = NULL, intent = intent - 'sealedStart', worktree = coalesce(worktree, ${worktree}),
        shutdown = ${JSON.stringify(receipt)}::jsonb, session_id = ${receipt.threadId}, pending_digest = NULL
      WHERE id = ${id}::uuid AND released_at IS NULL AND withdrawn_at IS NOT NULL
        AND pending_turn IS NOT DISTINCT FROM ${writer.pendingTurn}::uuid
        AND last_run_id IS NOT DISTINCT FROM ${writer.lastRunId}
        AND session_id IS NOT DISTINCT FROM ${writer.sessionId}
        AND intent->'importWatch' IS NOT DISTINCT FROM ${writer.intent.importWatch
          ? JSON.stringify(writer.intent.importWatch) : null}::jsonb`) return
    await retireCoordination(tx, id)
    // Preserve the final T3 observation, without replacing a newer read,
    // the ticket title or the URL with values from a private turn.
    if (observed) await tx.devThreadLink.updateMany({ where: {
      id, threadId: link.threadId, environmentId: link.environmentId, lastCheckedAt: link.lastCheckedAt,
    }, data: { organizeState: observed.organizeState, lastCheckedAt: observed.lastCheckedAt } })
    await tx.devThreadLink.update({ where: { id }, data: {
      threadId: receipt.threadId, state: 'closed', fencedAt: new Date(), waitingKind: null,
    } })
  })
}

// Pre-upgrade closed/settled labels are observations, never archive receipts.
export async function fenceLegacyThread(db: PrismaClient, id: string, resolver: SecretResolver,
  connect = devT3Connection) {
  const link = await db.devThreadLink.findFirst({ where: { id, fencedAt: null } })
  if (!link?.threadId || await db.devTicketWriter.count({ where: { id } })) return
  const env = await db.devEnvironment.findFirst({ where: { id: link.environmentId, teamId: link.teamId,
    organizationId: link.organizationId } })
  if (!env?.instanceId) return
  const remote = await connect(db, resolver, link.organizationId, env.instanceId, null)
  if (remote.credentialDigest !== link.credentialDigest) return
  const { thread } = await remote.client.read(link.threadId, { limit: 1 }, 50)
  if (thread.archived && !thread.activeRunId && thread.projectId === link.remoteProjectId) {
    await db.devThreadLink.updateMany({ where: { id, threadId: link.threadId, credentialDigest: link.credentialDigest },
      data: { fencedAt: new Date(), state: 'closed' } })
  }
}

export async function reconcileTicketWriters(db: PrismaClient, resolver: SecretResolver,
  encryption: EncryptionKeyRingInput) {
  const legacy = await db.$queryRaw<{ id: string }[]>`WITH due AS (
    SELECT l.id FROM dev_thread_links l WHERE l.fenced_at IS NULL AND l.thread_id IS NOT NULL
      AND NOT EXISTS (SELECT FROM dev_ticket_writers w WHERE w.id = l.id)
      AND (l.request_check_at IS NULL OR l.request_check_at < now() - interval '60 seconds')
      ORDER BY l.request_check_at NULLS FIRST LIMIT 4 FOR UPDATE SKIP LOCKED
  ) UPDATE dev_thread_links l SET request_check_at = now() FROM due WHERE l.id = due.id RETURNING l.id`
  await Promise.allSettled(legacy.map(row => fenceLegacyThread(db, row.id, resolver)))
  const rows = await db.$queryRaw<{ id: string }[]>`
    WITH due AS (
      SELECT id FROM dev_ticket_writers WHERE source = 't3' AND (released_at IS NULL OR
        (withdrawn_at IS NOT NULL AND pr_attempt_at IS NOT NULL AND pr_number IS NULL AND publication IS NOT NULL)
        OR (released_at IS NOT NULL AND withdrawn_at IS NOT NULL AND feedback_state ? 'mergeWake'
          AND feedback_state->>'mergeWake' IS DISTINCT FROM feedback_state->>'settledMerge'
          AND shutdown->>'archived' = 'true' AND shutdown->>'missing' IS NULL
          AND (checked_at IS NULL OR checked_at < now() - interval '5 minutes')
          AND EXISTS (SELECT 1 FROM agent_ticket_work w WHERE w.id = dev_ticket_writers.work_id
            AND w.status = 'active' AND w.ended_at IS NULL)))
        AND (checked_at IS NULL OR checked_at < now() - interval '30 seconds')
      ORDER BY checked_at NULLS FIRST, id LIMIT 8 FOR UPDATE SKIP LOCKED
    ) UPDATE dev_ticket_writers w SET checked_at = now() FROM due WHERE w.id = due.id RETURNING w.id`
  await Promise.all(rows.map(async row => {
    try { await reconcileWithdrawnWriter(db, row.id, resolver, undefined, undefined, undefined, encryption) }
    catch { console.warn('[worker.dev-thread] writer reconciliation pending', { linkId: row.id }) }
  }))
}
