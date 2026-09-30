import { listAgentsForUser } from '@nessie/team-admin'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'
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

type AddressableAgent = { id: string; name: string }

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
    member.isOrganizationAdmin,
  )
  const byId = new Map<string, AddressableAgent>(
    entitled.map((agent) => [agent.id, { id: agent.id, name: agent.name }]),
  )

  const homeDms = await context.prisma.channel.findMany({
    where: {
      organizationId: member.organizationId,
      type: 'dm',
      members: { some: { userId: member.userId } },
      agentBindings: { some: {} },
    },
    select: {
      agentBindings: {
        select: {
          agentId: true,
          principalUserId: true,
          agent: { select: { id: true, name: true } },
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
    if (!binding) continue
    if (!byId.has(binding.agentId)) {
      byId.set(binding.agentId, { id: binding.agent.id, name: binding.agent.name })
    }
  }

  return [...byId.values()]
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
    return byId
  }

  const lowered = needle.toLowerCase()
  const exact = agents.filter((agent) => agent.name.toLowerCase() === lowered)
  if (exact.length === 1 && exact[0]) return exact[0]
  const partial = agents.filter((agent) => agent.name.toLowerCase().includes(lowered))
  if (partial.length === 1 && partial[0]) return partial[0]
  if (partial.length > 1) {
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
  const visible = buildVisibleChannelWhere(member.organizationId, member.userId)
  if (UUID_PATTERN.test(needle)) {
    const byId = await context.prisma.channel.findFirst({
      where: { ...visible, id: needle },
      select: { id: true, label: true },
    })
    if (!byId) {
      throw new Error(`I can't find a channel with id ${needle} that you can see.`)
    }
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
  const exact = matches.filter((channel) => channel.label.toLowerCase() === label.toLowerCase())
  if (exact.length === 1 && exact[0]) return exact[0]
  if (matches.length === 1 && matches[0]) return matches[0]
  if (matches.length > 1) {
    throw new Error(
      `Several channels match "${needle}": ${matches.map((channel) => `#${channel.label}`).join(', ')}. `
      + 'Pass the channelId of the one you mean.',
    )
  }
  throw new Error(`I can't find a channel called "${needle}" that you can see.`)
}
