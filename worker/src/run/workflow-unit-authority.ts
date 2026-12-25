import type { Prisma } from '@prisma/client'
import type { WorkflowEvidenceIdentity } from '@nessie/schemas'
import type { TicketWriter } from './dev-ticket-writer.js'

type Db = Prisma.TransactionClient
type UnitWriter = Pick<TicketWriter, 'workUnitId' | 'id' | 'workId' | 'generation' | 'taskId' | 'teamId' | 'organizationId'>

/** The ticket grant and the workflow grant are independent. A reservation
 * remains exclusive while either is suspended. This is not a release path. */
export async function currentUnitAuthority(tx: Db, writer: UnitWriter) {
  if (!writer.workUnitId) return true
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    SELECT u.id FROM workflow_work_units u
    JOIN workflow_runs_v2 r ON r.id = u.workflow_run_id
    JOIN workflow_installations_v2 i ON i.id = r.installation_id AND i.revision_id = r.revision_id
    JOIN workflow_revisions v ON v.id = r.revision_id
    JOIN workflow_definitions d ON d.id = v.definition_id
    JOIN agent_ticket_work a ON a.task_id = r.task_id AND a.started_by_user_id = r.delegated_actor_id
    JOIN dev_ticket_writers w ON w.work_unit_id = u.id AND w.work_id = a.id
    WHERE u.id = ${writer.workUnitId}::uuid AND w.id = ${writer.id}::uuid AND a.id = ${writer.workId}::uuid
      AND r.task_id = ${writer.taskId}::uuid AND d.team_id = ${writer.teamId}::uuid
      AND d.organization_id = ${writer.organizationId}::uuid AND u.generation = ${writer.generation}
      AND r.status IN ('running', 'waiting') AND i.revoked_at IS NULL AND w.released_at IS NULL
      AND (r.event = 'manual' OR (i.grant_id = r.grant_id AND i.responsible_actor_id = r.delegated_actor_id))`
  return !!row
}

/** Called solely by the verified T3 review path inside its receipt transaction.
 * The review has no authority to approve a human gate or attest a deployment. */
export async function recordUnitReview(tx: Db, writer: UnitWriter, receipt: {
  head: string; provider: string; policyRevision: string; sessionId: string; runId: string
  number: number; attempt: number; passed: boolean; model?: string; effort?: string; warnings?: string[]
}) {
  const workUnit = writer.workUnitId
  if (!workUnit) return
  const [unit] = await tx.$queryRaw<{ repository: string }[]>`
    SELECT u.repository FROM workflow_work_units u JOIN dev_ticket_writers w ON w.work_unit_id = u.id
    WHERE u.id = ${workUnit}::uuid AND w.id = ${writer.id}::uuid AND w.released_at IS NULL
      AND w.withdrawn_at IS NULL AND w.pr_number = ${receipt.number} AND w.pr_head = ${receipt.head}
      AND w.generation = ${writer.generation} AND u.generation = w.generation
      AND u.pull_request->>'headSha' = w.pr_head AND u.repository = w.canonical_repository
    FOR UPDATE OF w, u`
  if (!unit) throw new Error('WORKFLOW_REVIEW_HEAD_CHANGED')
  const identity: WorkflowEvidenceIdentity = {
    repo: unit.repository, workUnit, generation: writer.generation, headSha: receipt.head,
    provider: receipt.provider, checkId: receipt.sessionId, policyRevision: receipt.policyRevision,
    environment: 't3_review', attempt: receipt.attempt,
  }
  const value = {
    ...identity, warnings: receipt.warnings, model: receipt.model,
    effort: receipt.effort, runId: receipt.runId, passed: receipt.passed
  }
  await tx.$executeRaw`
    UPDATE workflow_work_units SET evidence = coalesce((
      SELECT jsonb_agg(entry) FROM jsonb_array_elements(evidence) entry
      WHERE entry->>'environment' IS DISTINCT FROM 't3_review' OR entry->>'checkId' IS DISTINCT FROM ${receipt.sessionId}
    ), '[]'::jsonb) || jsonb_build_array(${JSON.stringify(value)}::jsonb)
    WHERE id = ${workUnit}::uuid`
}

/** Only complete, authenticated host reads attest CI. Incomplete reads,
 * reruns and head drift immediately withdraw prior green results. */
export async function refreshUnitChecks(tx: Db, writer: UnitWriter & { prHead: string | null }, provider: string,
  policyRevision: string, remote?: import('./repository-feedback-read.js').RepositoryFeedbackSnapshot) {
  const workUnit = writer.workUnitId
  if (!workUnit) return
  const unit = await tx.workUnit.findFirst({ where: { id: workUnit, generation: writer.generation,
    writers: { some: { id: writer.id, prHead: writer.prHead, releasedAt: null, withdrawnAt: null } } } })
  if (!unit) return
  const headSha = writer.prHead
  const same = !!headSha && remote?.head === headSha
  const complete = same && !remote?.incomplete.some(lane => ['actions', 'checks', 'statuses'].includes(lane))
  const checks = complete && remote ? Object.values(remote.checks).map(check => ({
    repo: unit.repository, workUnit, generation: writer.generation, headSha,
    provider, policyRevision, environment: 'ci', checkId: check.kind + '/' + check.id,
    attempt: 1, state: check.state, passed: check.state === 'passed', merged: remote.state === 'merged',
  })) : []
  await tx.$executeRaw`
    UPDATE workflow_work_units SET evidence = coalesce((
      SELECT jsonb_agg(entry) FROM jsonb_array_elements(evidence) entry
      WHERE ${!remote || same} AND entry->>'environment' IS DISTINCT FROM 'ci'
    ), '[]'::jsonb) || ${JSON.stringify(checks)}::jsonb
    WHERE id = ${workUnit}::uuid AND generation = ${writer.generation}
      AND pull_request->>'headSha' = ${headSha}`
}
