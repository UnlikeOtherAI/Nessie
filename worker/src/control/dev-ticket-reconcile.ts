import { shutdownWriter, type TicketHost } from '../run/dev-ticket-host.js'
import { reconcilePublication, publisher } from '../run/dev-ticket-pull-request.js'
import type { PrismaClient } from '@prisma/client'
import { devT3Connection, type SecretResolver } from '@nessie/mcp-manage'
import { currentWorkspace, currentWriter, readWriter, WriterWithdrawn } from '../run/dev-ticket-writer.js'
import { ticketWorkspaces, type WorkspaceReader } from '../run/dev-ticket-workspace.js'

/** An interruption is a cleanup operation, never permission to read the conversation,
 * send a turn, publish a PR or accept a result under a former assignee's authority. */
export async function reconcileWithdrawnWriter(db: PrismaClient, id: string, resolver: SecretResolver,
  connect = devT3Connection, routes: WorkspaceReader = ticketWorkspaces,
  host?: TicketHost, publicationHost = publisher) {
  const writer = await readWriter(db, id)
  if (!writer || writer.releasedAt) return
  const link = await db.devThreadLink.findUnique({ where: { id } })
  if (!link || writer.sessionId !== link.threadId || link.organizationId !== writer.organizationId
    || link.teamId !== writer.teamId || writer.taskId !== link.taskId || writer.agentId !== link.agentId) return
  if (!writer.withdrawnAt) {
    const work = await db.agentTicketWork.findUnique({ where: { id: writer.workId },
      select: { status: true, endedAt: true, task: { select: { assignmentRevision: true, startGeneration: true } } } })
    // Parking or waiting for a Computer retains the reservation and the original outcome.
    const parked = work && !work.endedAt && ['parked', 'waiting_machine', 'queued'].includes(work.status)
      && work.task.assignmentRevision === writer.assignmentRevision
      && work.task.startGeneration === writer.generation
    try {
      if (parked) await currentWorkspace(db, writer, link, routes)
      else await currentWriter(db, writer, link, routes)
      return
    } catch (error) {
      if (!(error instanceof WriterWithdrawn)) throw error
    }
    if (!await db.$executeRaw`UPDATE dev_ticket_writers SET withdrawn_at = now()
      WHERE id = ${id}::uuid AND released_at IS NULL AND withdrawn_at IS NULL
        AND last_run_id IS NOT DISTINCT FROM ${writer.lastRunId}
        AND session_id IS NOT DISTINCT FROM ${writer.sessionId}`) return
  }
  // A best-effort interrupt accelerates shutdown. Only the host that issued
  // branch access can fence delayed launches, queued sends and credentials.
  if (link.threadId && await db.devEnvironment.count({ where: { id: link.environmentId,
    machineId: writer.machineId, teamId: writer.teamId, organizationId: writer.organizationId,
    instanceId: writer.intent.instanceId } })) {
    try {
      const remote = await connect(db, resolver, writer.organizationId, writer.intent.instanceId, null)
      if (remote.credentialDigest === link.credentialDigest) {
        await remote.client.interrupt(link.threadId, id + '/withdrawn/' + (writer.lastRunId ?? 'start'))
      }
    } catch { /* Removal of a personal sign-in never removes the host cleanup route. */ }
  }
  const receipt = await shutdownWriter(writer, host)
  if (!await reconcilePublication(db, writer, routes, publicationHost,
    receipt.publicationNeverDispatched === true)) return
  await db.$transaction(async tx => {
    if (!await tx.$executeRaw`UPDATE dev_ticket_writers SET released_at = now(),
        pending_turn = NULL, pending_digest = NULL, intent = intent - 'sealedStart',
        shutdown = ${JSON.stringify(receipt)}::jsonb, session_id = ${receipt.threadId}, no_work = ${receipt.noWork},
        publication = NULL
      WHERE id = ${id}::uuid AND released_at IS NULL AND withdrawn_at IS NOT NULL
        AND pending_turn IS NOT DISTINCT FROM ${writer.pendingTurn}::uuid
        AND (pr_attempt_at IS NULL OR pr_number IS NOT NULL)
        AND last_run_id IS NOT DISTINCT FROM ${writer.lastRunId}
        AND session_id IS NOT DISTINCT FROM ${writer.sessionId}`) return
    await tx.devThreadLink.update({ where: { id }, data: {
      threadId: receipt.threadId, state: 'closed', waitingKind: null,
    } })
  })
}

export async function reconcileTicketWriters(db: PrismaClient, resolver: SecretResolver) {
  const rows = await db.$queryRaw<{ id: string }[]>`
    WITH due AS (
      SELECT id FROM dev_ticket_writers WHERE source = 't3' AND released_at IS NULL
        AND (checked_at IS NULL OR checked_at < now() - interval '30 seconds')
      ORDER BY checked_at NULLS FIRST, id LIMIT 8 FOR UPDATE SKIP LOCKED
    ) UPDATE dev_ticket_writers w SET checked_at = now() FROM due WHERE w.id = due.id RETURNING w.id`
  await Promise.all(rows.map(async row => {
    try { await reconcileWithdrawnWriter(db, row.id, resolver) }
    catch { console.warn('[worker.dev-thread] writer reconciliation pending', { linkId: row.id }) }
  }))
}
