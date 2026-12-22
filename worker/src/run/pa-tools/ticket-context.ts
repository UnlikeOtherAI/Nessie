import { readPublicationTeamAudience, publicationAudienceCanReadAgent, publicationTeamCanReadAgent,
  type PublicationReader } from './publication-audience.js'
import { privateTicketAuthorityFor } from './private-ticket-authority.js'
import { isAdminRole } from '@nessie/schemas'

import { Prisma } from '@prisma/client'
import { channelInTeamSql } from '@nessie/db'
import type { ProjectTaskRecord } from '@nessie/team-admin'
import { assertConsumedTicketPublication, assertTicketPublicationInvocationBasis,
  getProjectTask, isProjectAccessibleToUser } from '@nessie/team-admin'
import { canUserReadRunDerivedRecord, runCarriesDisclosureBasis } from '@nessie/runtime'
import { z } from 'zod'

import type { BasisScope } from '../execute/disclosure-basis.js'
import { assertWriteReleasable } from '../execute/requester-authority.js'
import { isTicketWorkRun, TICKET_WORK_HOST_OUTPUT_REFUSAL } from '../execute/ticket-work-setup.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import type { TicketMember } from './ticket-member.js'
import { resolveRunTeamId } from './access.js'

/**
 * What every ticket tool needs before and after it touches a ticket: the
 * shared argument vocabulary, the project gate, the disclosure basis, and the
 * one line a ticket is rendered as.
 *
 * These are shared because they are decisions, not conveniences — a second
 * spelling of the project gate or of the disclosure stamp is how one tool ends
 * up answering a question another tool would refuse.
 */

export const TicketStatusSchema = z.enum([
  'inbox',
  'assigned',
  'in_progress',
  'review',
  'done',
  'failed',
  'cancelled',
  'awaiting_approval',
])

export const PrioritySchema = z.enum(['low', 'medium', 'high', 'urgent'])
export const IdSchema = z.string().uuid()

/**
 * The project a ticket tool acts on when the model names none.
 *
 * A shared agent is lent these tools only in its own project channel, and
 * `projectFor` refuses every other project, so the one id it could pass is
 * already on the run — and `project_list`, the tool that would find it, is the
 * Personal Assistant's. Not `channel_list` either: it names a channel's
 * project, never its id, so the agent was left guessing a UUID.
 * The Personal Assistant works across projects, so it still names one.
 */
export const ticketProjectIdFor = (
  context: BuiltinToolRuntimeContext,
  projectId: string | undefined,
): string => {
  if (projectId) return projectId
  if (isTicketWorkRun(context.actorContext) && context.actorContext.tenant.projectId) {
    return context.actorContext.tenant.projectId
  }
  if (context.agentKind === 'shared' && context.channel.projectId) return context.channel.projectId
  throw new Error(
    context.agentKind === 'shared'
      ? 'This conversation is not in a project channel, so there is no board to work on here.'
      : 'Name the projectId. Resolve it with project_list first.',
  )
}

export const projectFor = async (
  context: BuiltinToolRuntimeContext,
  member: TicketMember,
  projectId: string,
): Promise<void> => {
  const privateWork = await privateTicketAuthorityFor(context)
  if (privateWork) {
    if (privateWork.projectId !== projectId) throw new Error('This work is limited to its assigned ticket project.')
    return
  }
  if (context.agentKind === 'shared' && context.channel.projectId !== projectId) {
    throw new Error(
      'This agent may work only on the project that owns this channel. '
      + 'Omit projectId to use it.',
    )
  }
  if (member.userId === null) {
    // An agent with no person behind it reaches a project only through its
    // own live binding to one of that project's channels: this one.
    const binding = await context.prisma.agentBinding.count({
      where: {
        agentId: context.agentId,
        channel: { id: context.channel.id, projectId, deletedAt: null, archivedAt: null, project: { deletedAt: null } },
      },
    })
    if (binding > 0) return
    const agent = await context.prisma.agent.findUnique({ where: { id: context.agentId }, select: { name: true } })
    throw new Error(`${agent?.name ?? 'This agent'} is no longer in a channel of this project.`)
  }
  if (context.agentKind === 'shared') {
    const binding = await context.prisma.agentBinding.count({
      where: { agentId: context.agentId, channelId: context.channel.id,
        channel: { projectId, deletedAt: null, archivedAt: null } },
    })
    if (binding === 0) {
      throw new Error('This agent is no longer bound to this project channel.')
    }
  }
  if (!(await isProjectAccessibleToUser(context.prisma, member, projectId))) {
    // A shared agent holds no project_list, and its project is fixed by the
    // channel: what failed is the requester's own access, so say that.
    throw new Error(
      context.agentKind === 'shared'
        ? 'The person you are working for cannot open this project, so its board is closed to this conversation.'
        : 'Project not found. Resolve it with project_list first.',
    )
  }
}

/**
 * Whether this member may read a ticket some run derived. A person reads it
 * when they can read that run; an agent with no person behind it only when
 * the run carries no disclosure basis at all, because nobody's reach vouches
 * for what a restricted run drew on.
 */
export const canTicketMemberReadRunDerived = async (
  context: BuiltinToolRuntimeContext,
  member: TicketMember,
  runId: string | null,
): Promise<boolean> => member.userId === null
  ? !(await runCarriesDisclosureBasis(context.prisma, runId))
  : canUserReadRunDerivedRecord(context.prisma, {
      organizationId: member.organizationId,
      runId,
      uoaIdentity: context.actorContext.actionContext.uoaIdentity,
      userId: member.userId,
    })

/**
 * The SQL half of `canTicketMemberReadRunDerived` for the keyset query behind
 * `ticketEpicLines`: a person reaches a run in a public room or one they belong
 * to (including a private or system room), while a memberless ticket-work run
 * reaches any basis-free run. Basis-bearing rows of a person's rooms still pass
 * the canonical check in `canTicketMemberReadRunDerived` at materialisation.
 */
export const ticketRunAdmissionSql = (
  member: TicketMember,
): ((task: Prisma.Sql) => Prisma.Sql) => (task) => member.userId === null
  ? Prisma.sql`EXISTS (
      SELECT 1 FROM runs r WHERE r.id = ${task}.run_id
        AND NOT EXISTS (SELECT 1 FROM run_basis_scopes rbs WHERE rbs.run_id = r.id)
        AND (r.trigger_message_id IS NULL OR (
          NOT EXISTS (SELECT 1 FROM message_basis_scopes mbs WHERE mbs.message_id = r.trigger_message_id)
          AND NOT EXISTS (SELECT 1 FROM message_disclosure_sources mds WHERE mds.message_id = r.trigger_message_id)
        )))`
  : Prisma.sql`EXISTS (
      SELECT 1 FROM runs r
      JOIN threads th ON th.id = r.thread_id
      JOIN channels ch ON ch.id = th.channel_id
      WHERE r.id = ${task}.run_id
        AND ch.organization_id = ${member.organizationId}::uuid
        AND ch.deleted_at IS NULL
        AND ${channelInTeamSql(Prisma.sql`ch`, member.teamId, member.userId)}
        AND (ch.visibility = 'public'
          OR EXISTS (SELECT 1 FROM channel_members cm WHERE cm.channel_id = ch.id AND cm.user_id = ${member.userId}::uuid)
          OR ch.system_channel_type = 'agent_email')
    )`

export const projectTicketFor = async (
  context: BuiltinToolRuntimeContext,
  member: TicketMember,
  ticketId: string,
): Promise<ProjectTaskRecord> => {
  const privateWork = await privateTicketAuthorityFor(context)
  if (privateWork && privateWork.taskId !== ticketId) throw new Error('This work is limited to its assigned ticket.')
  const ticket = await getProjectTask(context.prisma, ticketId, member.organizationId)
  if (!ticket?.projectId
    || (!privateWork && context.agentKind === 'shared' && ticket.projectId !== context.channel.projectId)
    || !(await canTicketMemberReadRunDerived(context, member, ticket.runId ?? null))) {
    throw new Error('Ticket not found. Resolve it with ticket_list first.')
  }
  await projectFor(context, member, ticket.projectId)
  return ticket
}

export const recordProjectRead = (
  context: Pick<BuiltinToolRuntimeContext, 'consumedSources'>,
  member: TicketMember,
  projectId: string,
): void => {
  // Owners reach every project by their organization role, so applying a
  // membership-only project basis would withhold this PA reply from its owner.
  if (!member.isOrganizationAdmin) {
    context.consumedSources?.add({ scopeId: projectId, scopeType: 'project' })
  }
}

/**
 * The host-output launch channels among `scopes` that every reader of this
 * project can already read: a live, ordinary, public channel of this very
 * project.
 *
 * Only a host-output stamp is a candidate (`addHostOutputScope`): launching
 * local apps in a public project channel is consent to show the program's
 * output to that room, whose audience contains the board's. Every other
 * channel scope is left to `resolveWriteRelease`, which takes an ordinary
 * public room of the team as every member's to read.
 *
 * Structural, like the rest of the disclosure machinery: a public standard
 * channel is readable by every active organisation member
 * (`buildAccessibleChannelWhere`), and every project reader is one. A
 * protected channel is read by its members alone, a private one is a DM or a
 * system room, and a channel of another project says nothing about this one
 * — none is implied here. Nor is a channel that carries private-conversation
 * lineage: releasing it needs the person asking, whatever the channel has
 * become since.
 */
const projectWideLaunchChannelIds = async (
  context: BuiltinToolRuntimeContext,
  input: { organizationId: string; projectId: string },
  scopes: readonly { scopeId: string; scopeType: string }[],
): Promise<Set<string>> => {
  const lineage = new Set(
    (context.consumedSources?.privateConversationSources() ?? []).map(({ sourceChannelId }) => sourceChannelId),
  )
  const candidates = [...new Set(scopes.flatMap((scope) => (
    scope.scopeType === 'channel' && !lineage.has(scope.scopeId) ? [scope.scopeId] : []
  )))]
  if (candidates.length === 0) return new Set()
  const channels = await context.prisma.channel.findMany({
    where: {
      deletedAt: null,
      id: { in: candidates },
      organizationId: input.organizationId,
      projectId: input.projectId,
      systemChannelType: null,
      type: 'standard',
      visibility: 'public',
    },
    select: { id: true },
  })
  return new Set(channels.map(({ id }) => id))
}

/** How a refused project write names what it writes and who reads it (`assertWriteReleasable`). */
const PROJECT_WRITE = {
  surface: 'what is written in this project',
  outcome: 'nothing was written',
  readers: 'Everyone who can open the project',
  instead: 'A person who may read that source can add it to the project themselves.',
}

/**
 * A project write — a ticket, a comment, a checklist, a label, a board, a
 * folder name — carries no disclosure basis of its own: everyone who can open
 * the project reads it. This one chokepoint decides it for every such tool.
 *
 * What the project's readers already read needs nobody: the team's own
 * material and what every member of it may read (`resolveWriteRelease`), this
 * project, an agent every reader of the project (and of the ticket) can see,
 * and the channel local apps were launched in, as a host-output stamp, when it
 * is a public channel of this project (`executor-host-output.ts`). Anything
 * else, private conversation included, goes in only when the person whose own
 * live turn this is can open the project and read all of it right now
 * (requester authority, docs/standards/disclosure-boundaries/requester-authority.md);
 * a run with nobody asking leaves it out. That holds for the Personal
 * Assistant too: a board is not its owner's own conversation. Every release
 * and refusal is audited.
 */
export const assertProjectWriteDestination = async (
  context: BuiltinToolRuntimeContext,
  input: {
    agentId?: string
    /**
     * What is written: a comment on one ticket. A `ticket.work` run that has
     * read its machine's output writes only a comment on its own ticket.
     */
    destination?: { kind: 'ticket_comment'; taskId: string }
    organizationId: string
    projectId: string
    taskUserIds?: Array<string | null>
  },
): Promise<void> => {
  if (isTicketWorkRun(context.actorContext) && (context.consumedSources?.hostOutputScopes().length ?? 0) > 0) {
    const workId = context.actorContext.actionContext.ticketWorkId
    const work = workId
      ? await context.prisma.agentTicketWork.findUnique({ where: { id: workId }, select: { taskId: true } })
      : null
    if (!work || input.destination?.kind !== 'ticket_comment' || input.destination.taskId !== work.taskId) {
      throw new Error(TICKET_WORK_HOST_OUTPUT_REFUSAL)
    }
  }
  const receipt = context.ticketPublicationReceipt
  if (receipt) {
    const draft = await assertConsumedTicketPublication(context.prisma, receipt)
    if (context.agentId !== draft.agentId || context.run.id !== receipt.runId
      || input.destination?.kind !== 'ticket_comment' || input.destination.taskId !== draft.ticketId
      || input.organizationId !== draft.organizationId || input.projectId !== draft.projectId || input.agentId) {
      throw new Error('This approval is limited to its exact ticket comment.')
    }
    assertTicketPublicationInvocationBasis(draft,
      [...(context.consumedSources?.list() ?? []), ...(context.consumedSources?.organizationWideReads() ?? [])],
      context.consumedSources?.privateConversationSources() ?? [])
    return
  }
  const teamId = resolveRunTeamId(context)
  if (!teamId) throw new Error('The publication team is unavailable.')
  let readers: Promise<PublicationReader[]> | undefined
  const audienceCanSeeAgent = async (agentId: string) => {
    const scope = { organizationId: input.organizationId, teamId, agentId }
    if (await publicationTeamCanReadAgent(context, scope)) return true
    readers ??= (async () => {
      const members = await context.prisma.projectMember.findMany({
        where: { projectId: input.projectId }, select: { userId: true },
      })
      const projectMemberIds = new Set(members.map(({ userId }) => userId))
      const taskUserIds = new Set(input.taskUserIds?.filter((id): id is string => id !== null) ?? [])
      const teamMembers = await readPublicationTeamAudience(context, input.organizationId, teamId)
      return teamMembers.filter(({ role, userId }) => (
        isAdminRole(role) || projectMemberIds.has(userId) || taskUserIds.has(userId)
      ))
    })()
    return publicationAudienceCanReadAgent(context, { ...scope, readers: await readers })
  }
  // Older fixtures carry no sink; every real run does, and absent reads as nothing consumed.
  const sources = context.consumedSources
  const launchChannels = await projectWideLaunchChannelIds(context, input, sources?.hostOutputScopes() ?? [])
  const beyondProject: BasisScope[] = []
  for (const scope of sources?.list() ?? []) {
    const implied = (scope.scopeType === 'channel' && launchChannels.has(scope.scopeId))
      || (scope.scopeType === 'agent' && await audienceCanSeeAgent(scope.scopeId))
    if (!implied) beyondProject.push(scope)
  }
  await assertWriteReleasable({
    prisma: context.prisma, actorContext: context.actorContext,
    sources: { list: () => beyondProject, privateConversationSources: () => sources?.privateConversationSources() ?? [],
      requester: () => sources?.requester() ?? null },
    humanAuthorityAdmission: context.humanAuthorityAdmission, uoaAssuranceResolver: context.uoaAssuranceResolver,
    destination: { organizationId: input.organizationId, teamId, projectId: input.projectId },
    releasesPrivateConversations: true,
    agentId: context.agentId, runId: context.run.id,
    toolName: context.actorContext.actionContext.toolId ?? 'project_write',
    ...PROJECT_WRITE,
  })
  if (input.agentId && !(await audienceCanSeeAgent(input.agentId))) {
    throw new Error('This content is private to an agent some project collaborators cannot access.')
  }
}

/** Every person who gains independent read access from a ticket's assignment or ownership. */
export const ticketAudienceUserIds = (ticket: {
  assigneeUserId?: string | null
  ownerUserId?: string | null
}): (string | null)[] => [ticket.assigneeUserId ?? null, ticket.ownerUserId ?? null]

/**
 * One ticket as every list an agent reads draws it. The type leads the title
 * (`[Bug] Login fails`), so a list says what each ticket is without a read
 * per ticket; an untyped ticket has no prefix.
 */
export const ticketLine = (ticket: ProjectTaskRecord): string =>
  [
    `- ${ticket.type ? `[${ticket.type.name}] ` : ''}${ticket.title ?? 'Untitled'} | ticketId=${ticket.id}${
      ticket.key ? ` key=${ticket.key}` : ''}`,
    `  status=${ticket.status} priority=${ticket.priority}${ticket.evalProgress
      ? ` evals=${ticket.evalProgress.checked}/${ticket.evalProgress.total}` : ''}`,
    `  assignee=${ticket.assigneeName ?? 'unassigned'} due=${ticket.dueDate ?? 'none'}`,
  ].join('\n')

export const result = (
  toolName: string,
  inputSummary: string,
  outputPreview: string,
): ToolExecutionResult => ({ toolName, inputSummary, outputPreview })
