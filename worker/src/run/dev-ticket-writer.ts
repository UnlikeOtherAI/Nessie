import { isFableModel } from './dev-ticket-model-role.js'
import { currentUnitAuthority } from './workflow-unit-authority.js'
import type { encryptWithKeyRing } from '@nessie/runtime'
import type { DevThreadLink, Prisma } from '@prisma/client'
import { allowsExternalTicketLaunch, lockWriterFence, sameWriterFence, ticketWriterFence, type WriterFence } from '@nessie/executor-manage'
import { DEV_T3_GRANT, devThreadGrantees, t3RunObservation, t3TurnBusy, type DevT3Client } from '@nessie/mcp-manage'
import { digest, type Choice, type TicketWorkspace, type WorkspaceReader } from './dev-ticket-workspace.js'

export class WriterWithdrawn extends Error {}

type Db = Prisma.TransactionClient
export type LaunchIntent = {
  threadTitle?: string
  originalEnvironmentId?: string
  transfer?: { from: string; marker: string; head: string; number: number }
  sealedStart?: ReturnType<typeof encryptWithKeyRing>
  launchLineage?: Awaited<ReturnType<typeof import('./dev-ticket-audience.js').outgoingTicketLineage>>
  family?: string; grant: string; policy: string; instanceId: string; environmentId: string; t3ProjectId: string
  repository: TicketWorkspace['repository']; choice: Choice; exhausted: string[]; checkedAt: string
  reason: string; effort: string | boolean | null; provider: string
}
export type TicketWriter = WriterFence & {
  workUnitId?: string | null
  withdrawnAt: Date | null; pendingTurn: string | null; id: string; machineId: string;
  sessionId: string | null; requestKey: string; branch: string; worktree: string | null
  intent: LaunchIntent; prNumber: number | null; prHead: string | null; prAttemptAt: Date | null
  publication: { head: string; phase: 'posting' } | null
  lastRunId: string | null; releasedAt: Date | null; configured: unknown; observed: unknown
}
export async function readWriter(db: Db, id: string) {
  const [row] = await db.$queryRaw<TicketWriter[]>`
    SELECT id, work_unit_id AS "workUnitId", task_id AS "taskId", work_id AS "workId", agent_id AS "agentId", project_id AS "projectId",
      organization_id AS "organizationId", team_id AS "teamId", assignment_revision AS "assignmentRevision",
      generation, machine_id AS "machineId", session_id AS "sessionId", request_key AS "requestKey", intent,
      withdrawn_at AS "withdrawnAt", pending_turn AS "pendingTurn", branch, worktree, last_run_id AS "lastRunId", configured, observed, released_at AS "releasedAt",
      publication, pr_number AS "prNumber", pr_head AS "prHead", pr_attempt_at AS "prAttemptAt"
    FROM dev_ticket_writers WHERE id = ${id}::uuid AND source = 't3'`
  return row
}

/** The line that ties a pull request to its ticket and session. A replacement session keeps the first one. */
export const pullRequestMarker = (writer: Pick<TicketWriter, 'taskId' | 'id' | 'intent'>) =>
  '<!-- nessie-ticket ' + writer.taskId + ' writer ' + (writer.intent.transfer?.marker ?? writer.id) + ' -->'

/** What the trigger lets a session do. Better instructions reach a running session as messages, and a new
 * sign-in of the same person changes no permission, so neither one stops it. */
const triggerAuthority = ({ config, ...trigger }: { config: Prisma.JsonValue } & Record<string, unknown>) => {
  const { authorizerOrigin, ...settings } = config as Record<string, unknown>
  const origin = { ...authorizerOrigin as Record<string, unknown> | undefined }
  delete settings.instructions
  delete origin.uoaIdentity
  return { ...trigger, settings, origin }
}

export async function launchGrant(tx: Db, scope: WriterFence, instanceId: string) {
  return (await launchGrants(tx, scope, instanceId)).current
}

/** `revision` is how sessions started before the trigger's authority was compared recorded their grant. */
async function launchGrants(tx: Db, scope: WriterFence, instanceId: string) {
  const { organizationId, agentId } = scope
  const [grant, work, allowed] = await Promise.all([
    tx.toolGrant.findFirst({ where: { agentId, roleId: null,
      tool: { mcpInstanceId: instanceId, organizationId, toolId: `mcp:${instanceId}:${DEV_T3_GRANT.name}` } },
    select: { id: true, updatedAt: true } }),
    tx.agentTicketWork.findFirst({ where: { id: scope.workId, trigger: { enabled: true, status: 'active', agentId } },
      select: { trigger: { select: { id: true, launchRevision: true, agentId: true, type: true, config: true,
        targetChannelId: true, targetThreadId: true, scopeProjectId: true, scopeBoardId: true,
        personalInferenceAuthorizationRevision: true } } } }),
    devThreadGrantees(tx, instanceId, organizationId),
  ])
  if (!grant || !work?.trigger || !allowed.includes(agentId)) throw new WriterWithdrawn('Ticket launch authority was revoked.')
  const { launchRevision, ...trigger } = work.trigger
  const tool = [grant.id, grant.updatedAt.toISOString()]
  return { current: digest([...tool, triggerAuthority(trigger)]),
    revision: digest([...tool, trigger.id, launchRevision]) }
}

export async function currentWriter(db: Db, writer: TicketWriter, link: DevThreadLink, readRoutes: WorkspaceReader,
  lock = false) {
  if (writer.releasedAt || writer.withdrawnAt) {
    throw new WriterWithdrawn('This session has ended. You can still read it with dev_thread_read. '
      + 'If the ticket needs more work, start another session with dev_thread_start.')
  }
  if (writer.id !== link.id || writer.taskId !== link.taskId
    || writer.agentId !== link.agentId
    || writer.organizationId !== link.organizationId || writer.teamId !== link.teamId
    || writer.projectId !== link.projectId
    || writer.intent.environmentId !== link.environmentId || writer.intent.t3ProjectId !== link.remoteProjectId
    || writer.sessionId !== link.threadId || (lock ? !await lockWriterFence(db, writer)
      : !sameWriterFence(writer, await ticketWriterFence(db, writer.workId)))) {
    throw new WriterWithdrawn('Stale ticket writer.')
  }
  const [live] = await db.$queryRaw<{id: string}[]>`SELECT id FROM dev_ticket_writers WHERE id = ${writer.id}::uuid
    AND released_at IS NULL AND withdrawn_at IS NULL AND last_run_id IS NOT DISTINCT FROM ${writer.lastRunId}
    AND machine_id = ${writer.machineId}::uuid AND session_id IS NOT DISTINCT FROM ${writer.sessionId}`
  if (!live || !await currentUnitAuthority(db, writer)) throw new WriterWithdrawn('Stale ticket writer.')
  return currentWorkspace(db, writer, link, readRoutes)
}

/** T3 Code settles a session when its pull request merges. Nessie then archives it and frees its place, while the
 * ticket agent still has to check the result. It can read that session under the same assignment and grant. */
export async function endedWriter(db: Db, writer: TicketWriter, link: DevThreadLink) {
  if (writer.id !== link.id || writer.sessionId !== link.threadId || writer.agentId !== link.agentId
    || !sameWriterFence(writer, await ticketWriterFence(db, writer.workId)) || !await currentUnitAuthority(db, writer)
    || !await allowsExternalTicketLaunch(db, writer.projectId, link.environmentId, writer.machineId,
      writer.intent.repository)) throw new WriterWithdrawn('Stale ticket writer.')
  const grants = await launchGrants(db, writer, writer.intent.instanceId)
  if (![grants.current, grants.revision].includes(writer.intent.grant)) {
    throw new WriterWithdrawn('Ticket workspace or grant changed.')
  }
}

/** The newest session of this ticket that ended, if `dev_thread_read` would still open it. */
export async function readableEndedSession(db: Db,
  where: { workId: string; taskId: string; teamId: string; agentId: string }) {
  const last = await db.devTicketWriter.findFirst({ where: { ...where, source: 't3', sessionId: { not: null },
    withdrawnAt: { not: null } }, orderBy: { createdAt: 'desc' }, select: { id: true } })
  const writer = last && await readWriter(db, last.id)
  const link = last && await db.devThreadLink.findUnique({ where: { id: last.id } })
  if (!writer || !link) return undefined
  return endedWriter(db, writer, link).then(() => writer.id, error => {
    if (error instanceof WriterWithdrawn) return undefined
    throw error
  })
}

/** A parked assignment retains exclusivity but still loses a withdrawn grant.
 * This narrower check never authorizes a new tool call or result. */
export async function currentWorkspace(db: Db, writer: TicketWriter, link: DevThreadLink, readRoutes: WorkspaceReader) {
  if (!await allowsExternalTicketLaunch(db, writer.projectId, link.environmentId,
    writer.machineId, writer.intent.repository)) {
    throw new WriterWithdrawn('Ticket workspace or grant changed.')
  }
  const grants = await launchGrants(db, writer, writer.intent.instanceId)
  const route = (await readRoutes(writer)).map(r => r.isolation === 'stock'
    ? { ...r, t3ProjectId: writer.intent.t3ProjectId } : r).find(r => digest(r) === writer.intent.policy)
  if (!route || route.machineId !== writer.machineId || !await db.devEnvironment.count({ where: {
    id: link.environmentId, teamId: writer.teamId, organizationId: writer.organizationId,
    machineId: writer.machineId, instanceId: writer.intent.instanceId,
  } }) || ![grants.current, grants.revision].includes(writer.intent.grant)) {
    throw new WriterWithdrawn('Ticket workspace or grant changed.')
  }
  return route
}

type Page = Awaited<ReturnType<DevT3Client['read']>>
/** Preserve the launch receipt. Only stock ticket sessions allow live model changes. */
export function writerModelAllowed(writer: TicketWriter, thread: Page['thread'], route: TicketWorkspace) {
  if (thread.movedTo || thread.readOnly || !thread.model.trim() || isFableModel(thread.model)) return false
  if (thread.providerInstanceId === writer.intent.provider && thread.model === writer.intent.choice.model) return true
  return !writer.workUnitId && route.isolation === 'stock'
}

/** A coding agent can switch branches in its own worktree. The session stays readable, so the ticket agent can
 * send it back. Only the reserved branch is ever reviewed or published. */
export const strayBranch = (row: TicketWriter, { branch }: { branch?: string | null }) =>
  branch && branch !== row.branch ? 'The session switched to the branch ' + branch + '. Nessie publishes only '
    + row.branch + '. Tell the session with dev_thread_send to bring its commits there, push it and stay on it.' : null

/** The session opens its own pull request and says so once. A short read misses that message, and until the ticket
 * is linked Nessie follows neither the checks nor the comments. */
export const unlinkedPull = (row: TicketWriter, { pullRequests }: Pick<Page['thread'], 'pullRequests'>) => {
  const open = row.prNumber ? [] : pullRequests?.filter(pull => pull.state === 'open') ?? []
  return open.length ? 'The session has an open pull request that is not linked to this ticket: '
    + open.map(pull => pull.url).join(', ') + '. Link it now with dev_thread_publish and the head the session pushed.' : null
}

export function threadEvidence(row: TicketWriter, page: Page) {
  const { thread } = page
  if (thread.threadId !== row.sessionId || thread.projectId !== row.intent.t3ProjectId
    || row.worktree && row.worktree !== thread.worktreePath) throw new Error('T3 workspace changed.')
  // The configured pair in the thread header is not evidence of a started run.
  const run = page.recentRuns?.find(run => run.runId === row.lastRunId && run.startedAt)
  return { worktree: row.worktree ?? (thread.branch === row.branch && thread.worktreePath || null),
    observed: run ? { runId: run.runId, provider: run.providerInstanceId, ...t3RunObservation(run) } : null }
}

export async function recordThreadEvidence(tx: Db, writer: TicketWriter, page: Page) {
  const { observed, worktree } = threadEvidence(writer, page)
  const updated = await tx.$executeRaw`UPDATE dev_ticket_writers SET worktree = coalesce(worktree, ${worktree}),
    parent_thread_id = coalesce(parent_thread_id, ${page.thread.parentThreadId ?? null}),
    observed = coalesce(${observed ? JSON.stringify(writer.workUnitId ? {
      ...observed, status: t3TurnBusy(page.thread) || page.thread.latestRunId !== writer.lastRunId
        ? 'running' : page.recentRuns?.find(run => run.runId === writer.lastRunId)?.status,
    } : observed) : null}::jsonb, observed)
    WHERE id = ${writer.id}::uuid AND released_at IS NULL AND withdrawn_at IS NULL AND session_id = ${writer.sessionId}
      AND last_run_id IS NOT DISTINCT FROM ${writer.lastRunId}
      AND EXISTS (SELECT 1 FROM tasks t JOIN agent_ticket_work w ON w.task_id = t.id
        WHERE t.id = ${writer.taskId}::uuid AND t.assignment_revision = ${writer.assignmentRevision}
          AND t.start_generation = ${writer.generation} AND w.id = ${writer.workId}::uuid
          AND w.agent_id = ${writer.agentId}::uuid AND w.status = 'active' AND w.ended_at IS NULL)
      AND (worktree IS NULL OR worktree = ${worktree})`
  if (!updated) throw new Error('Stale T3 observation.')
}
