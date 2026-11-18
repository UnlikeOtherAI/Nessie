import type { PrismaClient, User } from '@prisma/client'
import { enterOrganizationWideTeam, readTeamInterface, resolveProjectAccess, resolveTeamProject } from '@nessie/team-admin'

import { appOfClaims, teamInApp } from '../lib/app-interface.js'

import type { SessionTokenClaims } from '../auth/session.js'
import { rememberEnteredOrganizationWideTeam } from './auth-session-registry.js'
import type { createSessionIssuers } from './session-issuers.js'
import { assertUoaSessionAdmission } from './uoa-session-admission.js'
import type { authorizeUoaRequest } from './uoa-request-authorization.js'

/** Context switching grants a fresh token for one organisation, project and team.
 * UOA-bound membership and roles are verified with the original session proof;
 * local membership checks and organisation-wide projections serve unbound installs.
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
    organizationId: string
    projectId: string
    teamId: string
    userId: string
    authorizeUoaRequest?: typeof authorizeUoaRequest
  },
): Promise<ActorContextSwitchResult> => {
  const { currentClaims, organizationId, projectId, teamId, userId } = input

  const [organization, project, team, ownership, teamInterface] = await Promise.all([
    prisma.organization.findUnique({ where: { id: organizationId }, select: { externalOrgId: true } }),
    prisma.project.findUnique({ where: { id: projectId } }),
    prisma.team.findUnique({ where: { id: teamId } }),
    resolveTeamProject(prisma, { organizationId, projectId, teamId }),
    readTeamInterface(prisma, teamId),
  ])
  // A team of the other app is not one this session can enter: refused as a
  // team the person is not in (docs/standards/team-hosts.md, "Two apps, one sign-in").
  if (!organization || !project || project.deletedAt || project.organizationId !== organizationId
    || !team || !ownership || !teamInApp(teamInterface, appOfClaims(currentClaims))) {
    throw new ActorContextSwitchError('NOT_A_MEMBER', 'Not a member of this project/team')
  }
  const boundOrganization = Boolean(organization.externalOrgId)
  const targetIsUoaBound = Boolean(boundOrganization || team.externalOrgId || team.externalTeamId)
  let role: string
  let organizationWide = false

  // Bound membership and roles come from the original session's live UOA
  // admission; local membership rows belong only to an unbound install.
  if (targetIsUoaBound || currentClaims.providerType === 'uoa') {
    if (!team.externalOrgId || !team.externalTeamId) {
      throw new ActorContextSwitchError(
        'TEAM_NOT_UOA_LINKED',
        'This team is not linked to UnlikeOtherAI, so it cannot be opened. '
        + 'An administrator has to recreate it through UnlikeOtherAI.',
      )
    }

    if (
      currentClaims.providerType !== 'uoa'
      || !currentClaims.uoaIdentity
      || team.externalOrgId !== currentClaims.uoaIdentity.organizationId
      || team.externalTeamId !== currentClaims.uoaIdentity.teamId
    ) {
      throw new ActorContextSwitchError(
        'SSO_TEAM_REAUTH_REQUIRED',
        'Sign in with UnlikeOtherAI to switch to this team.',
      )
    }
    const admittedRole = await assertUoaSessionAdmission(prisma, {
      organizationId, teamId, providerType: 'uoa', uoaIdentity: currentClaims.uoaIdentity,
    }, input.authorizeUoaRequest)
    if (!admittedRole || await resolveProjectAccess(prisma, {
      organizationId, teamId, userId,
      isOrganizationAdmin: admittedRole === 'owner' || admittedRole === 'admin',
    }, projectId) !== 'full') {
      throw new ActorContextSwitchError('NOT_A_MEMBER', 'Not a member of this project/team')
    }
    role = admittedRole
  } else {
    const orgMember = await prisma.organizationMember.findUnique({
      where: { organizationId_userId: { organizationId, userId } },
    })
    if (!orgMember?.role) {
      throw new ActorContextSwitchError('NOT_A_MEMBER', 'Not a member of this organization')
    }
    if (orgMember.deactivatedAt) {
      throw new ActorContextSwitchError(
        'ACCOUNT_DEACTIVATED', 'Your access to this organisation has been deactivated',
      )
    }
    organizationWide = Boolean(await enterOrganizationWideTeam(prisma, { organizationId, teamId, userId }))
    const [projectMember, teamMember] = await Promise.all([
      prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } } }),
      prisma.teamMember.findUnique({ where: { teamId_userId: { teamId, userId } } }),
    ])
    if (!projectMember || !teamMember) {
      throw new ActorContextSwitchError('NOT_A_MEMBER', 'Not a member of this project/team')
    }
    role = orgMember.role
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
    roles: [role],
    // A UOA session keeps its sid: the switch stays inside one signed-in
    // session, and its refresh family is keyed by that sid.
    sessionId: currentClaims.providerType === 'uoa' ? currentClaims.sid : undefined,
    teamId,
    uoaIdentity: currentClaims.uoaIdentity,
    userId,
    // A new local session stays in the app of the one it replaces.
    appInterface: appOfClaims(currentClaims),
  })
  // A refresh rebuilds the session from what the identity provider proves, so
  // the session remembers the organisation-wide team it entered — and forgets
  // it when it enters any other team.
  await rememberEnteredOrganizationWideTeam(prisma, {
    sessionId: session.sessionId,
    teamId: organizationWide ? teamId : null,
  })

  return { session, user }
}
