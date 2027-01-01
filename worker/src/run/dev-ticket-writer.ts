import { currentUnitAuthority } from './workflow-unit-authority.js'
import type { encryptWithKeyRing } from '@nessie/runtime'
import type { DevThreadLink, Prisma } from '@prisma/client'
import { allowsExternalTicketLaunch, lockWriterFence, sameWriterFence, ticketWriterFence, type WriterFence } from '@nessie/executor-manage'
import { precedingWriter, ticketLaunchGrants, t3RunObservation, t3TurnBusy, type DevT3Client } from '@nessie/mcp-manage'
import { digest, type Choice, type TicketWorkspace, type WorkspaceReader } from './dev-ticket-workspace.js'

export class WriterWithdrawn extends Error {}

/** The workspace and current grant still exist, but the launch fingerprint changed. */
export class WriterGrantChanged extends WriterWithdrawn {
  constructor(readonly triggerId: string, readonly launchRevision: string, readonly grantUpdatedAt: Date) {
    super('Ticket workspace or grant changed.')
  }
}

type Db = Prisma.TransactionClient
export type LaunchIntent = {
  transferSettlements?: Record<string, {
    key: string; id: string; step: 'unarchive' | 'settle' | 'archive' | 'confirmed'
    restoreArchive: boolean; sha: string; confirmedAt?: string
  }>
  archiveRetirement?: {
    key: string; id: string; step: 'unarchive' | 'settle' | 'archive'; ownerCheckAt?: string
  }
  importBinding?: string
  unsettledImportAt?: string
  importScanUnavailable?: {
    at: string
    acknowledgedAt?: string
    peers: Array<{
      environmentId: string
      machineId: string
      status: string
      epoch: string
      paused: boolean
    }>
  }
  importSuccessor?: string
  recoveredMergeRun?: string
  approvedMoveSettlement?: string
  resumedRun?: string
  importWatch?: Record<string, string>
  unconfirmedMoveRun?: string
  settledMoveAt?: string
  importToken?: string
  importCleanup?: { token: string; sha: string; pulls: string }
  importAttempt?: { token: string; threadId: string; environmentId: string }
  importSettlement?: { token: string; sha: string; settledAt?: string }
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
  lastRunId: string | null; releasedAt: Date | null; configured: unknown; observed: unknown; shutdown?: unknown
}
export function isWriterShutdownArchived(shutdown: unknown): boolean {
  return typeof shutdown === 'object' && shutdown !== null && !Array.isArray(shutdown)
    && (shutdown as Record<string, unknown>).archived === true
    && (shutdown as Record<string, unknown>).missing !== true
}
export function isShutdownArchivedBeforeObservation(
  writer: Pick<TicketWriter, 'releasedAt' | 'shutdown'>,
  link: Pick<DevThreadLink, 'lastCheckedAt'>,
): boolean {
  return Boolean(writer.releasedAt && isWriterShutdownArchived(writer.shutdown)
    && (!link.lastCheckedAt || link.lastCheckedAt < writer.releasedAt))
}
export async function readWriter(db: Db, id: string) {
  const [row] = await db.$queryRaw<TicketWriter[]>`
    SELECT id, work_unit_id AS "workUnitId", task_id AS "taskId", work_id AS "workId", agent_id AS "agentId", project_id AS "projectId",
      organization_id AS "organizationId", team_id AS "teamId", assignment_revision AS "assignmentRevision",
      generation, machine_id AS "machineId", session_id AS "sessionId", request_key AS "requestKey", intent,
      withdrawn_at AS "withdrawnAt", pending_turn AS "pendingTurn", branch, worktree, last_run_id AS "lastRunId", configured, observed, released_at AS "releasedAt",
      publication, pr_number AS "prNumber", pr_head AS "prHead", pr_attempt_at AS "prAttemptAt", shutdown
    FROM dev_ticket_writers WHERE id = ${id}::uuid AND source = 't3'`
  return row
}

export const ticketCompletionRule = 'Do not mark the ticket Done. The ticket agent checks settlement receipts.'

const mergeHandoff = ' If the CTO requires their own merge confirmation, leave the PR open. '
  + 'End your turn with the PR, head SHA and evidence. Do not open a T3 question for that confirmation. '
  + 'Keep all human approval gates.'

// Preserve previously valid briefs, including launches recovered after a restart.
// The CTO receives the instruction independently in the ticket kickoff.
export function withMergeHandoff(message: string, limit: number) {
  return message.length + mergeHandoff.length <= limit ? message + mergeHandoff : message
}

/** The line that ties a pull request to its ticket and session. A replacement session keeps the first one. */
export const pullRequestMarker = (writer: Pick<TicketWriter, 'taskId' | 'id' | 'intent'>) =>
  '<!-- nessie-ticket ' + writer.taskId + ' writer ' + (writer.intent.transfer?.marker ?? writer.id) + ' -->'

export async function launchGrant(tx: Db, scope: WriterFence, instanceId: string) {
  return (await launchGrants(tx, scope, instanceId)).current
}

async function launchGrants(tx: Db, scope: WriterFence, instanceId: string) {
  const grants = await ticketLaunchGrants(tx, scope, instanceId)
  if (!grants) throw new WriterWithdrawn('Ticket launch authority was revoked.')
  return grants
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
export async function endedWriter(db: Db, writer: TicketWriter, link: DevThreadLink,
  options?: { allowGrantRotation?: boolean }) {
  if (writer.id !== link.id || writer.sessionId !== link.threadId || writer.agentId !== link.agentId
    || !sameWriterFence(writer, await ticketWriterFence(db, writer.workId)) || !await currentUnitAuthority(db, writer)
    || !await allowsExternalTicketLaunch(db, writer.projectId, link.environmentId, writer.machineId,
      writer.intent.repository)) throw new WriterWithdrawn('Stale ticket writer.')
  const grants = await launchGrants(db, writer, writer.intent.instanceId)
  const matches = [grants.current, grants.revision].includes(writer.intent.grant)
  const rotated = !matches && Boolean(options?.allowGrantRotation && writer.withdrawnAt && writer.releasedAt)
  if (!matches && !rotated) {
    throw new WriterWithdrawn(writer.withdrawnAt && writer.releasedAt
      ? 'Ticket workspace or grant changed. This ended session belongs to an earlier grant and cannot be read; '
        + 'start a replacement session with dev_thread_start under the current grant.'
      : 'Ticket workspace or grant changed.')
  }
  return { rotated }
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
export async function currentWorkspace(db: Db, writer: TicketWriter, link: DevThreadLink, readRoutes: WorkspaceReader,
  options?: { allowGrantRotation?: boolean }) {
  if (!await allowsExternalTicketLaunch(db, writer.projectId, link.environmentId,
    writer.machineId, writer.intent.repository)) {
    throw new WriterWithdrawn('Ticket workspace or grant changed.')
  }
  const grants = await launchGrants(db, writer, writer.intent.instanceId)
  const route = (await readRoutes(writer)).map(r => r.isolation === 'stock'
    ? { ...r, t3ProjectId: writer.intent.t3ProjectId } : r).find(r => digest(r) === writer.intent.policy)
  const rotated = Boolean(options?.allowGrantRotation && writer.withdrawnAt && writer.releasedAt)
  if (!route || route.machineId !== writer.machineId || !await db.devEnvironment.count({ where: {
    id: link.environmentId, teamId: writer.teamId, organizationId: writer.organizationId,
    machineId: writer.machineId, instanceId: writer.intent.instanceId,
  } })) throw new WriterWithdrawn('Ticket workspace or grant changed.')
  if (!rotated && ![grants.current, grants.revision].includes(writer.intent.grant)) {
    throw new WriterGrantChanged(grants.triggerId, grants.launchRevision, grants.grantUpdatedAt)
  }
  return route
}

type Page = Awaited<ReturnType<DevT3Client['read']>>

// Only ticket reads and completion notices use this observation. Never treat a
// cancelled queue as permission to send to a superseded turn; ordinary idle
// writers behind unstarted cancellations use `idleBehindCancelledQueue`.
export const finishedBehindQueue = (writer: TicketWriter, page: { endedBeforeCancellation: string | null }) =>
  !!writer.lastRunId && page.endedBeforeCancellation === writer.lastRunId

/** Non-null when an ordinary writer is cleanly idle and every run after `writer.lastRunId`
 * was cancelled without ever starting, so `writer.lastRunId` was never superseded. */
export function idleBehindCancelledQueue(writer: TicketWriter, page: Page) {
  const t = page.thread
  if (!writer.lastRunId || writer.pendingTurn || writer.workUnitId
    || t.activeRunId !== null || t.archived || t.settled || t.movedTo || t.readOnly || t3TurnBusy(t)) return null
  if (!page.recentRuns?.every(r =>
    ['completed', 'cancelled', 'failed', 'interrupted', 'rolled_back'].includes(r.status))) return null
  const prior = precedingWriter(t.latestRunId, page.recentRuns)
  return prior?.runId === writer.lastRunId ? prior : null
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
  if (row.releasedAt || row.withdrawnAt) {
    if (!row.releasedAt || !row.withdrawnAt || row.pendingTurn || row.prHead || row.prAttemptAt
      || row.publication || !open.length) return null
    return 'This ended session has an open pull request that is not linked to this ticket: '
      + open.map(pull => pull.url).join(', ')
      + '. Call dev_thread_start to launch a replacement session; Nessie automatically verifies and links a '
      + 'marker-bearing open PR on the ticket’s branch and preserves it across Computers.'
  }
  if (!row.prNumber && !open.length && pullRequests?.length === 1 && row.intent.unconfirmedMoveRun) {
    return 'Check the PR linked to this recovered session. If it already merged, use dev_thread_publish with '
      + 'merged:true, pullRequestUrl and the verified final head. Never repeat the unconfirmed send.'
  }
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

export async function recordThreadEvidence(tx: Db, writer: TicketWriter,
  page: Page & { endedBeforeCancellation?: string | null }) {
  const { observed, worktree } = threadEvidence(writer, page)
  const behind = !!writer.workUnitId && page.thread.latestRunId !== writer.lastRunId
  const status = page.recentRuns?.find(run => run.runId === writer.lastRunId)?.status
  // A cancelled follow-up cannot promote a workflow dependency or put a
  // finished unit back to work. A proven failure can still stop the workflow.
  const failure = behind && !page.hasMore && !!writer.lastRunId && page.endedBeforeCancellation === writer.lastRunId
    && ['failed', 'interrupted', 'cancelled', 'rolled_back'].includes(status ?? '')
  const evidence = !writer.workUnitId || !observed ? observed : behind && !failure ? null
    : { ...observed, status: t3TurnBusy(page.thread) ? 'running' : status }
  const updated = await tx.$executeRaw`UPDATE dev_ticket_writers SET worktree = coalesce(worktree, ${worktree}),
    parent_thread_id = coalesce(parent_thread_id, ${page.thread.parentThreadId ?? null}),
    observed = CASE WHEN ${failure} AND observed->>'runId' = last_run_id AND observed->>'status' = 'completed'
      THEN observed ELSE coalesce(${evidence ? JSON.stringify(evidence) : null}::jsonb, observed) END
    WHERE id = ${writer.id}::uuid AND released_at IS NULL AND withdrawn_at IS NULL AND session_id = ${writer.sessionId}
      AND last_run_id IS NOT DISTINCT FROM ${writer.lastRunId}
      AND EXISTS (SELECT 1 FROM tasks t JOIN agent_ticket_work w ON w.task_id = t.id
        WHERE t.id = ${writer.taskId}::uuid AND t.assignment_revision = ${writer.assignmentRevision}
          AND t.start_generation = ${writer.generation} AND w.id = ${writer.workId}::uuid
          AND w.agent_id = ${writer.agentId}::uuid AND w.status = 'active' AND w.ended_at IS NULL)
      AND (worktree IS NULL OR worktree = ${worktree})`
  if (!updated) throw new Error('Stale T3 observation.')
}
