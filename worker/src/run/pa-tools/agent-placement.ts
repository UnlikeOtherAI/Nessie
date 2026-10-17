import { z } from 'zod'
import {
  AGENT_BINDING_ERROR_CODES, AgentBindingError, bindAgentToChannel, checkPolicy,
  getChannelIfMember, listAgentsForUser,
} from '@nessie/team-admin'
import { channelReferenceProjectSelect } from '../channel-reference.js'
import type { BuiltinToolRuntimeContext, ToolExecutionResult } from '../tool-types.js'
import { requireOrganizationAdminMember, resolveActingMember } from './access.js'
import { describeBoundChannelIds, resolveBoundChannelReferences } from './bound-channel-references.js'
import { recordChannelDirectoryRead, recordVisibleAgentRead } from './message-search-basis.js'
import { formatAgentMarkdownLink, formatQualifiedChannelMarkdownLink, formatSection } from './tool-output.js'

const AgentListInputSchema = z.object({
  query: z
    .string()
    .trim()
    .min(1, 'query cannot be blank — omit it to list every agent you can see.')
    .optional(),
})

export const runAgentListTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AgentListInputSchema.parse(input)
  const member = await resolveActingMember(context)

  // The list the Agents page shows this person, scoped by entitlement: an owner
  // reaches every non-system agent including unbound ones, anybody else reaches
  // an agent through a channel they can see it working in.
  const agents = await listAgentsForUser(
    context.prisma,
    member.userId,
    member.organizationId,
    member.teamId,
    member.isOrganizationAdmin,
    false,
    context.actorContext.actionContext.uoaIdentity,
  )

  // Narrowing happens here rather than in the query so the entitlement read
  // stays the single shared one; it is a filter over an already-authorized list.
  const needle = args.query?.toLowerCase()
  const matches = needle
    ? agents.filter((agent) =>
      agent.name.toLowerCase().includes(needle)
      || agent.role.toLowerCase().includes(needle))
    : agents

  // Provenance for a delegated read (AGENTS.md: the obligation sits on the
  // read, not on the reply). The rule and why team rows are excluded from
  // it live on the helper.
  recordVisibleAgentRead(context, matches)

  const references = await resolveBoundChannelReferences(
    context,
    matches.flatMap((agent) => agent.channelIds),
  )
  // Links, as agent_create's are: a raw `agentId=<uuid>` is copied into the
  // reply as it stands. The id agent_update or agent_bind_channel takes is
  // each link's last segment.
  const lines = matches.map((agent) => {
    const channels = describeBoundChannelIds(agent.channelIds, references)
    return `- ${formatAgentMarkdownLink(agent)} | role=${agent.role} | ${channels}`
  })

  const empty = needle
    ? `No agent you can see matches "${args.query}".`
    : 'No agents are visible to you.'

  return {
    inputSummary: needle ? `query="${args.query}"` : 'all',
    outputPreview: formatSection(`Agents (${lines.length})`, lines) || empty,
    toolName: 'agent_list',
  }
}

const AgentBindChannelInputSchema = z.object({
  agentId: z.string().uuid(),
  channelId: z.string().uuid(),
})

export const runAgentBindChannelTool = async (
  context: BuiltinToolRuntimeContext,
  input: Record<string, unknown>,
): Promise<ToolExecutionResult> => {
  const args = AgentBindChannelInputSchema.parse(input)
  const member = await resolveActingMember(context, context.uoaEntitlementDeps)

  // Route order, reproduced: channel membership, then the system-channel
  // refusal, then owner, then policy.
  const channel = await getChannelIfMember(
    context.prisma,
    member.userId,
    member.organizationId,
    args.channelId,
    member.teamId,
  )
  if (!channel) {
    throw new Error('Channel not found, or you are not a member of it.')
  }
  if (channel.systemChannelType) {
    throw new Error('Agents cannot be bound to a system-managed conversation.')
  }

  requireOrganizationAdminMember(member, 'bind an agent to a channel')

  const decision = await checkPolicy(
    context.prisma,
    {
      ...member.actorContext,
      // A run's actor context is decorated with the tool being called, which
      // would add a scope the route's chain never carries. The question here is
      // the route's question — may this person bind this agent to this channel.
      actionContext: { ...member.actorContext.actionContext, toolId: undefined },
    },
    'agent',
    'bind',
    { agentId: args.agentId, channelId: args.channelId },
  )
  if (!decision.allowed) {
    throw new Error(`Agent binding denied by policy: ${decision.reasonCode}`)
  }

  let agent
  try {
    agent = await bindAgentToChannel(context.prisma, {
      agentId: args.agentId,
      authorizationMode: 'request',
      channelId: args.channelId,
      organizationId: member.organizationId,
      userId: member.userId,
      uoaIdentity: context.actorContext.actionContext.uoaIdentity,
    },
    context.uoaRosterDeps,
  )
  } catch (error) {
    if (
      error instanceof AgentBindingError
      && error.code === AGENT_BINDING_ERROR_CODES.PRIVATE_VISIBILITY
    ) {
      throw new Error('Private agents cannot be added to channels.')
    }
    throw error
  }
  if (!agent) {
    throw new Error(
      'Agent not found, or it is one this path never places — a Personal '
      + 'Assistant (added through its own presence control) or an external '
      + 'product agent (added by its integration).',
    )
  }

  // The room's name, for the link the model hands on. The membership read
  // above established the caller can see it; a non-public room's name is still
  // its members' alone, so it stamps like any directory read.
  const placed = await context.prisma.channel.findUnique({
    where: { id: args.channelId },
    select: { id: true, label: true, slug: true, type: true, visibility: true, ...channelReferenceProjectSelect },
  })
  if (placed) recordChannelDirectoryRead(context, [{ ...placed, id: args.channelId }])

  return {
    inputSummary: `agentId=${args.agentId} channelId=${args.channelId}`,
    outputPreview:
      `Bound ${formatAgentMarkdownLink(agent)} to `
      + `${placed ? formatQualifiedChannelMarkdownLink(placed) : 'the selected channel'}. `
      + 'It now answers in that channel.',
    toolName: 'agent_bind_channel',
  }
}
