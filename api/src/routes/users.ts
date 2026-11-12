import { withUoaRosterSubjectAssertion } from '@nessie/team-admin'
import { listSelectedTeamPeople } from '../services/selected-team-people.js'
import { selectedTeamIdOf } from '@nessie/db'
import { isAdminActor } from '@nessie/schemas'

import type { FastifyInstance } from 'fastify'

import { hashPassword } from '../auth/password.js'
import {
  CreateUserBodySchema,
  UpdateUserRoleBodySchema,
  UserRecordSchema,
  type UserRecord,
} from '../contracts/users-presence.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { sendAvatarImage, sendAvatarNotFound } from './avatar-response.js'
import { requireUnboundMembershipManagement } from './membership-mode-gate.js'
import {
  fetchUoaUserAvatar,
  fetchUoaTeamPersonAvatar,
  resolveUoaAvatarSubject,
  UoaAvatarUnavailableError,
} from '../services/uoa-avatar.js'
import { sendLocalMembershipError } from './local-membership-errors.js'
import {
  type UoaIdentityDirectory,
} from '../services/uoa-identity-directory.js'
import {
  createUserForOrganization,
  getOrganizationMembership,
  getOrganizationUserRecord,
  listUsersForOrganization,
  toMemberDirectoryView,
  UoaIdentityMappingError,
} from '../services/users.js'
import {
  setOrganizationMemberDeactivated,
  updateOrganizationMemberRole,
} from '../services/local-organization-membership.js'
import { attemptPersonalAssistantAvatar } from '../services/personal-assistant-avatar.js'
import { ensureSystemAgentsForMember } from '../services/system-agents-bootstrap.js'
import { sendMemberManagementError } from './member-management-errors.js'
import type { RouteDeps } from './types.js'

export const registerUserRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  identityDirectory: UoaIdentityDirectory = deps.uoaIdentityDirectory,
): void => {
  const {
    prisma,
    requireActorContext,
    requireOrgAdmin,
    resolveMembershipRole,
    MEMBERSHIP_ROLES,
  } = deps

  /**
   * The selected team's people directory. Any authenticated member may read it,
   * because every doorway that addresses a person — the DM `+` picker, the
   * sidebar, search, @mentions, project and watcher pickers — is built on it.
   * The response is shaped by the caller's role: an owner or admin receives the
   * management record, everyone else the directory view
   * (`toMemberDirectoryView`), which drops deactivated people and their
   * deactivation timestamp and narrows `channelIds` to channels the viewer
   * shares.
   */
  app.get('/api/users', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const isOrganizationAdmin = isAdminActor(actorContext)
    const shapeForActor = (users: UserRecord[]): UserRecord[] =>
      isOrganizationAdmin ? users : toMemberDirectoryView(users, actorContext.actor.actorId)

    const organizationId = actorContext.tenant.organizationId
    const organization = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { externalOrgId: true },
    })
    if (organization?.externalOrgId) {
      const identity = actorContext.actionContext.uoaIdentity
      if (!identity) {
        sendApiError(
          reply,
          403,
          'UOA_SESSION_REQUIRED',
          'UnlikeOtherAI could not verify your session. Sign in again and select this team.',
        )
        return reply
      }
      try {
        const users = await listSelectedTeamPeople(prisma,{organizationId,
          teamId:selectedTeamIdOf(actorContext.tenant),identity},identityDirectory)
        return createApiResponse(UserRecordSchema.array().parse(shapeForActor(users)))
      } catch (error) {
        if (error instanceof UoaIdentityMappingError) {
          request.log.error({ err: error, organizationId }, 'uoa identity mapping incomplete')
          sendApiError(
            reply,
            409,
            'UOA_IDENTITY_MAPPING_REQUIRED',
            'This organisation has legacy people without a stable UnlikeOtherAI subject. '
              + 'Run the identity migration audit before using this directory.',
          )
          return reply
        }
        if (sendMemberManagementError(request, reply, error, 'organization')) return reply
        throw error
      }
    }

    const users = await listUsersForOrganization(prisma, organizationId, selectedTeamIdOf(actorContext.tenant))
    return createApiResponse(UserRecordSchema.array().parse(shapeForActor(users)))
  })

  app.post('/api/users', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    // Creating a human here also mints a local password credential, which only
    // an organisation no identity provider binds may own. Inside a UOA-bound
    // organisation UOA is the authority for who exists: people arrive through
    // SSO or an invitation. The predicate is the tenant's binding rather than
    // the deployment mode, for the reason in `membership-mode-gate.ts`
    // (2026-09-05 review, FO2-2).
    const organization = await prisma.organization.findUnique({
      where: { id: actorContext.tenant.organizationId },
      select: { externalOrgId: true },
    })
    if (organization?.externalOrgId) {
      sendApiError(
        reply,
        403,
        'LOCAL_USER_CREATION_DISABLED',
        'Local accounts are disabled in this organisation. Members join through SSO or an invitation.',
      )
      return reply
    }

    const body = parseInput(CreateUserBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    const role = resolveMembershipRole(body.role)
    if (!role) {
      sendApiError(reply, 400, 'INVALID_ROLE', `role must be one of: ${MEMBERSHIP_ROLES.join(', ')}`)
      return reply
    }

    if (role === 'owner') {
      sendApiError(reply, 400, 'OWNER_ROLE_RESERVED', 'Ownership changes only through handover.')
      return reply
    }

    // Where the new member lands has to come from the caller's own session. The
    // fixed-UUID fallbacks that used to stand in here were the same literal for
    // every tenant, so a session with no project/team context wrote membership
    // rows pointing at another organisation's ids (2026-09-05 review, FO1-9);
    // `docs/architecture.md` forbids sentinel values for exactly this.
    const projectId = actorContext.tenant.projectId
    const teamId = actorContext.tenant.teamId ?? actorContext.actionContext.teamId
    if (!projectId || !teamId) {
      sendApiError(
        reply,
        400,
        'TEAM_CONTEXT_REQUIRED',
        'A project and team context is required to create a member.',
      )
      return reply
    }

    try {
      const passwordHash = await hashPassword(body.password)
      const user = await createUserForOrganization(prisma, {
        channelIds: body.channelIds,
        displayName: body.displayName,
        email: body.email,
        organizationId: actorContext.tenant.organizationId,
        passwordHash,
        projectId,
        role,
        teamId,
      })

      await ensureSystemAgentsForMember(
        prisma,
        { organizationId: actorContext.tenant.organizationId, teamId, userId: user.id },
        (error) => request.log.error({ err: error }, 'global_agent_bootstrap_failed'),
      )
      await attemptPersonalAssistantAvatar({
        actorContext,
        config: deps.config.model,
        fileService: deps.fileService,
        ledgerIdentity: deps.ledgerIdentity,
        modelClient: deps.sharedModelClient,
        organizationId: actorContext.tenant.organizationId,
        prisma,
      })

      return reply.code(201).send(createApiResponse(UserRecordSchema.parse(user)))
    } catch (error) {
      if (error instanceof Error && error.message === 'CHANNEL_NOT_IN_TEAM') {
        sendApiError(reply, 400, 'CHANNEL_NOT_IN_TEAM', 'Select channels in the current team.')
        return reply
      }
      if (error instanceof Error && error.message === 'USER_ALREADY_EXISTS') {
        sendApiError(reply, 409, 'USER_ALREADY_EXISTS', 'A user with that email already exists')
        return reply
      }
      throw error
    }
  })

  app.patch('/api/users/:userId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply
    if (!await requireUnboundMembershipManagement(prisma, reply, {
      organizationId: actorContext.tenant.organizationId,
    })) return reply

    const body = parseInput(UpdateUserRoleBodySchema, request.body, reply)
    if (!body) return reply
    const role = resolveMembershipRole(body.role)
    if (!role) {
      sendApiError(reply, 400, 'INVALID_ROLE', `role must be one of: ${MEMBERSHIP_ROLES.join(', ')}`)
      return reply
    }

    const { userId } = request.params as { userId: string }
    const organizationId = actorContext.tenant.organizationId

    // No actor may rewrite their own role in a single call (a stale owner token
    // must not be able to re-grant or change its own membership).
    if (userId === actorContext.actor.actorId) {
      sendApiError(reply, 400, 'CANNOT_CHANGE_OWN_ROLE', 'You cannot change your own role')
      return reply
    }

    const membership = await getOrganizationMembership(prisma, organizationId, userId)
    if (!membership) {
      sendApiError(reply, 404, 'MEMBER_NOT_FOUND', 'No such member in this organisation')
      return reply
    }

    try {
      await updateOrganizationMemberRole(prisma, {
        actorUserId: actorContext.actor.actorId, organizationId, userId, role,
      })
    } catch (error) {
      if (sendLocalMembershipError(reply, error)) return reply
      throw error
    }
    const updated = await getOrganizationUserRecord(
      prisma, organizationId, userId, selectedTeamIdOf(actorContext.tenant),
    )
    return createApiResponse(UserRecordSchema.parse(updated))
  })

  app.post('/api/users/:userId/deactivate', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply
    if (!await requireUnboundMembershipManagement(prisma, reply, {
      organizationId: actorContext.tenant.organizationId,
    })) return reply

    const { userId } = request.params as { userId: string }
    const organizationId = actorContext.tenant.organizationId

    if (userId === actorContext.actor.actorId) {
      sendApiError(reply, 400, 'CANNOT_DEACTIVATE_SELF', 'You cannot deactivate your own membership')
      return reply
    }

    const membership = await getOrganizationMembership(prisma, organizationId, userId)
    if (!membership) {
      sendApiError(reply, 404, 'MEMBER_NOT_FOUND', 'No such member in this organisation')
      return reply
    }

    try {
      await setOrganizationMemberDeactivated(prisma, {
        actorUserId: actorContext.actor.actorId,
        deactivated: true,
        organizationId,
        requestId: actorContext.actionContext.requestId,
        userId,
      })
    } catch (error) {
      if (sendLocalMembershipError(reply, error)) return reply
      throw error
    }
    const updated = await getOrganizationUserRecord(
      prisma, organizationId, userId, selectedTeamIdOf(actorContext.tenant),
    )
    return createApiResponse(UserRecordSchema.parse(updated))
  })

  app.post('/api/users/:userId/reactivate', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (!requireOrgAdmin(actorContext, reply)) return reply
    if (!await requireUnboundMembershipManagement(prisma, reply, {
      organizationId: actorContext.tenant.organizationId,
    })) return reply

    const { userId } = request.params as { userId: string }
    const organizationId = actorContext.tenant.organizationId
    const membership = await getOrganizationMembership(prisma, organizationId, userId)
    if (!membership) {
      sendApiError(reply, 404, 'MEMBER_NOT_FOUND', 'No such member in this organisation')
      return reply
    }

    await setOrganizationMemberDeactivated(prisma, {
      actorUserId: actorContext.actor.actorId,
      deactivated: false,
      organizationId,
      requestId: actorContext.actionContext.requestId,
      userId,
    })
    const updated = await getOrganizationUserRecord(
      prisma, organizationId, userId, selectedTeamIdOf(actorContext.tenant),
    )
    return createApiResponse(UserRecordSchema.parse(updated))
  })

  /**
   * Relay a member's UnlikeOtherAuthenticator avatar. UOA's avatar endpoint is
   * authenticated with a server-side domain-hash secret, so the browser cannot
   * fetch it directly; the API resolves the caller-visible UOA subject and
   * streams the bytes back.
   *
   * Any authenticated actor may read any avatar in their own organization —
   * avatars render everywhere, and the `ProductAccountLink` lookup is already
   * organization-scoped. A user who never linked (or a deployment with no UOA)
   * is a 404, which the client treats as "no such source" and falls through to
   * its provider/Gravatar/initials chain.
   */
  app.get('/api/users/:userId/avatar', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const { userId } = request.params as { userId: string }
    const uoaSub = await resolveUoaAvatarSubject(prisma, {
      organizationId: actorContext.tenant.organizationId,
      userId,
    })

    let image = null
    try {
      const identity = actorContext.actionContext.uoaIdentity
      if (identity) {
        const selectedTeamId = selectedTeamIdOf(actorContext.tenant)
        const team = await prisma.team.findFirst({ where: { id: selectedTeamId,
          project: { organizationId: actorContext.tenant.organizationId } },
        select: { externalOrgId: true, externalTeamId: true } })
        const person = await prisma.user.findUnique({ where: { id: userId }, select: { uoaSub: true } })
        if (team?.externalOrgId && team.externalTeamId && person?.uoaSub
          && identity.organizationId === team.externalOrgId && identity.teamId === team.externalTeamId) {
          const target = { externalOrgId: team.externalOrgId, externalTeamId: team.externalTeamId }
          image = await fetchUoaTeamPersonAvatar({ ...target, subject: person.uoaSub },
            await withUoaRosterSubjectAssertion(target, identity, { assuranceResolver: deps.uoaAssuranceResolver }))
        }
      } else {
        image = uoaSub ? await fetchUoaUserAvatar(uoaSub) : null
      }
    } catch (error) {
      if (sendMemberManagementError(request, reply, error, 'team')) return reply
      if (error instanceof UoaAvatarUnavailableError) {
        request.log.warn({ err: error, userId }, 'uoa avatar relay failed')
        sendApiError(
          reply,
          502,
          'UOA_AVATAR_UNAVAILABLE',
          'The UnlikeOtherAI avatar service is temporarily unavailable',
        )
        return reply
      }
      throw error
    }

    if (!image) {
      return sendAvatarNotFound(reply, 'This user has no UnlikeOtherAI avatar')
    }
    return sendAvatarImage(reply, image)
  })
}
