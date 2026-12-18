import type { DisclosureAccessPrisma } from '../src/disclosure-access.js'

/** The supplied ids already satisfy the other audience rules; installation ownership is still filtered. */
const matchesInstallationFence = (where: unknown, installed: boolean): boolean => {
  if (!where || typeof where !== 'object' || Array.isArray(where)) throw new Error('Unsupported agent where')
  const filter = where as Record<string, unknown>
  if ('siteAgentInstallation' in filter) {
    const relation = filter.siteAgentInstallation
    if (relation === null) {
      if (installed) return false
    } else if (relation && typeof relation === 'object') {
      const nullable = relation as Record<string, unknown>
      if ('isNot' in nullable && JSON.stringify(nullable.isNot) === '{"conversationEnabled":false}') {
        if (installed) return false
      } else {
      if (Object.keys(nullable).length !== 1
        || (!('is' in nullable) && !('isNot' in nullable))
        || Object.values(nullable)[0] !== null) throw new Error('Unsupported installation relation')
      if (('is' in nullable && installed) || ('isNot' in nullable && !installed)) return false
      }
    } else throw new Error('Unsupported installation relation')
  }
  const clauses = (value: unknown) => Array.isArray(value) ? value : [value]
  if ('AND' in filter && !clauses(filter.AND).every((clause) => matchesInstallationFence(clause, installed))) return false
  if ('OR' in filter && !clauses(filter.OR).some((clause) => matchesInstallationFence(clause, installed))) return false
  if ('NOT' in filter && !clauses(filter.NOT).every((clause) => !matchesInstallationFence(clause, installed))) return false
  return true
}

export const buildPrisma = (
  visibleAgentIds: readonly string[],
  options: { agentExists?: boolean; liveMembership?: boolean; installationAgentIds?: readonly string[] } = {},
) => {
  const agentQueries: unknown[] = []
  const prisma = {
    user: { findUnique: async () => ({ uoaSub: null }) },
    knowledgeSpace: { findMany: async () => [] },
    agent: {
      findFirst: async () => options.agentExists === false ? null : ({
        bindings: [], id: 'agent-1', projectId: null, teamId: null,
      }),
      findMany: async (args: { where: unknown }) => {
        agentQueries.push(args)
        return visibleAgentIds.filter((id) => matchesInstallationFence(args.where,
          options.installationAgentIds?.includes(id) ?? false)).map((id) => ({ id }))
      },
    },
    channel: { findMany: async () => [] },
    channelMember: {
      findMany: async () => [{ channelId: 'channel-1' }],
    },
    organization: {
      findUnique: async () => ({ externalOrgId: null }),
    },
    organizationMember: {
      findFirst: async () => options.liveMembership === false ? null : { id: 'membership-1' },
    },
    project: { findMany: async () => [] },
    projectMember: {
      findMany: async () => [{ projectId: 'project-1' }],
    },
    productAccountLink: { findUnique: async () => null },
    guestSetup: { count: async () => 0 },
    team: { findMany: async () => [] },
    teamMember: {
      findMany: async () => [{ teamId: 'team-1' }],
    },
  } as unknown as DisclosureAccessPrisma
  return { agentQueries, prisma }
}

export const buildGrantPrisma = (input: {
  messageGrants?: Array<{ grantedByUserId: string; messageId: string }>
  scopeGrants?: Array<{
    agentId: string
    grantedByUserId: string
    sourceScopeId: string
    sourceScopeType: string
  }>
  channels?: Array<{ id: string; visibility: string }>
  /** The rooms each granter is in, when not every room the default puts them in. */
  channelMembers?: Record<string, string[]>
  publicDestination?: boolean
} = {}) => {
  const calls: string[] = []
  const messageGrantQueries: unknown[] = []
  const prisma = {
    user: { findUnique: async () => ({ uoaSub: null }) },
    knowledgeSpace: { findMany: async () => [] },
    agent: { findMany: async () => [] },
    channel: {
      // The room's own team, in which every granter is judged.
      findFirst: async () => ({ projectId: 'project-1', project: { channelRoot: false } }),
      findMany: async () => {
        calls.push('channel')
        return input.channels ?? (input.publicDestination ? [{ id: 'channel-1', visibility: 'public' }] : [])
      },
    },
    channelMember: {
      findMany: async (args: { where: { userId: string } }) => {
        calls.push('channelMember')
        return (input.channelMembers?.[args.where.userId] ?? ['channel-1', 'private-channel', 'public-channel'])
          .map((channelId) => ({ channelId }))
      },
    },
    project: { findUnique: async () => ({ teamId: 'team-1', teams: [] }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    disclosureGrant: {
      findMany: async (args: unknown) => {
        calls.push('disclosureGrant')
        messageGrantQueries.push(args)
        return input.messageGrants ?? []
      },
    },
    organizationMember: {
      findFirst: async () => { calls.push('organizationMember'); return { id: 'membership-1' } },
    },
    // Every granter here is a live member of the project the basis names, so a
    // grant they made genuinely lifts it.
    projectMember: {
      findMany: async () => { calls.push('projectMember'); return [{ projectId: 'project-1' }] },
    },
    productAccountLink: { findUnique: async () => null },
    scopeDisclosureGrant: {
      findMany: async () => { calls.push('scopeDisclosureGrant'); return input.scopeGrants ?? [] },
    },
    teamMember: { findMany: async () => { calls.push('teamMember'); return [] } },
    guestSetup: { count: async () => 0 },
    team: { findMany: async () => [] },
  } as unknown as DisclosureAccessPrisma
  return { calls, messageGrantQueries, prisma }
}
