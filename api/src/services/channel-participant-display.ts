import type { PrismaClient } from '@prisma/client'
import { parseAgentId, parseUserId, type ChannelRecord, type UoaSessionIdentity } from '@nessie/schemas'
import { HistoricalPeopleReadError, loadHistoricalPeople, type HistoricalPeopleDeps } from '@nessie/team-admin'

type Viewer = { organizationId: string; userId: string; uoaIdentity?: UoaSessionIdentity }

/** Interactive presentation only, after each channel's own audience gate. */
export const projectChannelParticipantDisplays = async (
  prisma: PrismaClient, records: readonly ChannelRecord[], viewer: Viewer, deps: HistoricalPeopleDeps = {},
): Promise<ChannelRecord[]> => {
  if (records.length === 0) return []
  if (records.some((record) => record.organizationId !== viewer.organizationId)) {
    throw new HistoricalPeopleReadError(403)
  }
  const channels = await prisma.channel.findMany({
    where: { id: { in: records.map((record) => record.id) }, organizationId: viewer.organizationId },
    select: {
      id: true, organizationId: true, type: true, systemChannelType: true,
      organization: { select: { externalOrgId: true } },
      members: { orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }], select: { userId: true } },
      agentBindings: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: {
        id: true, agentId: true, principalUserId: true,
        agent: { select: { name: true, agentKind: true, avatarAttachmentId: true } },
      } },
    },
  })
  if (channels.length !== records.length) throw new HistoricalPeopleReadError(503)
  const byId = new Map(channels.map((channel) => [channel.id, channel]))
  const humanDmIds = new Set<string>(records.filter((record) => record.type === 'dm'
    && !record.systemChannelType && !record.dashboardId
    && (record.dmUserId || record.isGroupDm)).map((record) => record.id))
  for (const channel of channels) {
    if (humanDmIds.has(channel.id) && !channel.members.some((member) => member.userId === viewer.userId)) {
      throw new HistoricalPeopleReadError(403)
    }
  }
  const source = channels[0]!
  if (channels.some((channel) => channel.organizationId !== source.organizationId
    || channel.organization.externalOrgId !== source.organization.externalOrgId)) {
    throw new HistoricalPeopleReadError(403)
  }
  const references = channels.flatMap((channel) => [
    ...(humanDmIds.has(channel.id) ? channel.members.map((member) => member.userId) : []),
    ...channel.agentBindings.flatMap((binding) => binding.agent.agentKind === 'personal_assistant'
      && binding.principalUserId ? [binding.principalUserId] : []),
  ])
  const people = await loadHistoricalPeople(prisma, { organizationId: source.organizationId,
    externalOrgId: source.organization.externalOrgId }, references, viewer, true, deps)
  return records.map((record) => {
    const channel = byId.get(record.id)!
    const personalAssistantPresences = channel.agentBindings.flatMap((binding) => {
      const principalUserId = binding.principalUserId
      if (binding.agent.agentKind !== 'personal_assistant' || !principalUserId) return []
      const name = people.get(principalUserId)?.displayName ?? null
      const mentionName = name === null ? null : `${name} – PA`
      return [{ id: binding.id, agentId: parseAgentId(binding.agentId), principalUserId: parseUserId(principalUserId),
        displayName: principalUserId === viewer.userId ? 'Personal Assistant' : mentionName,
        mentionName, avatarAttachmentId: binding.agent.avatarAttachmentId ?? undefined,
        isPersonalAssistant: true as const }]
    })
    if (!humanDmIds.has(channel.id)) return { ...record, personalAssistantPresences }
    const directMessageParticipants = channel.members.map(({ userId }) => {
      const person = people.get(userId)
      return { userId: parseUserId(userId), displayName: person?.displayName ?? null,
        avatarAvailable: person?.avatarAvailable ?? Boolean(person?.avatarUrl || person?.avatarAttachmentId) }
    })
    const otherNames = directMessageParticipants.filter((person) => person.userId !== viewer.userId)
      .flatMap((person) => person.displayName === null ? [] : [person.displayName])
    const selfOnly = directMessageParticipants.every((person) => person.userId === viewer.userId)
    const names = selfOnly && !record.isGroupDm ? directMessageParticipants.flatMap((person) =>
      person.displayName === null ? [] : [person.displayName]) : otherNames
    const agentNames = record.isGroupDm ? channel.agentBindings.flatMap((binding) =>
      binding.agent.name ? [binding.agent.name] : []) : []
    return { ...record, personalAssistantPresences, directMessageParticipants,
      // Generic labels describe the conversation; only canonical people may name it.
      label: source.organization.externalOrgId === null ? record.label
        : [...names, ...agentNames].join(', ') || (record.isGroupDm ? 'Group' : 'Direct Message') }
  })
}
