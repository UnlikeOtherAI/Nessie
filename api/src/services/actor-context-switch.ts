import type { PrismaClient, User } from '@prisma/client'
import { enterOrganizationWideTeam, resolveProjectAccess, resolveTeamProject } from '@nessie/team-admin'

import type { SessionTokenClaims } from '../auth/session.js'
import { rememberEnteredOrganizationWideTeam } from './auth-session-registry.js'
import type { createSessionIssuers } from './session-issuers.js'
import { assertUoaSessionAdmission } from './uoa-session-admission.js'
import type { authorizeUoaRequest } from './uoa-request-authorization.js'

/**
 * Switching the organisation / project / team a session acts in.
 *
 * This is a capability grant: it mints a new access token whose `org`, `proj`,
 * `team` and `roles` claims are what every downstream guard reads. The whole
 * decision — four membership lookups, the UOA re-authentication rule, and the
 * mint itself — was inlined in `POST /api/auth/switch-context` (2026-09-05
 * review, F1-5), so the route both owned the workflow and was the only place
 * the rule could be read. It lives here instead; the route parses, calls, and
 * translates.
 */

export const ACTOR_CONTEXT_SWITCH_ERROR_CODES = [
  'ACCOUNT_DEACTIVATED',
  'NOT_A_MEMBER',
  'SSO_TEAM_REAUTH_REQUIRED',
  'TEAM_NOT_UOA_LINKED',
  'USER_NOT_FOUND',
] as const

export type ActorContextSwitchErrorCode =
  (typeof ACTOR_CONTEXT_SWITCH_ERROR_CODES)[number]

/**
 * A refusal with a code the route maps to a status, rather than a bare
 * `Error` whose message doubles as the code — rewording the sentence shown to
 * a person must not silently turn a handled 403 into a 500 (2026-09-05
 * review, S2-F4).
 */
export class ActorContextSwitchError extends Error {
  constructor(
    readonly code: ActorContextSwitchErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'ActorContextSwitchError'
  }
}

type BuildSessionForUser = ReturnType<typeof createSessionIssuers>['buildSessionForUser']

export type ActorContextSwitchResult = {
  session: Awaited<ReturnType<BuildSessionForUser>>
  user: User
}

export const switchActorContext = async (
  prisma: PrismaClient,
  input: {
    buildSessionForUser: BuildSessionForUser
    /** Claims of the session presenting the request, already verified. */
    currentClaims: SessionTokenClaims
    /** Roles refreshed by request admission, not copied from membership rows. */
    currentRoles: readonly string[]
    organizationId: string
    projectId: string
    teamId: string
    userId: string
    authorizeUoaRequest?: typeof authorizeUoaRequest
  },
): Promise<ActorContextSwitchResult> => {
  const { currentClaims, organizationId, projectId, teamId, userId } = input

  const [organization, team, project, ownership] = await Promise.all([
    prisma.organization.findUnique({ where: { id: organizationId }, select: { externalOrgId: true } }),
    prisma.team.findUnique({ where: { id: teamId }, select: {
      externalOrgId: true, externalTeamId: true, projectId: true,
    } }),
    prisma.project.findUnique({ where: { id: projectId } }),
    resolveTeamProject(prisma, { organizationId, projectId, teamId }),
  ])
  const targetIsUoaBound = Boolean(organization?.externalOrgId || team?.externalOrgId || team?.externalTeamId)
  let orgMember: { role: string; deactivatedAt: Date | null } | null = null
  let organizationWide: { projectId: string; teamId: string } | null = null

  if (targetIsUoaBound) {
    if (!organization?.externalOrgId || !team?.externalOrgId || !team.externalTeamId
      || team.externalOrgId !== organization.externalOrgId) {
      throw new ActorContextSwitchError(
        'TEAM_NOT_UOA_LINKED',
        'This team is not linked to UnlikeOtherAI, so it cannot be opened. '
        + 'An administrator has to recreate it through UnlikeOtherAI.',
      )
    }
    if (currentClaims.providerType !== 'uoa' || !currentClaims.uoaIdentity
      || currentClaims.uoaIdentity.organizationId !== organization.externalOrgId
      || currentClaims.uoaIdentity.teamId !== team.externalTeamId) {
      throw new ActorContextSwitchError(
        'SSO_TEAM_REAUTH_REQUIRED',
        'Sign in with UnlikeOtherAI to switch to this team.',
      )
    }
    // Matching stored identifiers do not prove current membership. Re-read
    // UOA's active team before minting the target session.
    await assertUoaSessionAdmission(prisma, {
      organizationId, teamId, providerType: 'uoa', uoaIdentity: currentClaims.uoaIdentity,
    }, input.authorizeUoaRequest)
  } else {
    if (currentClaims.providerType === 'uoa') {
      throw new ActorContextSwitchError(
        'TEAM_NOT_UOA_LINKED',
        'This team is not linked to UnlikeOtherAI, so it cannot be opened. '
        + 'An administrator has to recreate it through UnlikeOtherAI.',
      )
    }
    orgMember = await prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
      select: { deactivatedAt: true, role: true },
    })
    if (!orgMember) {
      throw new ActorContextSwitchError('NOT_A_MEMBER', 'Not a member of this organization')
    }
    if (orgMember.deactivatedAt) {
      throw new ActorContextSwitchError(
        'ACCOUNT_DEACTIVATED',
        'Your access to this organisation has been deactivated',
      )
    }
    // The local organisation-wide setting is local admission only. Its stored
    // membership projections are never consulted for a bound team.
    organizationWide = await enterOrganizationWideTeam(prisma, { organizationId, teamId, userId })
  }

  const teamAnchorProject = projectId === team?.projectId
  const boundProjectAccess = targetIsUoaBound && !teamAnchorProject
    ? await resolveProjectAccess(prisma, {
      isOrganizationAdmin: input.currentRoles.some(role => role === 'owner' || role === 'admin'),
      organizationId,
      teamId,
      userId,
    }, projectId)
    : null
  const requiresLocalProjectGrant = !targetIsUoaBound
  const [projectMember, teamMember] = await Promise.all([
    requiresLocalProjectGrant
      ? prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } } })
      : Promise.resolve(null),
    targetIsUoaBound
      ? Promise.resolve(null)
      : prisma.teamMember.findUnique({ where: { teamId_userId: { teamId, userId } } }),
  ])
  if (!project || project.deletedAt || project.organizationId !== organizationId || !team || !ownership
    || (requiresLocalProjectGrant && !projectMember)
    || (boundProjectAccess !== null && boundProjectAccess !== 'full')
    || (!targetIsUoaBound && !teamMember)) {
    throw new ActorContextSwitchError(
      'NOT_A_MEMBER',
      'Not a member of this project/team',
    )
  }

  const user = await prisma.user.findUnique({ where: { id: userId } })
  if (!user) {
    throw new ActorContextSwitchError('USER_NOT_FOUND', 'User not found')
  }

  const session = await input.buildSessionForUser({
    organizationId,
    projectId,
    providerId: currentClaims.providerId,
    providerType: currentClaims.providerType,
    roles: targetIsUoaBound ? [...input.currentRoles] : [orgMember!.role],
    // A UOA session keeps its sid: the switch stays inside one signed-in
    // session, and its refresh family is keyed by that sid.
    sessionId: currentClaims.providerType === 'uoa' ? currentClaims.sid : undefined,
    teamId,
    uoaIdentity: currentClaims.uoaIdentity,
    userId,
  })
  // Only a locally admitted organisation-wide team is remembered for refresh;
  // a bound team's sharing flag cannot extend UOA authority.
  await rememberEnteredOrganizationWideTeam(prisma, {
    sessionId: session.sessionId,
    teamId: organizationWide ? teamId : null,
  })

  return { session, user }
}
