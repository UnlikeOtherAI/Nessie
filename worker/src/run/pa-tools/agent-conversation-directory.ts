import type { AgentConversationRecord } from '@nessie/schemas'
import { canReadCommunicationAgent, listAgentsForUser } from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
import { recordMessageChannelRead } from './message-search-basis.js'
import { requireConsumedSources } from './tool-message-basis.js'
import { buildVisibleChannelWhere, type ActingMember } from './access.js'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** One room description for every line these tools print, so they never disagree. */
export const describeRoom = (channel: {
  label: string
  projectName: string | null
  type: 'dm' | 'standard'
}): string =>
  channel.type === 'dm'
    ? `direct message with ${channel.label}`
    : `#${channel.label}${channel.projectName ? ` (${channel.projectName})` : ''}`

/**
 * What a conversation is doing, in one word, from the record's own fields.
 *
 * Structural: an active run's status, else how the last one ended. Never
 * composed from message content, and never a status the record did not state.
 */
export const describeStatus = (record: AgentConversationRecord): string => {
  if (record.activeRun) {
    switch (record.activeRun.status) {
      case 'running':
        return 'running'
      case 'pending':
        return 'queued'
      default:
        return 'waiting'
    }
  }
  switch (record.lastRunOutcome) {
    case 'completed':
      return 'done'
    case 'failed':
      return 'failed'
    default:
      return 'idle'
  }
}

type AddressableAgent = { id: string; name: string; visibility?: string }

/**
 * The agents this person may address by name.
 *
 * Two sources, and the second is not optional. `listAgentsForUser` is the exact
 * entitlement `agent_list` and `GET /api/agents` apply — but it excludes
 * system-managed agents, which would make the Personal Assistant and every
 * global agent unaddressable in the one place a person most obviously means
 * them. So the agents the caller already has a home DM with are added, resolved
 * the way `startAgentConversation` resolves "the caller's own DM with this
 * agent": a DM they belong to whose only bound agent is that one. Keying on the
 * bindings rather than on a `dmKey` spelling keeps this one rule instead of
 * five.
 */
const listAddressableAgents = async (
  context: BuiltinToolRuntimeContext,
  member: ActingMember,
): Promise<AddressableAgent[]> => {
  const entitled = await listAgentsForUser(
    context.prisma,
    member.userId,
    member.organizationId,
    member.teamId,
    member.isOrganizationAdmin,
    false,
    context.actorContext.actionContext.uoaIdentity,
  )
  const byId = new Map<string, AddressableAgent>(
    entitled.map((agent) => [agent.id, { id: agent.id, name: agent.name, visibility: agent.visibility }]),
  )

  const homeDms = await context.prisma.channel.findMany({
    where: {
      ...buildVisibleChannelWhere(member.organizationId, member.userId, member.teamId),
      type: 'dm',
      members: { some: { userId: member.userId } },
      agentBindings: { some: {} },
    },
    select: {
      agentBindings: {
        select: {
          agentId: true,
          principalUserId: true,
          agent: { select: { id: true, name: true, systemManaged: true } },
        },
      },
    },
  })
  for (const channel of homeDms) {
    const distinct = new Set(channel.agentBindings.map((binding) => binding.agentId))
    if (distinct.size !== 1) continue
    // A presence binding placed for somebody else is not this person's DM.
    const binding = channel.agentBindings.find(
      (candidate) =>
        candidate.principalUserId === null
        || candidate.principalUserId === member.userId,
    )
    if (!binding || !binding.agent.systemManaged) continue
    if (!byId.has(binding.agentId)) {
      byId.set(binding.agentId, { id: binding.agent.id, name: binding.agent.name })
    }
  }

  const checked = await Promise.all([...byId.values()].map(async (agent) =>
    await canReadCommunicationAgent(context.prisma, member.actorContext, agent.id) ? agent : null))
  return checked.filter((agent): agent is AddressableAgent => agent !== null)
}

/**
 * An agent an invisible caller named is "not found", never "forbidden": an id
 * or a name must never confirm that an agent exists.
 */
export const agentNotFound = (needle: string): Error =>
  new Error(
    `I can't find an agent called "${needle}" that you can reach. `
    + 'Call agent_list, then pass the last path segment of its /admin/agents/<agentId> link.',
  )

export const resolveAddressableAgent = async (
  context: BuiltinToolRuntimeContext,
  member: ActingMember,
  needle: string,
): Promise<AddressableAgent> => {
  const agents = await listAddressableAgents(context, member)
  if (UUID_PATTERN.test(needle)) {
    const byId = agents.find((agent) => agent.id === needle)
    if (!byId) throw agentNotFound(needle)
    if (byId.visibility === 'private') context.consumedSources?.add({ scopeType: 'agent', scopeId: byId.id })
    return byId
  }

  const lowered = needle.toLowerCase()
  const exact = agents.filter((agent) => agent.name.toLowerCase() === lowered)
  if (exact.length === 1 && exact[0]) {
    if (exact[0].visibility === 'private') context.consumedSources?.add({ scopeType: 'agent', scopeId: exact[0].id })
    return exact[0]
  }
  const partial = agents.filter((agent) => agent.name.toLowerCase().includes(lowered))
  if (partial.length === 1 && partial[0]) {
    if (partial[0].visibility === 'private') context.consumedSources?.add({ scopeType: 'agent', scopeId: partial[0].id })
    return partial[0]
  }
  if (partial.length > 1) {
    for (const agent of partial) if (agent.visibility === 'private') {
      context.consumedSources?.add({ scopeType: 'agent', scopeId: agent.id })
    }
    throw new Error(
      `Several agents match "${needle}": ${partial.map((agent) => agent.name).join(', ')}. `
      + 'Pass the agentId of the one you mean.',
    )
  }
  throw agentNotFound(needle)
}

export const resolveNamedRoom = async (
  context: BuiltinToolRuntimeContext,
  member: ActingMember,
  needle: string,
): Promise<{ id: string; label: string }> => {
  const visible = buildVisibleChannelWhere(member.organizationId, member.userId, member.teamId)
  if (UUID_PATTERN.test(needle)) {
    const byId = await context.prisma.channel.findFirst({
      where: { ...visible, id: needle },
      select: { id: true, label: true },
    })
    if (!byId) {
      throw new Error(`I can't find a channel with id ${needle} that you can see.`)
    }
    await recordConversationDirectoryRead(context, [byId.id])
    return byId
  }

  const label = needle.replace(/^#/, '').trim()
  const matches = await context.prisma.channel.findMany({
    where: {
      ...visible,
      archivedAt: null,
      label: { contains: label, mode: 'insensitive' },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, label: true },
    take: 6,
  })
  await recordConversationDirectoryRead(context, matches.map((channel) => channel.id))
  const exact = matches.filter((channel) => channel.label.toLowerCase() === label.toLowerCase())
  if (exact.length === 1 && exact[0]) {
    return exact[0]
  }
  if (matches.length === 1 && matches[0]) return matches[0]
  if (matches.length > 1) {
    throw new Error(
      `Several channels match "${needle}": ${matches.map((channel) => `#${channel.label}`).join(', ')}. `
      + 'Pass the channelId of the one you mean.',
    )
  }
  throw new Error(`I can't find a channel called "${needle}" that you can see.`)
}

const readConversationDirectoryChannels = async (
  context: BuiltinToolRuntimeContext,
  channelIds: string[],
): Promise<Array<{ id: string; visibility: string }>> => {
  if (!channelIds.length) return []
  const channels = await context.prisma.channel.findMany({
    where: { id: { in: [...new Set(channelIds)] } },
    select: { id: true, visibility: true, type: true, systemChannelType: true },
  })
  if (channels.length !== new Set(channelIds).size) {
    throw new Error('Conversation access changed; try again.')
  }
  return channels.map((channel) => ({ ...channel,
    visibility: channel.type === 'dm' || channel.systemChannelType ? 'private' : channel.visibility,
  }))
}

/** Conversation titles are user-authored text, so listing them carries their source too. */
export const recordConversationDirectoryRead = async (
  context: BuiltinToolRuntimeContext,
  channelIds: string[],
): Promise<void> => {
  const sink = requireConsumedSources(context)
  const sources = await readConversationDirectoryChannels(context, channelIds)
  recordMessageChannelRead(context, sources)
  for (const channel of sources) if (channel.visibility !== 'public') {
    sink.addPrivateConversationSource({ sourceChannelId: channel.id, sourceAuthorUserId: null })
  }
}

/** An ID/status-only directory read carries channel scope without untraceable title text. */
export const recordStructuralConversationDirectoryRead = async (
  context: BuiltinToolRuntimeContext,
  channelIds: string[],
): Promise<Set<string>> => {
  requireConsumedSources(context)
  const sources = await readConversationDirectoryChannels(context, channelIds)
  recordMessageChannelRead(context, sources)
  return new Set(sources.filter((source) => source.visibility !== 'public').map((source) => source.id))
}
