import type { Prisma, PrismaClient } from '@prisma/client'
import type { UoaSessionIdentity } from '@nessie/schemas'

import { agentInTeamWhere, channelInTeamWhere, NO_SELECTED_TEAM_ID, teamScopeViewer, type TeamViewer } from './team-scope.js'

/** A website agent enters ordinary conversations only after its administrator opts in. */
export const conversableSiteAgentFilter = () => ({ isNot: { conversationEnabled: false } })

/** The privacy half of agent reach: who the person is, never where they stand. */
export type AgentVisibilityScope = {
  organizationId: string
  userId: string
  /** UOA, rather than OrganizationMember, proved this owner is currently active. */
  uoaMembershipVerified?: boolean
  includeAllOrgChannels?: boolean
  uoaIdentity?: UoaSessionIdentity
  /** Live-checked in the current request (`false` elides nested `guest_setups` subqueries). */
  viewerIsGuest?: boolean
}

export type VisibleAgentWhereInput = Pick<
  AgentVisibilityScope,
  'organizationId' | 'userId' | 'uoaMembershipVerified' | 'viewerIsGuest'
> & {
  /**
   * The selected team (docs/standards/team-model.md → "The team is the data
   * boundary"). Required so every caller says where the person stands; null
   * matches nothing.
   */
  teamId: string | null
}

/**
 * "An agent I steward" as a visibility rule.
 *
 * Both conditions are load-bearing: retained, deactivated memberships do not
 * keep granting access, and permanent spawn_subtask children do not appear in
 * a person's ordinary agent audience.
 */
export const buildOwnedAgentWhere = (
  visibility: AgentVisibilityScope,
): Prisma.AgentWhereInput => ({
  ...(visibility.uoaMembershipVerified ? {} : { ownerPrincipal: { uoaSub: null,
    organizationMembers: { some: { organizationId: visibility.organizationId, deactivatedAt: null,
      role: { not: null } } } } }),
  ownerUserId: visibility.userId,
  parentAgentId: null,
})

/**
 * The privacy fence over every otherwise-entitled agent read.
 *
 * Keep this beside buildVisibleAgentWhere: agents and all derived resources
 * (including agent-owned documents) must have exactly one audience rule. It
 * says nothing about the team; a caller that uses it without
 * `buildVisibleAgentWhere` adds `agentInTeamWhere` itself.
 */
export const buildAgentVisibilityWhere = (
  visibility: AgentVisibilityScope,
): Prisma.AgentWhereInput => ({
  // Website-only installations stay private to setup. Opted-in agents retain
  // the ordinary owner, visibility and selected-team checks below.
  siteAgentInstallation: conversableSiteAgentFilter(),
  OR: [
    { visibility: 'team' },
    {
      visibility: 'private',
      ...buildOwnedAgentWhere(visibility),
    },
  ],
})

/** The selected team as an agent filter, or nothing for a viewer without one. */
export const agentInSelectedTeamWhere = (teamId: string | null, viewer: TeamViewer): Prisma.AgentWhereInput =>
  agentInTeamWhere(teamId ?? NO_SELECTED_TEAM_ID, viewer)

/**
 * An agent a team works with: one of its own, or a system agent (the Personal
 * Assistant, a global agent), which is an organisation row with no team yet.
 * For a list or a reference that may name either; an ordinary agent of another
 * team is never one.
 */
export const agentWorkingInTeamWhere = (teamId: string, viewer: TeamViewer): Prisma.AgentWhereInput => ({
  OR: [{ systemManaged: true }, agentInTeamWhere(teamId, viewer)],
})

/**
 * An agent an admin opened to the people of its team
 * (docs/standards/agent-member-conversations.md). Each of them may start their
 * own chat with it, so each reaches it without a room: the switch is the
 * doorway. The row-level twin of `opensMemberConversations`.
 */
export const memberConversationAgentWhere = (): Prisma.AgentWhereInput => ({
  agentKind: 'shared', memberConversations: true, parentAgentId: null, surfacePolicy: 'shared', visibility: 'team',
})

/**
 * Owners and admins can open a shared agent without a channel binding. The
 * selected team, deletion and private-owner restrictions still apply. Callers
 * opt in only after resolving the person's current organisation role.
 *
 * A person also reaches an agent opened to the team's people. The audience
 * with no person (`buildTeamReadableAgentWhere`) is what a run may tell the
 * whole team, and stays the agents working in a public room.
 */
const buildAgentAudienceWhere = (
  input: Pick<VisibleAgentWhereInput, 'organizationId' | 'teamId'>,
  person?: AgentVisibilityScope,
  includeUnbound = false,
): Prisma.AgentWhereInput => {
  const scopeViewer = person ? teamScopeViewer(person.userId, person.viewerIsGuest) : null
  return {
    organizationId: input.organizationId,
    systemManaged: false,
    siteAgentInstallation: conversableSiteAgentFilter(),
    deletedAt: null,
    AND: [
      agentInSelectedTeamWhere(input.teamId, scopeViewer),
      ...(person && includeUnbound ? [] : [{
        OR: [
          {
            bindings: {
              some: {
                channel: {
                  organizationId: input.organizationId,
                  ...(input.teamId ? channelInTeamWhere(input.teamId, scopeViewer) : {}),
                  ...(person ? { OR: [
                    { visibility: 'public' },
                    { members: { some: { userId: person.userId } } },
                  ] } : { visibility: 'public' }),
                },
              },
            },
          },
          ...(person ? [buildOwnedAgentWhere(person), memberConversationAgentWhere()] : []),
        ],
      } satisfies Prisma.AgentWhereInput]),
      person ? buildAgentVisibilityWhere(person) : { visibility: 'team' },
    ],
  }
}

export const buildVisibleAgentWhere = (
  input: VisibleAgentWhereInput, includeUnbound = false,
): Prisma.AgentWhereInput => buildAgentAudienceWhere(input, input, includeUnbound)

/** An agent every member of the selected team can read, independent of personal membership or stewardship. */
export const buildTeamReadableAgentWhere = (
  input: Pick<VisibleAgentWhereInput, 'organizationId' | 'teamId'>,
): Prisma.AgentWhereInput => buildAgentAudienceWhere(input)

export const listVisibleAgentIdsForUser = async (
  prisma: Pick<PrismaClient, 'agent'>,
  input: VisibleAgentWhereInput,
  includeUnbound = false,
): Promise<string[]> => {
  const agents = await prisma.agent.findMany({
    where: buildVisibleAgentWhere(input, includeUnbound),
    select: { id: true },
  })
  return agents.map((agent) => agent.id)
}
