/**
 * The unique keys every home and direct message is found by, in one place
 * (docs/standards/team-model.md → "The team is the data boundary").
 *
 * Every one of them names its team, so the same person has a separate
 * Personal Assistant conversation, global-agent home and direct message in
 * each team they work in. Where the team sits differs by shape, for history's
 * sake: the people-only and shared-agent DMs carry it second, the system homes
 * (`pa:`, `gagent:`) carry it last so the owner segment the database's
 * membership trigger reads (`split_part(dm_key, ':', 4)`) keeps its position.
 * A private agent's home (`agent:`) has no team segment: it is one agent's,
 * and the agent is in exactly one team. An external-agent product's DM carries
 * its SSO team (`externalTeamId`).
 */

type Person = { organizationId: string; teamId: string; userId: string }

/** A person's own Personal Assistant conversation in one team. */
export const personalAssistantHomeKey = (input: Person): string =>
  `pa:${input.organizationId}:${input.userId}:${input.teamId}`

/**
 * A person's direct message with Nessie Support in one team, created by their
 * first report, shaped like the Personal Assistant's key.
 */
export const nessieSupportHomeKey = (input: Person): string =>
  `nsupport:${input.organizationId}:${input.userId}:${input.teamId}`

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const NESSIE_SUPPORT_HOME_KEY = new RegExp(`^nsupport:(${UUID}):(${UUID}):(${UUID})$`, 'i')

/** The person and team a Nessie Support direct message belongs to, read back from its key. */
export const parseNessieSupportHomeKey = (dmKey: string): Person | null => {
  const match = NESSIE_SUPPORT_HOME_KEY.exec(dmKey)
  return match ? { organizationId: match[1]!, userId: match[2]!, teamId: match[3]! } : null
}

/** A person's home with a DM-homed global agent in one team. */
export const globalAgentHomeKey = (input: Person & { slug: string }): string =>
  `gagent:${input.slug}:${input.organizationId}:${input.userId}:${input.teamId}`

/** A private agent's home DM with its owner; the agent's team is its own. */
export const privateAgentHomeKey = (input: {
  agentId: string
  organizationId: string
  ownerUserId: string
}): string => `agent:${input.organizationId}:${input.ownerUserId}:${input.agentId}`

/**
 * Whether a DM key is a private agent's home. Its last two ids are its owner's
 * and its agent's, which is the shape of two people's DM key once that key's
 * organisation and team are dropped — so a reader after "the person on the
 * other side" must ask this first.
 */
export const isPrivateAgentHomeKey = (dmKey: string): boolean => dmKey.startsWith('agent:')

/** A private agent's home key read back into its parts; null for any other key. */
export const parsePrivateAgentHomeKey = (
  dmKey: string | null | undefined,
): { agentId: string; organizationId: string; ownerUserId: string } | null => {
  const [kind, organizationId, ownerUserId, agentId, ...rest] = dmKey?.split(':') ?? []
  return kind === 'agent' && organizationId && ownerUserId && agentId && rest.length === 0
    ? { agentId, organizationId, ownerUserId }
    : null
}

/** An external-agent product's DM with one person, in one SSO team. */
export const externalAgentHomeKey = (input: {
  externalTeamId: string
  organizationId: string
  productSlug: string
  userId: string
}): string => `${externalAgentHomeKeyStem(input)}:${input.externalTeamId}`

/**
 * The team-less stem of an external-agent product's DM keys with one person:
 * every team's key starts with it, and it is itself the whole key of a DM from
 * before keys named their team, which the bootstrap archives.
 */
export const externalAgentHomeKeyStem = (input: {
  organizationId: string
  productSlug: string
  userId: string
}): string => `extagent:${input.productSlug}:${input.organizationId}:${input.userId}`

/** The product an external-agent DM key is with, in either shape; null for any other key. */
export const externalAgentProductSlugOf = (dmKey: string | null | undefined): string | null => {
  const [kind, productSlug] = dmKey?.split(':') ?? []
  return kind === 'extagent' && productSlug ? productSlug : null
}

/** One person's DM with one shared agent, in one team. */
export const sharedAgentDmKey = (input: Person & { agentId: string }): string =>
  [input.organizationId, input.teamId, input.userId, 'agent', input.agentId].join(':')

/** A shared-agent DM key read back into its parts; null for any other key. */
export const parseSharedAgentDmKey = (
  dmKey: string | null | undefined,
): (Person & { agentId: string }) | null => {
  const [organizationId, teamId, userId, kind, agentId, ...rest] = dmKey?.split(':') ?? []
  return kind === 'agent' && organizationId && teamId && userId && agentId && rest.length === 0
    ? { agentId, organizationId, teamId, userId }
    : null
}

/**
 * Two people's DM, in one team. A self-DM passes the same person twice and
 * keeps both segments (`org:team:me:me`), the shape it has always had.
 */
export const personDmKey = (input: {
  organizationId: string
  teamId: string
  userIds: readonly [string, string]
}): string => [input.organizationId, input.teamId, ...[...input.userIds].sort()].join(':')

/** A self-DM's key from before it repeated the person (`org:team:me`), adopted on open. */
export const legacySelfDmKey = (input: Person): string =>
  [input.organizationId, input.teamId, input.userId].join(':')

/**
 * The two people a person-to-person DM key names, after its organisation and
 * team; null for a key of any other shape. Ask `isPrivateAgentHomeKey` first:
 * a private agent's home has the same length.
 */
export const personDmParticipantIds = (dmKey: string): [string, string] | null => {
  const [, , first, second, ...rest] = dmKey.split(':')
  return first && second && rest.length === 0 ? [first, second] : null
}

/** A group DM of people and agents, in one team. */
export const groupDmKey = (input: {
  agentIds: readonly string[]
  organizationId: string
  teamId: string
  userIds: readonly string[]
}): string => [
  input.organizationId,
  input.teamId,
  'group',
  ...[...new Set(input.userIds)].sort(),
  'agents',
  ...[...new Set(input.agentIds)].sort(),
].join(':')

/**
 * The human and agent participants encoded in a group DM key; null for any
 * other key shape.
 */
export const parseGroupDmKey = (
  dmKey: string | null | undefined,
): { agentIds: string[]; organizationId: string; teamId: string; userIds: string[] } | null => {
  if (!dmKey) return null
  const [organizationId, teamId, kind, ...rest] = dmKey.split(':')
  if (kind !== 'group' || !organizationId || !teamId) return null
  const agentsIndex = rest.indexOf('agents')
  const userIds = (agentsIndex === -1 ? rest : rest.slice(0, agentsIndex)).filter(Boolean)
  const agentIds = agentsIndex === -1 ? [] : rest.slice(agentsIndex + 1).filter(Boolean)
  return { agentIds, organizationId, teamId, userIds }
}

export type SystemHomeKey =
  | { kind: 'personal_assistant'; organizationId: string; teamId: string; userId: string }
  | { kind: 'global_agent'; organizationId: string; slug: string; teamId: string; userId: string }

/**
 * Read a Personal Assistant or global-agent home key back into its parts.
 * Null for any other key, and for one in an older, team-less shape.
 */
export const parseSystemHomeKey = (dmKey: string | null | undefined): SystemHomeKey | null => {
  if (!dmKey) return null
  const segments = dmKey.split(':')
  if (segments.some((segment) => segment.length === 0)) return null
  if (segments[0] === 'pa' && segments.length === 4) {
    const [, organizationId, userId, teamId] = segments as [string, string, string, string]
    return { kind: 'personal_assistant', organizationId, teamId, userId }
  }
  if (segments[0] === 'gagent' && segments.length === 5) {
    const [, slug, organizationId, userId, teamId] = segments as [string, string, string, string, string]
    return { kind: 'global_agent', organizationId, slug, teamId, userId }
  }
  return null
}
