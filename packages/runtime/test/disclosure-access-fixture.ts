import type { DisclosureAccessPrisma } from '../src/disclosure-access.js'

export const buildPrisma = (
  visibleAgentIds: readonly string[],
  options: { agentExists?: boolean; liveMembership?: boolean } = {},
) => {
  const agentQueries: unknown[] = []
  const prisma = {
    user: { findUnique: async () => ({ uoaSub: null }) },
    agent: {
      findFirst: async () => options.agentExists === false ? null : ({
        bindings: [], id: 'agent-1', projectId: null, teamId: null,
      }),
      findMany: async (args: unknown) => {
        agentQueries.push(args)
        return visibleAgentIds.map((id) => ({ id }))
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
  publicDestination?: boolean
} = {}) => {
  const calls: string[] = []
  const messageGrantQueries: unknown[] = []
  const prisma = {
    user: { findUnique: async () => ({ uoaSub: null }) },
    agent: { findMany: async () => [] },
    channel: {
      // The room's own team, in which every granter is judged.
      findFirst: async () => ({ projectId: 'project-1', project: { channelRoot: false } }),
      findMany: async () => {
        calls.push('channel')
        return input.channels ?? (input.publicDestination ? [{ id: 'channel-1', visibility: 'public' }] : [])
      },
    },
    channelMember: { findMany: async () => { calls.push('channelMember'); return [{ channelId: 'channel-1' }, { channelId: 'private-channel' }, { channelId: 'public-channel' }] } },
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
    team: { findMany: async () => [] },
  } as unknown as DisclosureAccessPrisma
  return { calls, messageGrantQueries, prisma }
}
