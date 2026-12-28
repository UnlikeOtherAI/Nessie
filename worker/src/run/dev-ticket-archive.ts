import type { DevThreadLink, Prisma } from '@prisma/client'
import { sameWriterFence } from '@nessie/executor-manage'
import { matchesArchiveDelivery } from '@nessie/mcp-manage'
import { DevSessionOrganizeStateSchema } from '@nessie/schemas'
import { endedWriter, readWriter, type TicketWriter, WriterWithdrawn } from './dev-ticket-writer.js'

/** The old scheme pinned every edit to a rule, including wording changes.
 * An archive can be accounted for using its own delivered launch and a later
 * authorized writer on the identical route. Never substitute the later grant
 * for a transcript, a reference, a move or any ordinary writer operation. */
export async function archiveAuthority(db: Prisma.TransactionClient, writer: TicketWriter, link: DevThreadLink) {
  try {
    await endedWriter(db, writer, link)
    return { writer, link, archiveOnly: false }
  } catch (error) {
    if (!(error instanceof WriterWithdrawn)) throw error
  }
  const denied = () => new WriterWithdrawn('No authority over this archived session.')
  const state = DevSessionOrganizeStateSchema.safeParse(link.organizeState).data
  if (!writer.releasedAt || !writer.withdrawnAt || !writer.sessionId || !writer.lastRunId || writer.workUnitId
    || writer.prNumber || writer.prAttemptAt || writer.publication || writer.pendingTurn || writer.intent.importWatch
    || writer.intent.importBinding || writer.intent.importSuccessor || writer.intent.transfer
    || writer.intent.importAttempt || writer.intent.importToken || writer.intent.importSettlement
    || writer.intent.importCleanup || writer.intent.unconfirmedMoveRun || writer.intent.settledMoveAt
    || !link.fencedAt || !state?.archived || state.snoozed || link.role !== 'implementer'
    || link.id !== writer.id || link.threadId !== writer.sessionId || link.taskId !== writer.taskId
    || link.agentId !== writer.agentId || link.teamId !== writer.teamId || link.projectId !== writer.projectId
    || link.organizationId !== writer.organizationId || link.environmentId !== writer.intent.environmentId
    || link.remoteProjectId !== writer.intent.t3ProjectId) throw denied()

  // Resolve the revision through the particular launch run. An earlier event
  // on the same ticket or a different Computer is not evidence for this link.
  const [proof] = await db.$queryRaw<{ id: string; triggerId: string; launchRevision: string }[]>`
    SELECT n.id, w.trigger_id AS "triggerId", q.launch_revision AS "launchRevision"
    FROM dev_ticket_writers d
    JOIN agent_ticket_work w ON w.id = d.work_id AND w.agent_id = d.agent_id AND w.task_id = d.task_id
      AND w.project_id = d.project_id AND w.organization_id = d.organization_id AND w.status = 'active'
      AND w.ended_at IS NULL AND w.delivery_receipt->>'hold' IS NULL AND w.delivery_receipt->>'deliveryPolicy' IS NULL
    JOIN runs r ON r.id = ${link.runId}::uuid AND r.ticket_work_id = w.id AND r.agent_id = w.agent_id
      AND r.trigger_id = w.trigger_id AND r.thread_id = w.thread_id AND r.status = 'completed'
    JOIN agent_trigger_deliveries q ON q.id = r.trigger_delivery_id AND q.trigger_id = w.trigger_id
      AND q.status = 'delivered' AND q.payload->>'taskId' = w.task_id::text AND q.created_at <= d.created_at
    JOIN dev_ticket_writers n ON n.work_id = d.work_id AND n.created_at > d.created_at
      AND n.source = 't3' AND n.work_unit_id IS NULL AND n.last_run_id IS NOT NULL AND n.session_id <> d.session_id
      AND n.machine_id = d.machine_id AND n.intent->'repository' = d.intent->'repository'
    WHERE d.id = ${writer.id}::uuid AND d.work_id = ${writer.workId}::uuid AND d.source = 't3'
    ORDER BY n.created_at DESC, n.id LIMIT 1`
  if (!proof) throw denied()
  const next = await readWriter(db, proof.id)
  const target = next && await db.devThreadLink.findUnique({ where: { id: proof.id } })
  if (!next || !target || !sameWriterFence(writer, next) || !next.sessionId || !next.lastRunId || next.workUnitId
    || next.sessionId === writer.sessionId || next.machineId !== writer.machineId
    || next.intent.instanceId !== writer.intent.instanceId || next.intent.policy !== writer.intent.policy
    || next.intent.environmentId !== link.environmentId || next.intent.t3ProjectId !== link.remoteProjectId
    || target.environmentId !== link.environmentId || target.remoteProjectId !== link.remoteProjectId
    || target.credentialDigest !== link.credentialDigest || target.teamId !== link.teamId
    || target.organizationId !== link.organizationId || target.projectId !== link.projectId
    || target.taskId !== link.taskId || (target.fencedAt && !next.releasedAt)
    || !await matchesArchiveDelivery(db, writer, writer.intent.instanceId,
      { ...proof, previous: writer.intent.grant, replacement: next.intent.grant })) throw denied()
  await endedWriter(db, next, target)
  return { writer: next, link: target, archiveOnly: true }
}
