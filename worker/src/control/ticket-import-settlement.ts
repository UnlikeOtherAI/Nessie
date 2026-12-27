import { lockT3WriterRows } from '@nessie/executor-manage'
import { devT3Connection, type SecretResolver } from '@nessie/mcp-manage'
import type { EncryptionKeyRingInput } from '@nessie/runtime'
import type { PrismaClient } from '@prisma/client'
import { confirmImport, discoverImports, selectImport } from '../run/dev-ticket-import.js'
import { idle, pullLinks } from '../run/dev-ticket-import-proof.js'
import { currentWorkspace, readWriter } from '../run/dev-ticket-writer.js'
import { ticketWorkspaces, type WorkspaceReader } from '../run/dev-ticket-workspace.js'
import { mergedWriterTarget } from './ticket-merge-reconciliation.js'

/** Source archival and PR delivery do not depend on finding a copy. Only the exact attempt
 * can be read back after a lost reply. Never re-settle a copy someone may have reopened. */
export async function settleTicketImport(db: PrismaClient, id: string, resolver: SecretResolver,
  encryption: EncryptionKeyRingInput, connect = devT3Connection, readRoutes: WorkspaceReader = ticketWorkspaces(db)) {
  const writer = await readWriter(db, id)
  if (!writer?.releasedAt || !writer.withdrawnAt || writer.intent.importSettlement) return false
  const link = await db.devThreadLink.findUnique({ where: { id } })
  if (!link) return false
  const target = await mergedWriterTarget(db, writer, link, true)
  if (!target) return false
  const { sha, triggerId } = target
  const route = await currentWorkspace(db, writer, link, readRoutes)
  const deps = { db, writer, link, resolver, encryption, connect, readRoutes, triggerId, route, ownerUserId: null }
  const prior = writer.intent.importAttempt
  const chosen = selectImport(await discoverImports(deps), prior?.token ?? writer.intent.importToken)
  if (!chosen || !chosen.source.archived || !chosen.source.settled) return false
  const { thread } = chosen.page
  // The assigned agent can select this exact idle copy for settlement without inheriting its private turns.
  const cleanup = writer.intent.importCleanup
  const selected = cleanup?.token === chosen.token && cleanup.sha === sha && writer.intent.importToken === chosen.token
  if (cleanup && (!selected || cleanup.pulls !== pullLinks(thread))) return false
  if (thread.pullRequests?.some(p => p.state === 'open')) return false
  if (!idle(thread) || (!selected && !chosen.proof.visible.has(thread.latestRunId!))) {
    // The reminder needs only the time of a verified discrepancy. Never retain a private turn or route.
    if (!thread.settled) await db.$executeRaw`UPDATE dev_ticket_writers
      SET intent = intent || jsonb_build_object('unsettledImportAt', ${new Date().toISOString()}::text)
      WHERE id = ${id}::uuid AND released_at IS NOT NULL AND withdrawn_at IS NOT NULL
        AND feedback_state->>'settledMerge' = ${sha} AND NOT intent ? 'importSettlement'
        AND intent->>'importToken' IS NOT DISTINCT FROM ${writer.intent.importToken ?? null}::text`
    return false
  }
  const attempt = { token: chosen.token, threadId: thread.threadId, environmentId: chosen.env.id }
  const check = async (dispatch: boolean) => db.$transaction(async tx => {
    const t = await confirmImport(tx, deps, chosen, dispatch)
    if (!idle(t)) return false
    await lockT3WriterRows(tx, [writer])
    const current = await mergedWriterTarget(tx, writer, link, true)
    if (current?.sha !== sha || current.triggerId !== triggerId || await tx.devTicketWriter.count({
      where: { taskId: writer.taskId, id: { not: id }, releasedAt: null },
    })) return false
    if (dispatch) {
      const saved = await tx.$executeRaw`UPDATE dev_ticket_writers
        SET intent = intent || jsonb_build_object('importAttempt', ${JSON.stringify(attempt)}::jsonb)
        WHERE id = ${id}::uuid AND NOT (intent ? 'importAttempt' OR intent ? 'importSettlement')
          AND intent->'importCleanup' IS NOT DISTINCT FROM ${cleanup ? JSON.stringify(cleanup) : null}::jsonb
          AND intent->>'importToken' IS NOT DISTINCT FROM ${writer.intent.importToken ?? null}::text`
      return saved === 1
    }
    if (!t.settled) return false
    const changed = await tx.$executeRaw`UPDATE dev_ticket_writers
      SET intent = intent || jsonb_build_object('importSettlement',
        jsonb_build_object('token', ${attempt.token}::text, 'sha', ${sha}::text))
      WHERE id = ${id}::uuid AND intent->'importAttempt' = ${JSON.stringify(attempt)}::jsonb
        AND NOT intent ? 'importSettlement'`
    return changed === 1
  }, { timeout: 30_000 })
  if (!prior) {
    if (!await check(true)) return false
    await db.$transaction(async tx => {
      const latest = await confirmImport(tx, deps, chosen, true)
      if (latest.pullRequests?.some(p => p.state === 'open')) return
      await lockT3WriterRows(tx, [writer])
      const gate = await mergedWriterTarget(tx, writer, link, true)
      if (gate?.sha !== sha || gate.triggerId !== triggerId || await tx.devTicketWriter.count({
        where: { taskId: writer.taskId, id: { not: id }, releasedAt: null },
      })) return
      await chosen.client.organizeThread(thread.threadId, { action: 'settle' }).catch(() => undefined)
    }, { timeout: 30_000 })
  }
  return check(false)
}

export async function reconcileTicketImports(db: PrismaClient, resolver: SecretResolver,
  encryption: EncryptionKeyRingInput) {
  const due = await db.$queryRaw<{ id: string }[]>`WITH due AS (
    SELECT id FROM dev_ticket_writers WHERE source = 't3' AND work_unit_id IS NULL
      AND released_at IS NOT NULL AND withdrawn_at IS NOT NULL AND shutdown->>'archived' = 'true'
      AND shutdown->>'missing' IS NULL AND feedback_state->>'mergeWake' = feedback_state->>'settledMerge'
      AND NOT intent ? 'importSettlement' AND (checked_at IS NULL OR checked_at < now() - interval '10 minutes')
      AND EXISTS (SELECT 1 FROM agent_ticket_work w WHERE w.id = dev_ticket_writers.work_id
        AND w.status = 'active' AND w.ended_at IS NULL AND w.last_pr_state = 'MERGED')
    ORDER BY checked_at NULLS FIRST, id LIMIT 2 FOR UPDATE SKIP LOCKED
  ) UPDATE dev_ticket_writers w SET checked_at = now() FROM due WHERE w.id = due.id RETURNING w.id`
  for (const row of due) {
    try { await settleTicketImport(db, row.id, resolver, encryption) }
    catch { console.warn('[worker.dev-thread] import verification pending', { linkId: row.id }) }
  }
}
