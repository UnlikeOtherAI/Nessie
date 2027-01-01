import type { DevThreadLink, Prisma } from '@prisma/client'
import { sameWriterFence } from '@nessie/executor-manage'
import { matchesArchiveDelivery, matchesRotatedArchiveDelivery, ticketLaunchGrants } from '@nessie/mcp-manage'
import { DevSessionOrganizeStateSchema } from '@nessie/schemas'
import { reconciliationWork } from '../control/ticket-work-eligibility.js'
import { sameRepository } from './dev-ticket-import.js'
import { writerPullRequestUrl } from './repository-feedback-changes.js'
import { digest } from './dev-ticket-workspace.js'
import { endedWriter, isShutdownArchivedBeforeObservation, readWriter, type TicketWriter,
  WriterWithdrawn } from './dev-ticket-writer.js'

const denied = () => new WriterWithdrawn('No authority over this archived session.')

function requireArchivedWriter(writer: TicketWriter, link: DevThreadLink) {
  const state = DevSessionOrganizeStateSchema.safeParse(link.organizeState).data
  const archived = Boolean(state?.archived || isShutdownArchivedBeforeObservation(writer, link))
  if (!writer.releasedAt || !writer.withdrawnAt || !writer.sessionId || !writer.lastRunId || writer.workUnitId
    || !writer.branch || !writer.worktree
    || writer.publication || writer.pendingTurn
    || writer.intent.recoveredMergeRun || writer.intent.approvedMoveSettlement || writer.intent.importWatch
    || writer.intent.importBinding || writer.intent.importSuccessor
    || writer.intent.importAttempt || writer.intent.importToken || writer.intent.importSettlement
    || writer.intent.importCleanup || writer.intent.unconfirmedMoveRun || writer.intent.settledMoveAt
    || !link.fencedAt || state?.snoozed || (!archived && !writer.intent.archiveRetirement)
    || link.role !== 'implementer'
    || link.id !== writer.id || link.threadId !== writer.sessionId || link.taskId !== writer.taskId
    || link.agentId !== writer.agentId || link.teamId !== writer.teamId || link.projectId !== writer.projectId
    || link.organizationId !== writer.organizationId || link.environmentId !== writer.intent.environmentId
    || link.remoteProjectId !== writer.intent.t3ProjectId) throw denied()
  return state
}

type Binding = { writer: TicketWriter; link: DevThreadLink }
type ActiveWork = { triggerId: string; awaitingAnswerAt: Date | null }

// Every edge needs its own completed launch delivery and unchanged descriptor grant.
async function transferSuccessor(db: Prisma.TransactionClient, { writer, link }: Binding, work: ActiveWork) {
  const [proof, ambiguous] = await db.$queryRaw<{ id: string; triggerId: string; launchRevision: string; createdAt: Date }[]>`
    SELECT n.id, w.trigger_id AS "triggerId", q.launch_revision AS "launchRevision", d.created_at AS "createdAt"
    FROM dev_ticket_writers d
    JOIN agent_ticket_work w ON w.id = d.work_id AND w.agent_id = d.agent_id AND w.task_id = d.task_id
      AND w.project_id = d.project_id AND w.organization_id = d.organization_id AND w.status = 'active'
      AND w.trigger_id = ${work.triggerId}::uuid
      AND w.ended_at IS NULL AND w.delivery_receipt->>'hold' IS NULL AND w.delivery_receipt->>'deliveryPolicy' IS NULL
    JOIN runs r ON r.id = ${link.runId}::uuid AND r.ticket_work_id = w.id AND r.agent_id = w.agent_id
      AND r.trigger_id = w.trigger_id AND r.thread_id = w.thread_id AND r.status = 'completed'
    JOIN agent_trigger_deliveries q ON q.id = r.trigger_delivery_id AND q.trigger_id = w.trigger_id
      AND q.status = 'delivered' AND q.payload->>'taskId' = w.task_id::text AND q.created_at <= d.created_at
      AND (q.payload->>'workId' IS NULL OR q.payload->>'workId' = w.id::text)
    JOIN dev_ticket_writers n ON n.work_id = d.work_id AND n.created_at > d.created_at
      AND n.source = 't3' AND n.work_unit_id IS NULL AND n.last_run_id IS NOT NULL AND n.id <> d.id
      AND (n.session_id <> d.session_id OR n.machine_id <> d.machine_id)
      AND n.assignment_revision = d.assignment_revision AND n.generation = d.generation AND n.branch = d.branch
      AND n.organization_id = d.organization_id AND n.team_id = d.team_id AND n.project_id = d.project_id
      AND n.task_id = d.task_id AND n.agent_id = d.agent_id
      AND n.intent->'transfer'->>'from' = d.id::text
      AND n.intent->'transfer'->>'number' = d.pr_number::text
      AND n.intent->'repository'->>'provider' = d.intent->'repository'->>'provider'
      AND n.intent->'repository'->>'host' = d.intent->'repository'->>'host'
      AND n.intent->'repository'->>'repositoryId' = d.intent->'repository'->>'repositoryId'
      AND lower(n.intent->'repository'->>'repository') = lower(d.intent->'repository'->>'repository')
      AND n.intent->'repository'->>'base' = d.intent->'repository'->>'base'
    JOIN dev_thread_links nl ON nl.id = n.id AND nl.thread_id = n.session_id AND nl.role = 'implementer'
      AND nl.environment_id::text = n.intent->>'environmentId'
      AND nl.remote_project_id = n.intent->>'t3ProjectId'
      AND (nl.fenced_at IS NULL OR n.released_at IS NOT NULL)
      AND nl.task_id = n.task_id AND nl.agent_id = n.agent_id AND nl.team_id = n.team_id
      AND nl.project_id = n.project_id AND nl.organization_id = n.organization_id
    WHERE d.id = ${writer.id}::uuid AND d.work_id = ${writer.workId}::uuid AND d.source = 't3'
      AND d.pr_number = ${writer.prNumber}
    ORDER BY n.created_at DESC, n.id LIMIT 2`
  if (!proof || ambiguous) throw denied()
  const next = await readWriter(db, proof.id)
  const target = next && await db.devThreadLink.findUnique({ where: { id: proof.id } })
  if (!next || !target || !sameWriterFence(writer, next) || !next.sessionId || !next.lastRunId || next.workUnitId
    || (next.sessionId === writer.sessionId && next.machineId === writer.machineId)
    || next.branch !== writer.branch || target.role !== 'implementer'
    || !sameRepository(next.intent.repository, writer.intent.repository)
    || next.intent.transfer?.from !== writer.id || next.intent.transfer?.number !== writer.prNumber
    || next.intent.environmentId !== target.environmentId || next.intent.t3ProjectId !== target.remoteProjectId
    || target.teamId !== link.teamId || target.organizationId !== link.organizationId
    || target.projectId !== link.projectId || target.taskId !== link.taskId
    || (target.fencedAt && !next.releasedAt)
    || !await matchesRotatedArchiveDelivery(db, writer, writer.intent.instanceId, proof)) throw denied()
  return { writer: next, link: target }
}

// After a cross-Computer transfer, the destination can restart on the same
// route under a new trigger. An old grant is evidence of history only. Require
// an unbroken PR lineage to a writer with current authority on that route.
async function transferredArchiveAuthority(db: Prisma.TransactionClient, writer: TicketWriter, link: DevThreadLink,
  work: ActiveWork) {
  await endedWriter(db, writer, link, { allowGrantRotation: true })
  let source = { writer, link }
  const seen = new Set([JSON.stringify([writer.machineId, writer.sessionId])])
  const marker = writer.intent.transfer?.marker ?? writer.id
  for (;;) {
    const next = await transferSuccessor(db, source, work)
    const n = next.writer
    const physical = JSON.stringify([n.machineId, n.sessionId])
    if (seen.has(physical)) throw denied()
    const { rotated } = await endedWriter(db, n, next.link, { allowGrantRotation: true })
    if (source.writer !== writer) {
      const prior = source.writer
      if (n.machineId !== prior.machineId || n.intent.instanceId !== prior.intent.instanceId
        || n.intent.policy !== prior.intent.policy || next.link.environmentId !== source.link.environmentId
        || next.link.remoteProjectId !== source.link.remoteProjectId
        || next.link.credentialDigest !== source.link.credentialDigest) throw denied()
    }
    if (rotated || source.writer !== writer) {
      if (n.prNumber !== writer.prNumber || !source.writer.prHead || n.intent.transfer?.head !== source.writer.prHead
        || n.intent.transfer.marker !== marker) throw denied()
    }
    if (!rotated) return { ...next, archiveOnly: true, awaitingAnswer: !!work.awaitingAnswerAt }
    requireArchivedWriter(n, next.link)
    if (n.intent.archiveRetirement) throw denied()
    seen.add(physical)
    source = next
  }
}

/** The old scheme pinned every edit to a rule, including wording changes.
 * An archive can be accounted for using its own delivered launch and a later
 * authorized writer on the identical route (or verified PR transfer). Never
 * substitute the later grant for a transcript, reference, move or ordinary action. */
export async function archiveAuthority(db: Prisma.TransactionClient, writer: TicketWriter, link: DevThreadLink) {
  try {
    await endedWriter(db, writer, link)
    const awaitingAnswer = writer.intent.archiveRetirement
      && (await reconciliationWork(db, writer))?.awaitingAnswerAt
    return { writer, link, archiveOnly: false, awaitingAnswer: Boolean(awaitingAnswer) }
  } catch (error) {
    if (!(error instanceof WriterWithdrawn)) throw error
  }
  const state = requireArchivedWriter(writer, link)
  const work = await reconciliationWork(db, writer)
  if (!work?.triggerId) throw denied()
  if (writer.prNumber) {
    return transferredArchiveAuthority(db, writer, link, { triggerId: work.triggerId,
      awaitingAnswerAt: work.awaitingAnswerAt })
  }
  if (!state || writer.prHead || writer.prAttemptAt || writer.intent.resumedRun
    || writer.intent.originalEnvironmentId || writer.intent.transfer) throw denied()
  const grant = await ticketLaunchGrants(db, writer, writer.intent.instanceId)
  if (!grant) throw denied()
  // Resolve the revision through the particular launch run. An earlier event
  // on the same ticket or a different Computer is not evidence for this link.
  const [proof] = await db.$queryRaw<{ id: string; triggerId: string; launchRevision: string }[]>`
    SELECT n.id, w.trigger_id AS "triggerId", q.launch_revision AS "launchRevision"
    FROM dev_ticket_writers d
    JOIN agent_ticket_work w ON w.id = d.work_id AND w.agent_id = d.agent_id AND w.task_id = d.task_id
      AND w.project_id = d.project_id AND w.organization_id = d.organization_id AND w.status = 'active'
      AND w.trigger_id = ${work.triggerId}::uuid
      AND w.ended_at IS NULL AND w.delivery_receipt->>'hold' IS NULL AND w.delivery_receipt->>'deliveryPolicy' IS NULL
    JOIN runs r ON r.id = ${link.runId}::uuid AND r.ticket_work_id = w.id AND r.agent_id = w.agent_id
      AND r.trigger_id = w.trigger_id AND r.thread_id = w.thread_id AND r.status = 'completed'
    JOIN agent_trigger_deliveries q ON q.id = r.trigger_delivery_id AND q.trigger_id = w.trigger_id
      AND q.status = 'delivered' AND q.payload->>'taskId' = w.task_id::text AND q.created_at <= d.created_at
      AND (q.payload->>'workId' IS NULL OR q.payload->>'workId' = w.id::text)
    JOIN dev_ticket_writers n ON n.work_id = d.work_id AND n.created_at > d.created_at
      AND n.source = 't3' AND n.work_unit_id IS NULL AND n.last_run_id IS NOT NULL AND n.session_id <> d.session_id
      AND n.assignment_revision = d.assignment_revision AND n.generation = d.generation AND n.branch = d.branch
      AND n.organization_id = d.organization_id AND n.team_id = d.team_id AND n.project_id = d.project_id
      AND n.task_id = d.task_id AND n.agent_id = d.agent_id AND n.intent->>'grant' = ${grant.current}
      AND n.machine_id = d.machine_id AND n.intent->'repository' = d.intent->'repository'
      AND n.intent->>'instanceId' = d.intent->>'instanceId' AND n.intent->>'policy' = d.intent->>'policy'
      AND n.intent->>'environmentId' = d.intent->>'environmentId'
      AND n.intent->>'t3ProjectId' = d.intent->>'t3ProjectId'
    JOIN dev_thread_links nl ON nl.id = n.id AND nl.thread_id = n.session_id AND nl.role = 'implementer'
      AND nl.environment_id = ${link.environmentId}::uuid AND nl.remote_project_id = ${link.remoteProjectId}
      AND nl.credential_digest = ${link.credentialDigest} AND (nl.fenced_at IS NULL OR n.released_at IS NOT NULL)
      AND nl.task_id = n.task_id AND nl.agent_id = n.agent_id AND nl.team_id = n.team_id
      AND nl.project_id = n.project_id AND nl.organization_id = n.organization_id
    WHERE d.id = ${writer.id}::uuid AND d.work_id = ${writer.workId}::uuid AND d.source = 't3'
    ORDER BY n.created_at DESC, n.id LIMIT 1`
  if (!proof) throw denied()
  const next = await readWriter(db, proof.id)
  const target = next && await db.devThreadLink.findUnique({ where: { id: proof.id } })
  if (!next || !target || !sameWriterFence(writer, next) || !next.sessionId || !next.lastRunId || next.workUnitId
    || next.sessionId === writer.sessionId || next.machineId !== writer.machineId || next.branch !== writer.branch
    || target.role !== 'implementer' || digest(next.intent.repository) !== digest(writer.intent.repository)
    || next.intent.instanceId !== writer.intent.instanceId || next.intent.policy !== writer.intent.policy
    || next.intent.environmentId !== link.environmentId || next.intent.t3ProjectId !== link.remoteProjectId
    || target.environmentId !== link.environmentId || target.remoteProjectId !== link.remoteProjectId
    || target.credentialDigest !== link.credentialDigest || target.teamId !== link.teamId
    || target.organizationId !== link.organizationId || target.projectId !== link.projectId
    || target.taskId !== link.taskId || (target.fencedAt && !next.releasedAt)
    || !await matchesArchiveDelivery(db, writer, writer.intent.instanceId,
      { ...proof, previous: writer.intent.grant, replacement: next.intent.grant })) throw denied()
  await endedWriter(db, next, target)
  return { writer: next, link: target, archiveOnly: true, awaitingAnswer: !!work.awaitingAnswerAt }
}

/** A released, withdrawn PR-carrying writer whose PR is recorded as merged on
 * active ticket work stays visible as read-only in session references and can
 * verify the landed PR on GitHub (`mergedEvidence`, `pullRequest`,
 * `verifyReleasedMerge`) after a trigger authority rotation when its launch
 * delivery and unchanged Computer descriptor grant prove origin. Never grants
 * T3 transcript, import/transfer inspection, or T3 organize/mutation access. */
export async function rotatedMergedReadAuthority(
  db: Prisma.TransactionClient, writer: TicketWriter, link: DevThreadLink,
) {
  if (!writer.releasedAt || !writer.withdrawnAt || !writer.sessionId || !writer.lastRunId || writer.workUnitId
    || !writer.prNumber || !writer.branch || !writer.worktree || writer.publication || writer.pendingTurn
    || writer.intent.archiveRetirement || !link.fencedAt || link.role !== 'implementer'
    || link.id !== writer.id || link.threadId !== writer.sessionId || link.taskId !== writer.taskId
    || link.agentId !== writer.agentId || link.teamId !== writer.teamId || link.projectId !== writer.projectId
    || link.organizationId !== writer.organizationId || link.environmentId !== writer.intent.environmentId
    || link.remoteProjectId !== writer.intent.t3ProjectId) throw denied()
  const { rotated } = await endedWriter(db, writer, link, { allowGrantRotation: true })
  if (!rotated) throw denied()
  const work = await reconciliationWork(db, writer)
  if (!work?.triggerId) throw denied()
  const [proof] = await db.$queryRaw<{
    triggerId: string; launchRevision: string; createdAt: Date; pullRequestUrl: string | null; confirmedMerged: boolean
  }[]>`
    SELECT w.trigger_id AS "triggerId", q.launch_revision AS "launchRevision", d.created_at AS "createdAt",
      w.pull_request_url AS "pullRequestUrl",
      (d.feedback_state->>'status' = 'confirmed'
        AND upper(COALESCE(d.feedback_state#>>'{snapshot,state}', '')) = 'MERGED') AS "confirmedMerged"
    FROM dev_ticket_writers d
    JOIN agent_ticket_work w ON w.id = d.work_id AND w.agent_id = d.agent_id AND w.task_id = d.task_id
      AND w.project_id = d.project_id AND w.organization_id = d.organization_id AND w.status = 'active'
      AND w.trigger_id = ${work.triggerId}::uuid
      AND w.ended_at IS NULL AND w.delivery_receipt->>'hold' IS NULL AND w.delivery_receipt->>'deliveryPolicy' IS NULL
      AND upper(COALESCE(w.last_pr_state, '')) = 'MERGED'
    JOIN runs r ON r.id = ${link.runId}::uuid AND r.ticket_work_id = w.id AND r.agent_id = w.agent_id
      AND r.trigger_id = w.trigger_id AND r.thread_id = w.thread_id
    JOIN agent_trigger_deliveries q ON q.id = r.trigger_delivery_id AND q.trigger_id = w.trigger_id
      AND q.status = 'delivered' AND q.payload->>'taskId' = w.task_id::text AND q.created_at <= d.created_at
      AND (q.payload->>'workId' IS NULL OR q.payload->>'workId' = w.id::text)
    WHERE d.id = ${writer.id}::uuid AND d.work_id = ${writer.workId}::uuid AND d.source = 't3'
      AND d.pr_number = ${writer.prNumber}
      AND NOT EXISTS (
        SELECT 1 FROM dev_ticket_writers later
        WHERE later.work_id = d.work_id AND later.created_at > d.created_at AND later.id <> d.id
          AND later.source = 't3' AND later.work_unit_id IS NULL
      )
    LIMIT 1`
  const urlMatches = Boolean(proof?.pullRequestUrl
    && proof.pullRequestUrl.toLowerCase() === writerPullRequestUrl(writer).toLowerCase())
  if (!proof || (!urlMatches && !proof.confirmedMerged)
    || !await matchesRotatedArchiveDelivery(db, writer, writer.intent.instanceId, proof)) throw denied()
  return { writer, link, archiveOnly: true, awaitingAnswer: !!work.awaitingAnswerAt }
}

/** Authorizes GitHub-only read verification (`mergedEvidence`, `pullRequest`,
 * `verifyReleasedMerge`) on an ended writer, falling back to
 * `rotatedMergedReadAuthority` only when trigger authority rotated after merge. */
export async function authorizeEndedMergedHostRead(
  db: Prisma.TransactionClient, writer: TicketWriter, link: DevThreadLink,
) {
  try {
    await endedWriter(db, writer, link)
    return { allowGrantRotation: false }
  } catch (error) {
    if (!(error instanceof WriterWithdrawn)) throw error
    try {
      await rotatedMergedReadAuthority(db, writer, link)
      return { allowGrantRotation: true }
    } catch (fallbackError) {
      if (fallbackError instanceof WriterWithdrawn) throw error
      throw fallbackError
    }
  }
}
