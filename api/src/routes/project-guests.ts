import { randomUUID } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  CreateGuestInvitationBodySchema,
  isUoaGuestRole,
  SetGuestProjectsBodySchema,
  UOA_GUEST_ROLE,
  type AuditAction,
  type AuthorizedActionContext,
  type TeamGuest,
  type TeamGuestsResponse,
  type TeamInvitationRecord,
} from '@nessie/schemas'
import { readTeamInterface } from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { projectsInviterMayShare } from '../services/guest-setup.js'
import {
  endGuestAccess,
  forgetUnusedGuestInvitations,
  listShareableProjects,
  readGuestProjects,
  setGuestProjects,
} from '../services/project-guest-access.js'
import {
  createTeamInvitation,
  listTeamInvitations,
  listTeamMembers,
  removeTeamMember,
  resolveLocalUserIdsByUoaSub,
  withUoaRosterSubjectAssertion,
  type UoaRosterDeps,
} from '../services/uoa-org-roster.js'
import { uoaTeamMembershipDirectory } from '../services/uoa-team-memberships.js'
import { requireTeamAdministrator } from './automatic-membership-access.js'
import { sendMemberManagementError } from './member-management-errors.js'
import { requireRosterTeam, TeamTargetSchema, type TargetTeam } from './team-target-query.js'
import type { RouteDeps } from './types.js'

/**
 * Project guests, from the owner's side (docs/standards/project-guests.md):
 * invite someone from outside to chosen projects, see the team's guests and
 * their projects, change those projects, and remove a guest.
 *
 * UnlikeOtherAI sends the invitation, holds the guest standing and decides who
 * may invite a guest (only a team manager may). Nessie keeps which projects an
 * invitation shares, under a reference UOA hands back when the person signs
 * in, and refuses to share a project the inviter could not give away.
 */

const ROSTER_PAGE_LIMIT = 100
// A roster has at most a few pages; a guest list never pages further than this.
const ROSTER_PAGE_CAP = 20

const sendProjectNotShareable = (reply: FastifyReply): FastifyReply => sendApiError(reply, 403,
  'PROJECT_NOT_SHAREABLE', 'You can share only projects you are in, or public ones.')

export const registerProjectGuestRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  rosterDeps: UoaRosterDeps = {},
): void => {
  rosterDeps = { assuranceResolver: deps.uoaAssuranceResolver, ...rosterDeps }
  const { prisma, requireActorContext } = deps

  // The caller and the team on screen, read here without asking UnlikeOtherAI anything.
  const localTarget = async (request: FastifyRequest, reply: FastifyReply): Promise<{
    actorContext: AuthorizedActionContext; team: TargetTeam
  } | null> => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return null
    const query = parseInput(TeamTargetSchema, request.query ?? {}, reply, 'query')
    if (!query) return null
    const team = await requireRosterTeam(deps, actorContext, reply, { teamId: query.team })
    if (!team) return null
    if (await readTeamInterface(prisma, team.teamId) === 'family') {
      sendApiError(reply, 409, 'GUESTS_NOT_AVAILABLE', 'Family teams cannot have project guests.')
      return null
    }
    return { actorContext, team }
  }
  // Proves the caller to UnlikeOtherAI for the calls that follow.
  const withSubject = async (request: FastifyRequest, reply: FastifyReply,
    local: { actorContext: AuthorizedActionContext; team: TargetTeam }) => {
    try {
      const subjectDeps = await withUoaRosterSubjectAssertion(local.team,
        local.actorContext.actionContext.uoaIdentity, rosterDeps)
      return { ...local, subjectDeps }
    } catch (error) {
      if (sendMemberManagementError(request, reply, error, 'team')) return null
      throw error
    }
  }
  const target = async (request: FastifyRequest, reply: FastifyReply) => {
    const local = await localTarget(request, reply)
    return local ? withSubject(request, reply, local) : null
  }
  /**
   * Changing or ending what a guest reaches starts in Nessie, so whether this
   * person manages the team is settled first, by UnlikeOtherAI: a team's owners
   * and admins are often ordinary members of the organisation, and the session
   * carries only the organisation role.
   */
  const managerTarget = async (request: FastifyRequest, reply: FastifyReply) => {
    const local = await localTarget(request, reply)
    if (!local) return null
    return await requireTeamAdministrator(deps, local.actorContext, local.team.teamId, reply, rosterDeps)
      ? local : null
  }

  const audit = (
    actorContext: AuthorizedActionContext,
    team: TargetTeam,
    entry: { action: AuditAction; resourceType: string; resourceId?: string; metadata?: Record<string, unknown> },
  ) => emitAuditEvent(prisma, {
    actorContext,
    action: entry.action,
    metadata: { ...entry.metadata, projectGuest: true, targetTeamId: team.teamId },
    outcome: 'success',
    resourceType: entry.resourceType,
    ...(entry.resourceId ? { resourceId: entry.resourceId } : {}),
  })

  const forgetRoster = (team: TargetTeam): void => {
    deps.uoaIdentityDirectory.invalidateOrganization(team.externalOrgId)
    uoaTeamMembershipDirectory.invalidateOrganization(team.externalOrgId)
  }

  app.post('/api/v1/identity/team/guest-invitations', async (request, reply) => {
    const body = parseInput(CreateGuestInvitationBodySchema, request.body, reply)
    if (!body) return reply
    const local = await localTarget(request, reply)
    if (!local) return reply
    const projectIds = await projectsInviterMayShare(prisma, {
      organizationId: local.actorContext.tenant.organizationId, teamId: local.team.teamId,
      inviterUserId: local.actorContext.actor.actorId, projectIds: body.projectIds,
    })
    if (projectIds.length !== body.projectIds.length) return sendProjectNotShareable(reply)
    const context = await withSubject(request, reply, local)
    if (!context) return reply
    const { actorContext, team, subjectDeps } = context

    // Stored first, under the reference UOA hands back when the guest signs in.
    const reference = randomUUID()
    await prisma.projectGuestInvitation.create({ data: {
      reference, teamId: team.teamId, invitedByUserId: actorContext.actor.actorId, projectIds,
    } })
    let sent = false
    try {
      await createTeamInvitation(team, {
        email: body.email, ...(body.name ? { name: body.name } : {}),
        teamRole: UOA_GUEST_ROLE, clientReference: reference,
      }, subjectDeps)
      const listed: TeamInvitationRecord[] = []
      let cursor: string | undefined
      let seesAll = true
      for (let count = 0; count < ROSTER_PAGE_CAP; count += 1) {
        const page = await listTeamInvitations(team,
          { limit: ROSTER_PAGE_LIMIT, ...(cursor ? { cursor } : {}) }, subjectDeps)
        listed.push(...page.items)
        seesAll &&= page.permissions.viewPendingInvitations
        cursor = page.meta.nextCursor ?? undefined
        if (!cursor) break
      }
      sent = listed.some((invitation) => invitation.clientReference === reference)
      if (seesAll && !cursor) await forgetUnusedGuestInvitations(prisma, { teamId: team.teamId, listed })
    } catch (error) {
      await prisma.projectGuestInvitation.deleteMany({ where: { reference } })
      if (sendMemberManagementError(request, reply, error, 'team')) return reply
      throw error
    }
    forgetRoster(team)
    if (!sent) {
      // UOA sent nothing: this address already belongs to somebody in the team.
      await prisma.projectGuestInvitation.deleteMany({ where: { reference } })
      return sendApiError(reply, 409, 'GUEST_INVITATION_NOT_CREATED',
        'This person is already in this team. Add them to the project from its People settings instead.')
    }
    await audit(actorContext, team, {
      action: 'organization.member_invited', resourceType: 'team_invitation',
      metadata: { scope: 'team', projectIds },
    })
    return createApiResponse({ ok: true })
  })

  app.get('/api/v1/identity/team/guests', async (request, reply) => {
    const context = await target(request, reply)
    if (!context) return reply
    const { actorContext, team, subjectDeps } = context
    try {
      const guests: TeamGuest[] = []
      let cursor: string | undefined
      for (let page = 0; page < ROSTER_PAGE_CAP; page += 1) {
        const roster = await listTeamMembers(team, {
          includeGuests: true, limit: ROSTER_PAGE_LIMIT, ...(cursor ? { cursor } : {}),
        }, subjectDeps)
        for (const member of roster.items) {
          if (!isUoaGuestRole(member.teamRole)) continue
          guests.push({
            uoaSub: member.uoaSub,
            ...(member.displayName ? { displayName: member.displayName } : {}),
            ...(member.email ? { email: member.email } : {}),
            ...(member.status ? { status: member.status } : {}),
            projects: [],
          })
        }
        cursor = roster.meta.nextCursor ?? undefined
        if (!cursor) break
      }
      const organizationId = actorContext.tenant.organizationId
      const localIds = await resolveLocalUserIdsByUoaSub(prisma, organizationId, guests.map((guest) => guest.uoaSub))
      const projects = await readGuestProjects(prisma, { teamId: team.teamId, userIds: [...localIds.values()] })
      const response: TeamGuestsResponse = {
        items: guests.map((guest) => {
          const userId = localIds.get(guest.uoaSub)
          return userId ? { ...guest, userId, projects: projects.get(userId) ?? [] } : guest
        }),
        shareableProjects: await listShareableProjects(prisma, {
          organizationId, teamId: team.teamId, userId: actorContext.actor.actorId,
        }),
      }
      return createApiResponse(response)
    } catch (error) {
      if (sendMemberManagementError(request, reply, error, 'team')) return reply
      throw error
    }
  })

  app.put<{ Params: { userId: string } }>('/api/v1/identity/team/guests/:userId/projects', async (request, reply) => {
    const body = parseInput(SetGuestProjectsBodySchema, request.body, reply)
    if (!body) return reply
    // Changing what a guest reaches is the team managers' call, as inviting one is.
    const context = await managerTarget(request, reply)
    if (!context) return reply
    const { actorContext, team } = context
    const result = await setGuestProjects(prisma, {
      organizationId: actorContext.tenant.organizationId, teamId: team.teamId, guestUserId: request.params.userId,
      actor: { requestId: actorContext.actionContext.requestId, userId: actorContext.actor.actorId },
      projectIds: body.projectIds,
    })
    if (!result.ok && result.reason === 'not_a_guest') {
      return sendApiError(reply, 404, 'GUEST_NOT_FOUND', 'This person is not a guest of this team.')
    }
    if (!result.ok) return sendProjectNotShareable(reply)
    await audit(actorContext, team, {
      action: 'user.updated', resourceType: 'team_member', resourceId: request.params.userId,
      metadata: { projectIds: result.projects.map((project) => project.id) },
    })
    return createApiResponse({ projects: result.projects })
  })

  app.delete<{ Params: { uoaSub: string } }>('/api/v1/identity/team/guests/:uoaSub', async (request, reply) => {
    // Access ends locally before UOA is asked, so only a team manager may start it.
    const managed = await managerTarget(request, reply)
    const context = managed && await withSubject(request, reply, managed)
    if (!context) return reply
    const { actorContext, team, subjectDeps } = context
    const { uoaSub } = request.params
    try {
      const roster = await listTeamMembers(team, { includeGuests: true, subjectIds: [uoaSub] }, subjectDeps)
      if (!roster.items.some((member) => member.uoaSub === uoaSub && isUoaGuestRole(member.teamRole))) {
        return sendApiError(reply, 404, 'GUEST_NOT_FOUND', 'This person is not a guest of this team.')
      }
      // Access ends here first, so it does not wait on UOA's change reaching Nessie.
      const userId = (await resolveLocalUserIdsByUoaSub(prisma, actorContext.tenant.organizationId, [uoaSub]))
        .get(uoaSub)
      if (userId) {
        await endGuestAccess(prisma, {
          organizationId: actorContext.tenant.organizationId, teamId: team.teamId, userId,
          actor: { requestId: actorContext.actionContext.requestId, userId: actorContext.actor.actorId },
        })
      }
      await removeTeamMember(team, uoaSub, subjectDeps)
    } catch (error) {
      if (sendMemberManagementError(request, reply, error, 'team')) return reply
      throw error
    }
    forgetRoster(team)
    await audit(actorContext, team, { action: 'team.member_removed', resourceType: 'team_member', resourceId: uoaSub })
    return createApiResponse({ ok: true })
  })
}
