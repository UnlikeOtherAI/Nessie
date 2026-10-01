import { getPrismaClient, TeamScopeError } from '@nessie/db'
import { isAdminRole, RunExecuteJobPayloadSchema } from '@nessie/schemas'

import { currentTeamAuthority, freshTeamAuthority, withoutTeamAuthority, withTeamAuthority } from './team-authority-context.js'
import { assertTeamAdmission, type TeamAdmission } from './team-admission.js'

declare const originalExecution: unique symbol
export type OriginalMcpExecution = Readonly<{ [originalExecution]: true }>
export type OriginalMcpExecutionParents = Readonly<{
  organizationId: string
  teamId: string
  userId: string | null
  agentId: string
  channelId: string
  projectId: string
  runId: string
  taskId: string
  threadId: string
  triggerId: string | null
}>
type RetainedExecution = {
  original: TeamAdmission
  parents: OriginalMcpExecutionParents
  executorToken: string
}
const contexts = new WeakMap<object, RetainedExecution>()

const assertSameOriginal = (original: TeamAdmission, current: TeamAdmission): void => {
  assertTeamAdmission(original)
  assertTeamAdmission(current)
  const a = original.scope, b = current.scope
  if (a.organizationId !== b.organizationId || a.teamId !== b.teamId
    || a.principalKind !== b.principalKind || a.principalId !== b.principalId
    || a.authorityKind !== b.authorityKind || a.authorityRef !== b.authorityRef
    || a.authorityFence !== b.authorityFence || a.subjectVersion !== b.subjectVersion
    || a.externalOrganizationId !== b.externalOrganizationId || a.externalTeamId !== b.externalTeamId) {
    throw new TeamScopeError('Another original authority cannot adopt the MCP execution.')
  }
}

const refreshOriginal = async (original: TeamAdmission): Promise<TeamAdmission> => {
  assertTeamAdmission(original)
  // The old signed scope may expire during a provider await. Refresh its
  // captured proof without first trying to reinstall that expired scope.
  const fresh = await withoutTeamAuthority(() => original.refresh())
  assertSameOriginal(original, fresh)
  return fresh
}

const readOriginalParentsInAdmission = async (
  authority: TeamAdmission,
): Promise<Omit<RetainedExecution, 'original'>> => {
  const scope = authority.scope
  if (scope.authorityKind !== 'job_claim' || (scope.principalKind !== 'user' && scope.principalKind !== 'agent')) {
    throw new TeamScopeError('MCP execution requires its original executable job.')
  }
  const db = getPrismaClient()
  const job = await db.queueJob.findFirst({
    where: { organizationId: scope.organizationId, teamId: scope.teamId,
      claimReceiptId: scope.authorityRef, claimFence: scope.authorityFence,
      status: 'processing', lockedUntil: { gt: new Date() }, topic: 'run.execute' },
    select: { payload: true, authorizerUserId: true },
  })
  await freshTeamAuthority()
  if (!job) throw new TeamScopeError('The original executable job has retired.')
  const parsed = RunExecuteJobPayloadSchema.strict().safeParse(job.payload)
  if (!parsed.success) throw new TeamScopeError('The original executable job shape is not supported.')
  const payload = parsed.data
  const userId = scope.principalKind === 'user' ? scope.principalId : null
  if (payload.actorContext.tenant.organizationId !== scope.organizationId
    || (payload.actorContext.tenant.teamId && payload.actorContext.tenant.teamId !== scope.teamId)
    || (userId !== null && job.authorizerUserId !== userId)
    || (scope.principalKind === 'agent' && payload.agentId !== scope.principalId)) {
    throw new TeamScopeError('Executable attribution differs from the captured original source.')
  }
  const [run, task] = await Promise.all([
    db.run.findFirst({
      where: { id: payload.runId, organizationId: scope.organizationId, teamId: scope.teamId,
        agentId: payload.agentId, threadId: payload.threadId, status: 'running', cancelRequestedAt: null },
      select: { executorToken: true, principalUserId: true, triggerId: true,
        agent: { select: { id: true, organizationId: true, teamId: true, parentAgentId: true,
          visibility: true, ownerUserId: true, deletedAt: true } },
        thread: { select: { id: true, channel: { select: {
          id: true, organizationId: true, teamId: true, deletedAt: true, archivedAt: true,
          type: true, systemChannelType: true, visibility: true,
          projectId: true, members: { where: { userId: userId ?? scope.principalId }, select: { id: true } },
          project: { select: { id: true, organizationId: true, teamId: true, deletedAt: true,
            visibility: true, members: { where: { userId: userId ?? scope.principalId }, select: { id: true } } } },
        } } } },
      },
    }),
    db.task.findFirst({
      where: { id: payload.taskId, organizationId: scope.organizationId, teamId: scope.teamId,
        runId: payload.runId, agentId: payload.agentId },
      select: { id: true, projectId: true },
    }),
  ])
  await freshTeamAuthority()
  if (!run || !task || !run.executorToken) throw new TeamScopeError('The original execution parents have retired.')
  const agent = run.agent
  const channel = run.thread.channel
  const project = channel.project
  const administrator = isAdminRole(authority.organizationRole)
  const standardChannelAccess = channel.type === 'standard' && channel.systemChannelType === null
    && (channel.visibility === 'public' || administrator)
  if (agent.deletedAt || channel.deletedAt || channel.archivedAt || project.deletedAt
    || [agent, channel, project].some((parent) => parent.organizationId !== scope.organizationId
      || parent.teamId !== scope.teamId)
    || (task.projectId !== null && task.projectId !== project.id)
    || (run.principalUserId !== null && run.principalUserId !== userId)
    || (agent.visibility === 'private' && (userId === null || agent.ownerUserId !== userId))
    || (userId !== null && ((!standardChannelAccess && channel.members.length === 0)
      || (project.visibility === 'protected' && project.members.length === 0 && !administrator)))) {
    throw new TeamScopeError('MCP execution requires current entitlement to its exact original parents.')
  }
  // A specialist may inherit its actual parent's channel binding. Every hop
  // stays inside this Team and private ancestry remains owner-only.
  let candidate: typeof agent | null = agent
  const seen = new Set<string>()
  let bound = false
  for (let depth = 0; candidate && depth < 32; depth += 1) {
    if (seen.has(candidate.id) || candidate.deletedAt
      || candidate.organizationId !== scope.organizationId || candidate.teamId !== scope.teamId
      || (candidate.visibility === 'private' && (userId === null || candidate.ownerUserId !== userId))) {
      throw new TeamScopeError('The original agent ancestry is unavailable.')
    }
    seen.add(candidate.id)
    bound = await db.agentBinding.count({ where: { agentId: candidate.id, channelId: channel.id } }) > 0
    await freshTeamAuthority()
    if (bound) break
    candidate = candidate.parentAgentId ? await db.agent.findFirst({
      where: { id: candidate.parentAgentId, organizationId: scope.organizationId, teamId: scope.teamId },
      select: { id: true, organizationId: true, teamId: true, parentAgentId: true,
        visibility: true, ownerUserId: true, deletedAt: true },
    }) : null
    await freshTeamAuthority()
  }
  if (!bound) throw new TeamScopeError('The original agent no longer reaches this channel.')
  const after = await freshTeamAuthority()
  if (after.organizationRole !== authority.organizationRole) {
    throw new TeamScopeError('The original role changed while execution parents were read.')
  }
  return { executorToken: run.executorToken, parents: Object.freeze({ organizationId: scope.organizationId,
    teamId: scope.teamId, userId, agentId: agent.id, channelId: channel.id,
    projectId: project.id, runId: payload.runId, taskId: task.id, threadId: run.thread.id,
    triggerId: run.triggerId }) }
}

/** Queries use the freshly signed original scope, rather than an older ambient scope's expiry. */
const readOriginalParents = async (): Promise<Omit<RetainedExecution, 'original'>> => {
  const original = await freshTeamAuthority()
  return withoutTeamAuthority(() => withTeamAuthority(original, () => readOriginalParentsInAdmission(original)))
}

/** Zero-input factory. Only the actual current claimed execution can mint this opaque context. */
export const readOriginalMcpExecution = async (): Promise<OriginalMcpExecution> => {
  const original = currentTeamAuthority()
  if (!original) throw new TeamScopeError()
  const retained = await readOriginalParents()
  const context = Object.freeze({}) as OriginalMcpExecution
  contexts.set(context, { original, ...retained })
  return context
}

/** Re-read the same original job and canonical parents; no successor execution or Team can be adopted. */
export const recheckOriginalMcpExecution = async (
  context: OriginalMcpExecution,
): Promise<OriginalMcpExecutionParents> => {
  const retained = contexts.get(context)
  const active = currentTeamAuthority()
  if (!retained || !active) throw new TeamScopeError()
  try {
    assertSameOriginal(retained.original, active)
    // A worker re-admits its same receipt around each operation. Refresh the
    // captured original as well: neither a new wrapper nor a successor source
    // can replace the proof that minted this context.
    const fresh = await refreshOriginal(retained.original)
    const current = await withoutTeamAuthority(() => withTeamAuthority(fresh,
      () => readOriginalParentsInAdmission(fresh)))
    if (current.executorToken !== retained.executorToken
      || Object.entries(retained.parents).some(([key, value]) =>
        current.parents[key as keyof OriginalMcpExecutionParents] !== value)) {
      throw new TeamScopeError('The original MCP execution has changed.')
    }
    return retained.parents
  } catch (error) {
    contexts.delete(context)
    throw error
  }
}
