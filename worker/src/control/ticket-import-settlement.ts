import { publisher } from '../run/dev-ticket-pull-request.js'
import { otherWork, verifiedTicketMerge } from '../run/dev-ticket-linked-pulls.js'
import { lockT3WriterRows } from '@nessie/executor-manage'
import { devT3Connection, type SecretResolver } from '@nessie/mcp-manage'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { confirmImport, discoverImports, importBinding, selectImport } from '../run/dev-ticket-import.js'
import { idlePage, pullLinks } from '../run/dev-ticket-import-proof.js'
import { currentWorkspace, readWriter } from '../run/dev-ticket-writer.js'
import { ticketWorkspaces, type WorkspaceReader } from '../run/dev-ticket-workspace.js'
import { mergedWriterTarget } from './verified-writer-merge.js'

/** Source archival and PR delivery do not depend on finding a copy. Only the exact attempt
 * can be read back after a lost reply. Never re-settle a copy someone may have reopened. */
export async function settleTicketImport(db: PrismaClient, id: string, resolver: SecretResolver,
  encryption: EncryptionKeyRingInput, connect = devT3Connection, readRoutes: WorkspaceReader = ticketWorkspaces(db),
  host = publisher) {
  const writer = await readWriter(db, id)
  if (!writer?.releasedAt || !writer.withdrawnAt || writer.intent.importSettlement
    || writer.intent.importSuccessor) return false
  const link = await db.devThreadLink.findUnique({ where: { id } })
  if (!link) return false
  const target = await mergedWriterTarget(db, writer, link, true)
  if (!target) return false
  const { sha, triggerId } = target
  const route = await currentWorkspace(db, writer, link, readRoutes)
  const deps = { db, writer, link, resolver, encryption, connect, readRoutes, triggerId, route, ownerUserId: null }
  const prior = writer.intent.importAttempt
  const scan = await discoverImports(deps)
  const chosen = selectImport(scan, prior?.token ?? writer.intent.importToken)
  if (!scan.incomplete && writer.intent.importScanUnavailable) {
    const priorUnavailable = JSON.stringify(writer.intent.importScanUnavailable)
    const cleared = await db.$executeRaw`UPDATE dev_ticket_writers SET intent = intent - 'importScanUnavailable'
      WHERE id = ${writer.id}::uuid AND released_at IS NOT NULL
        AND NOT intent ? 'importSettlement' AND NOT intent ? 'importSuccessor'
        AND intent->'importScanUnavailable' IS NOT DISTINCT FROM ${priorUnavailable}::jsonb`
    if (cleared) delete writer.intent.importScanUnavailable
  }
  if (!chosen || !chosen.source.archived || !chosen.source.settled) return false
  const { thread } = chosen.page
  if (!prior && thread.settled) {
    // A person may have finished an exact T3 move before the first sweep.
    // Never manufacture an attempt or dispatch a second settlement. Require
    // the recorded PR on the base and no competing follow-up on the branch.
    if (!chosen.source.movedTo || !idlePage(chosen.page) || !thread.settledAt || !target.head) return false
    const request = await host(route)
    const verify = async () => (await verifiedTicketMerge(writer, thread.pullRequests ?? [], request, target.head))
      .mergeCommit === sha
    if (!await verify().catch(() => false)) return false
    return db.$transaction(async tx => {
      await confirmImport(tx, deps, chosen, 'settledMove')
      await lockT3WriterRows(tx, [writer])
      const current = await mergedWriterTarget(tx, writer, link, true)
      if (current?.sha !== sha || current.triggerId !== triggerId || current.head !== target.head
        || await tx.devTicketWriter.count({ where: { taskId: writer.taskId, id: { not: id }, releasedAt: null } })
        || !await verify()) return false
      const receipt = { token: chosen.token, sha, settledAt: thread.settledAt }
      return 1 === await tx.$executeRaw`UPDATE dev_ticket_writers
        SET intent = (intent - 'unsettledImportAt' - 'importCleanup' - 'importScanUnavailable') || jsonb_build_object(
          'importToken', ${chosen.token}::text, 'importSettlement', ${JSON.stringify(receipt)}::jsonb)
        WHERE id = ${writer.id}::uuid AND intent = ${JSON.stringify(writer.intent)}::jsonb`
    }, { timeout: 30_000 })
  }
  // The assigned agent can select this exact idle copy for settlement without inheriting its private turns.
  const cleanup = writer.intent.importCleanup
  const selected = cleanup?.token === chosen.token && cleanup.sha === sha && writer.intent.importToken === chosen.token
  // A lost reply needs only a read-back. Changed PR links block new actions, never evidence of a prior one.
  const blocked = !prior && ((cleanup && (!selected || cleanup.pulls !== pullLinks(thread)))
    || (!selected && !chosen.proof.visible.has(thread.latestRunId!))
    || await otherWork(deps, chosen, host).catch(() => true))
  if (!idlePage(chosen.page) || blocked) {
    // Index a verified legacy copy even while requests, other PRs or private turns block settlement.
    // Never promote the index to an action pin. The separate timestamp still expires after one hour.
    if (thread.settled) return false
    const binding = importBinding(writer, chosen)
    if (binding !== writer.intent.importBinding
      && (await confirmImport(db, deps, chosen, false)).thread.settled) return false
    await db.$executeRaw`UPDATE dev_ticket_writers
      SET intent = intent || jsonb_build_object('unsettledImportAt', ${new Date().toISOString()}::text,
        'importBinding', ${binding}::text)
      WHERE id = ${id}::uuid AND released_at IS NOT NULL AND withdrawn_at IS NOT NULL
        AND work_id = ${writer.workId}::uuid AND session_id = ${writer.sessionId}
        AND feedback_state->>'settledMerge' = ${sha}
        AND NOT intent ? 'importSettlement' AND NOT intent ? 'importSuccessor'
        AND intent->>'importBinding' IS NOT DISTINCT FROM ${writer.intent.importBinding ?? null}::text
        AND intent->'importAttempt' IS NOT DISTINCT FROM ${prior ? JSON.stringify(prior) : null}::jsonb
        AND intent->>'importToken' IS NOT DISTINCT FROM ${writer.intent.importToken ?? null}::text`
    return false
  }
  const attempt = { token: chosen.token, threadId: thread.threadId, environmentId: chosen.env.id }
  const check = async (dispatch: boolean) => db.$transaction(async tx => {
    const observed = await confirmImport(tx, deps, chosen, dispatch)
    if (!idlePage(observed)) return false
    await lockT3WriterRows(tx, [writer])
    const current = await mergedWriterTarget(tx, writer, link, true)
    if (current?.sha !== sha || current.triggerId !== triggerId || await tx.devTicketWriter.count({
      where: { taskId: writer.taskId, id: { not: id }, releasedAt: null },
    })) return false
    if (dispatch) {
      const saved = await tx.$executeRaw`UPDATE dev_ticket_writers
        SET intent = intent || jsonb_build_object('importAttempt', ${JSON.stringify(attempt)}::jsonb)
        WHERE id = ${id}::uuid AND NOT (intent ? 'importAttempt' OR intent ? 'importSettlement'
          OR intent ? 'importSuccessor')
          AND intent->'importCleanup' IS NOT DISTINCT FROM ${cleanup ? JSON.stringify(cleanup) : null}::jsonb
          AND intent->>'importToken' IS NOT DISTINCT FROM ${writer.intent.importToken ?? null}::text`
      return saved === 1
    }
    if (!observed.thread.settled) return false
    const changed = await tx.$executeRaw`UPDATE dev_ticket_writers
      SET intent = (intent - 'importScanUnavailable') || jsonb_build_object('importSettlement',
        jsonb_build_object('token', ${attempt.token}::text, 'sha', ${sha}::text))
      WHERE id = ${id}::uuid AND intent->'importAttempt' = ${JSON.stringify(attempt)}::jsonb
        AND NOT intent ? 'importSettlement' AND NOT intent ? 'importSuccessor'`
    return changed === 1
  }, { timeout: 30_000 })
  if (!prior) {
    if (!await check(true)) return false
    let dispatched = false
    try {
      await db.$transaction(async tx => {
        // confirmImport compares the current PR set and status under the destination lock.
        await confirmImport(tx, deps, chosen, true)
        await lockT3WriterRows(tx, [writer])
        const gate = await mergedWriterTarget(tx, writer, link, true)
        if (gate?.sha !== sha || gate.triggerId !== triggerId || await tx.devTicketWriter.count({
          where: { taskId: writer.taskId, id: { not: id }, releasedAt: null },
        })) return
        const pinned = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM dev_ticket_writers
          WHERE id = ${id}::uuid AND intent->'importAttempt' = ${JSON.stringify(attempt)}::jsonb
            AND NOT intent ? 'importSettlement' AND NOT intent ? 'importSuccessor' FOR UPDATE`
        if (!pinned.length) return
        dispatched = true
        await chosen.client.organizeThread(thread.threadId, { action: 'settle' }).catch(() => undefined)
      }, { timeout: 30_000 })
    } finally {
      // Only remove a reservation when no T3 call was made. A lost response must never trigger another call.
      if (!dispatched) await db.$executeRaw`UPDATE dev_ticket_writers SET intent = intent - 'importAttempt'
        WHERE id = ${id}::uuid AND intent->'importAttempt' = ${JSON.stringify(attempt)}::jsonb
          AND NOT intent ? 'importSettlement' AND NOT intent ? 'importSuccessor'`
    }
    if (!dispatched) return false
  }
  return check(false)
}

export async function reconcileTicketImports(db: PrismaClient, resolver: SecretResolver,
  encryption: EncryptionKeyRingInput) {
  const due = await db.$queryRaw<{ id: string }[]>`WITH due AS (
    SELECT id FROM dev_ticket_writers WHERE source = 't3' AND work_unit_id IS NULL
      AND released_at IS NOT NULL AND withdrawn_at IS NOT NULL AND shutdown->>'archived' = 'true'
      AND shutdown->>'missing' IS NULL AND feedback_state->>'mergeWake' = feedback_state->>'settledMerge'
      AND NOT intent ? 'importSettlement' AND NOT intent ? 'importSuccessor'
      AND (checked_at IS NULL OR checked_at < now() - interval '10 minutes')
      AND EXISTS (SELECT 1 FROM agent_ticket_work w WHERE w.id = dev_ticket_writers.work_id
        AND w.status = 'active' AND w.ended_at IS NULL AND w.last_pr_state = 'MERGED')
    ORDER BY checked_at NULLS FIRST, id LIMIT 2 FOR UPDATE SKIP LOCKED
  ) UPDATE dev_ticket_writers w SET checked_at = now() FROM due WHERE w.id = due.id RETURNING w.id`
  for (const row of due) {
    try { await settleTicketImport(db, row.id, resolver, encryption) }
    catch { console.warn('[worker.dev-thread] import verification pending', { linkId: row.id }) }
  }
}
