import type { PrismaClient, User } from '@prisma/client'
import { enterOrganizationWideTeam, resolveTeamProject } from '@nessie/team-admin'
import { projectInTeamWhere } from '@nessie/db'

import type { SessionTokenClaims } from '../auth/session.js'
import { rememberEnteredOrganizationWideTeam } from './auth-session-registry.js'
import type { createSessionIssuers } from './session-issuers.js'
import { authorizeUoaRequest } from './uoa-request-authorization.js'
import { admitsUoaSelectedTeam } from './uoa-selected-team-admission.js'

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
  'UOA_AUTHORIZATION_UNAVAILABLE',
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
    projectId?: string
    teamId: string
    userId: string
  },
  deps: { authorizeUoa?: typeof authorizeUoaRequest } = {},
): Promise<ActorContextSwitchResult> => {
  const { currentClaims, organizationId, teamId, userId } = input
  const organization = await prisma.organization.findUnique({
    where: { id: organizationId }, select: { externalOrgId: true },
  })
  if (!organization) throw new ActorContextSwitchError('NOT_A_MEMBER', 'Organization not found')
  const bound = Boolean(organization.externalOrgId)
  const authorization = bound
    ? await (deps.authorizeUoa ?? authorizeUoaRequest)(organization.externalOrgId!, currentClaims.uoaIdentity)
    : null
  if (authorization?.status === 'unavailable') {
    throw new ActorContextSwitchError('UOA_AUTHORIZATION_UNAVAILABLE', 'Unable to verify current access. Retry shortly.')
  }
  if (bound && (!authorization || !await admitsUoaSelectedTeam(prisma, { organizationId, teamId }, authorization))) {
    throw new ActorContextSwitchError('NOT_A_MEMBER', 'Not a current member of this team')
  }

  const orgMember = bound ? null : await prisma.organizationMember.findUnique({
    where: { organizationId_userId: { organizationId, userId } },
  })
  if (!bound && !orgMember) {
    throw new ActorContextSwitchError(
      'NOT_A_MEMBER',
      'Not a member of this organization',
    )
  }
  if (orgMember?.deactivatedAt) {
    throw new ActorContextSwitchError(
      'ACCOUNT_DEACTIVATED',
      'Your access to this organisation has been deactivated',
    )
  }

  // An organisation-wide team admits every active member of its organisation.
  // Entering projects this person into it, so the membership lookups below —
  // and every predicate after the switch — read it like any other team's.
  const organizationWide = bound
    ? await prisma.team.findFirst({ where: { id: teamId, organizationWide: true,
      systemManaged: false, project: { organizationId } } })
    : await enterOrganizationWideTeam(prisma, { organizationId, teamId, userId })
  const initialProject = input.projectId ? null : await prisma.project.findFirst({
    where: { organizationId, deletedAt: null, AND: [projectInTeamWhere(teamId)],
      ...(bound && authorization?.status === 'allowed'
        ? (['owner', 'admin'].includes(authorization.role) ? {} : {
          OR: [{ visibility: 'public' }, { members: { some: { userId } } }],
        }) : { members: { some: { userId } } }) },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { id: true },
  })
  const projectId = input.projectId ?? initialProject?.id
  if (!projectId) throw new ActorContextSwitchError('NOT_A_MEMBER', 'No accessible project in this team')

  const [project, projectMember, team, teamMember, ownership] = await Promise.all([
    prisma.project.findUnique({ where: { id: projectId } }),
    prisma.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } } }),
    prisma.team.findUnique({ where: { id: teamId } }),
    prisma.teamMember.findUnique({ where: { teamId_userId: { teamId, userId } } }),
    resolveTeamProject(prisma, { organizationId, projectId, teamId }),
  ])
  if (
    !project
    || project.deletedAt
    || project.organizationId !== organizationId
    || (!projectMember && !(bound && authorization?.status === 'allowed'
      && (project.visibility === 'public' || ['owner', 'admin'].includes(authorization.role))))
    || !team
    || !ownership
    || (!bound && !teamMember)
  ) {
    throw new ActorContextSwitchError(
      'NOT_A_MEMBER',
      'Not a member of this project/team',
    )
  }

  // UnlikeOtherAI owns membership for a UOA session, so the local rows above
  // are not enough: the session may only land on the team its UOA credential
  // was actually issued for. Anything else needs a fresh sign-in, not a
  // locally minted token.
  // Keyed on what the TARGET is, not on how the caller happens to be signed in.
  //
  // This used to read `if (currentClaims.providerType === 'uoa')`, which made
  // the whole of UOA's ownership conditional on the session type: any session
  // that was not a UOA one fell through to the local membership rows alone —
  // the local copy UOA ownership exists to retire — and could be issued a
  // session for a team UOA never vouched for. Whether such a session is
  // reachable today is beside the point; the rule is about the team.
  //
  // A team with no external ids is a local-mode team and this does not apply,
  // which is what keeps installs with no identity provider working.
  const targetIsUoaBound = bound
  if (targetIsUoaBound || currentClaims.providerType === 'uoa') {
    // A team with no UOA identity at all is a different failure, and telling
    // somebody to sign in again for it sends them through SSO to land back
    // here: there is nothing on the other side to authenticate them into.
    // These rows predate the guard that now refuses to create a local team
    // inside a UOA-bound organisation (`UoaBoundOrganizationError`), so the
    // remedy is to give the team a UOA identity, never to mint a local session
    // for it — that would be exactly the parallel identity path UOA ownership
    // exists to prevent.
    if (!team.externalOrgId || !team.externalTeamId) {
      throw new ActorContextSwitchError(
        'TEAM_NOT_UOA_LINKED',
        'This team is not linked to UnlikeOtherAI, so it cannot be opened. '
        + 'An administrator has to recreate it through UnlikeOtherAI.',
      )
    }

    // Reached by a non-UOA session against a UOA-bound team too: it holds no
    // `uoaIdentity`, so it is refused here rather than issued a local session.
    //
    // An organisation-wide team is the one team a UOA session enters without
    // UOA having issued its credential for it: the team admits everyone in the
    // organisation, so the proof it needs is the organisation, which the
    // session's credential carries. The credential itself stays on the
    // person's own team — the provenance UOA re-checks on every request.
    const enteredByOrganization = organizationWide !== null
      && team.externalOrgId === currentClaims.uoaIdentity?.organizationId
    if (
      !currentClaims.uoaIdentity
      || team.externalOrgId !== currentClaims.uoaIdentity.organizationId
      || (team.externalTeamId !== currentClaims.uoaIdentity.teamId && !enteredByOrganization)
    ) {
      throw new ActorContextSwitchError(
        'SSO_TEAM_REAUTH_REQUIRED',
        'Sign in with UnlikeOtherAI to switch to this team.',
      )
    }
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
    roles: authorization?.status === 'allowed' ? [authorization.role] : [orgMember!.role],
    // A UOA session keeps its sid: the switch stays inside one signed-in
    // session, and its refresh family is keyed by that sid.
    sessionId: currentClaims.providerType === 'uoa' ? currentClaims.sid : undefined,
    teamId,
    uoaIdentity: currentClaims.uoaIdentity,
    userId,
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
