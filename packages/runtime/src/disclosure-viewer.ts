import type { PrismaClient } from '@prisma/client'
import { currentAdmittedTeamScope, listVisibleAgentIdsForUser } from '@nessie/db'
import type { UoaSessionIdentity } from '@nessie/schemas'
import type { BasisScopeRow, DisclosureViewer } from './disclosure-predicate.js'
import { freshTeamAuthority } from './team-authority-context.js'
import {
  resolveLiveEntitlements,
  type LiveEntitlements,
} from './uoa-live-entitlements.js'

/** The small Prisma surface shared by disclosure readers and push delivery. */
export type DisclosureAccessPrisma = Pick<PrismaClient,
  | 'agent'
  | 'channel'
  | 'channelMember'
  | 'disclosureGrant'
  | 'organization'
  | 'organizationMember'
  | 'productAccountLink'
  | 'projectMember'
  | 'scopeDisclosureGrant'
  | 'team'
  | 'teamMember'>

export type DisclosureViewerAuthority = {
  agentId?: string
  allowStoredUoaIdentity?: boolean
  uoaIdentity?: UoaSessionIdentity
}

/** An agent has only its product bindings and configured hierarchy. */
const agentScopes = async (
  prisma: DisclosureAccessPrisma,
  organizationId: string,
  agentId: string,
): Promise<DisclosureViewer> => {
  const scope = currentAdmittedTeamScope()
  if (!scope || scope.organizationId !== organizationId) return { kind: 'denied' }
  const agent = await prisma.agent.findFirst({
    where: { id: agentId, organizationId, teamId: scope.teamId },
    select: {
      id: true,
      projectId: true,
      teamId: true,
      bindings: { select: { channelId: true } },
    },
  })
  if (!agent) return { kind: 'denied' }
  await freshTeamAuthority()
  return {
    agentId,
    kind: 'agent',
    scopes: [
      ...agent.bindings.map((binding) => ({ scopeId: binding.channelId, scopeType: 'channel' })),
      ...(agent.teamId ? [{ scopeId: agent.teamId, scopeType: 'team' }] : []),
      ...(agent.projectId ? [{ scopeId: agent.projectId, scopeType: 'project' }] : []),
      { scopeId: organizationId, scopeType: 'organization' },
      { scopeId: agent.id, scopeType: 'agent' },
    ],
  }
}

const userScopes = async (
  prisma: DisclosureAccessPrisma,
  organizationId: string,
  userId: string,
  entitlements: LiveEntitlements,
): Promise<DisclosureViewer> => {
  const scope = currentAdmittedTeamScope()
  if (entitlements.kind === 'denied' || !scope || scope.organizationId !== organizationId
    || entitlements.teamId !== scope.teamId) return { kind: 'denied' }
  const [channels, teams, projects, visibleAgentIds] = await Promise.all([
    prisma.channelMember.findMany({
      where: {
        userId,
        channel: { organizationId, teamId: scope.teamId },
      },
      select: { channelId: true },
    }),
    Promise.resolve([{ teamId: scope.teamId }]),
    prisma.projectMember.findMany({
      where: {
        userId,
        project: { organizationId, teamId: scope.teamId },
      },
      select: { projectId: true },
    }),
    listVisibleAgentIdsForUser(prisma, {
      organizationId,
      userId,
      uoaMembershipVerified: true,
    }),
  ])
  const fresh = await resolveLiveEntitlements(prisma, { organizationId, userId })
  if (fresh.kind === 'denied' || fresh.teamId !== scope.teamId) return { kind: 'denied' }
  return {
    kind: 'user',
    scopes: [
      { scopeId: userId, scopeType: 'user' },
      ...channels.map((row) => ({ scopeId: row.channelId, scopeType: 'channel' })),
      ...teams.map((row) => ({ scopeId: row.teamId, scopeType: 'team' })),
      ...projects.map((row) => ({ scopeId: row.projectId, scopeType: 'project' })),
      ...visibleAgentIds.map((scopeId) => ({ scopeId, scopeType: 'agent' })),
      { scopeId: organizationId, scopeType: 'organization' },
    ],
    userId,
  }
}

/** Resolves fresh human reach or explicit autonomous-agent product reach. */
export const resolveDisclosureViewer = async (
  prisma: DisclosureAccessPrisma,
  organizationId: string,
  userId: string | null | undefined,
  authority: DisclosureViewerAuthority = {},
): Promise<DisclosureViewer> => {
  if (currentAdmittedTeamScope()?.organizationId !== organizationId) return { kind: 'denied' }
  await freshTeamAuthority()
  if (!userId) {
    return authority.agentId
      ? agentScopes(prisma, organizationId, authority.agentId)
      : { kind: 'denied' }
  }
  const entitlements = await resolveLiveEntitlements(prisma, {
      allowStoredIdentity: authority.allowStoredUoaIdentity,
      organizationId,
      uoaIdentity: authority.uoaIdentity,
      userId,
  })
  return userScopes(prisma, organizationId, userId, entitlements)
}

/**
 * The team and project scopes a room's sole reader holds right now, resolved
 * the way the read predicate resolves them (UOA's live `/org/me` where UOA is
 * configured). In that person's own room these are implied by the destination
 * (`DisclosureDestinationChain.soleReaderScopes`). A reader UOA cannot vouch
 * for right now gets none, which keeps the stricter stamp.
 */
export const resolveSoleReaderScopes = async (
  prisma: DisclosureAccessPrisma,
  organizationId: string,
  soleReaderUserId: string | null | undefined,
): Promise<BasisScopeRow[]> => {
  if (!soleReaderUserId) return []
  const viewer = await resolveDisclosureViewer(prisma, organizationId, soleReaderUserId, {
    allowStoredUoaIdentity: true,
  })
  return viewer.kind === 'user'
    ? viewer.scopes.filter((scope) => scope.scopeType === 'team' || scope.scopeType === 'project')
    : []
}
