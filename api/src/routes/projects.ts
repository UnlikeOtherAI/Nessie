import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { listLiveTeamPeopleWithNames, type UoaRosterDeps } from '@nessie/team-admin'
import {
  createProjectForUser,
  deleteProject,
  endStandingPoliciesForAuthorInTransaction,
  mapProjectRecord,
  projectCountsInclude,
  ProjectValidationError,
} from '@nessie/team-admin'

import {
  AddMemberBodySchema,
  CreateProjectBodySchema,
  ProjectMemberRecordSchema,
  ProjectMemberParamsSchema,
  ProjectRecordSchema,
  UpdateProjectBodySchema,
} from '../contracts/team.js'
import { canAccessAttachment, isRelinkableAttachment } from '@nessie/dashboard'
import { createApiResponse, parseApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { sendMemberManagementError } from './member-management-errors.js'
import { registerProjectReadRoutes } from './project-reads.js'
import type { RouteDeps } from './types.js'
import { sendUoaAuthorityError } from '../lib/uoa-authority-errors.js'

const toProjectRecord = mapProjectRecord

/**
 * Project membership is Nessie's own: UOA owns organisation and team
 * membership, and has never heard of a project. So a UOA-bound organisation
 * manages a real project's members here, exactly as an unbound one does, and
 * `requireUnboundMembershipManagement` does not gate these routes.
 *
 * One kind of project is not Nessie's: the anchor project `createTeamEnvironment`
 * fabricates for a UOA-bound team (`Team.projectId`). Sign-in writes its
 * `ProjectMember` is removed as a grant for this anchor; the live team binding
 * is its access proof. A local write there would invent membership UOA never
 * granted, so it is refused and the team's membership is changed at UOA.
 */
const projectMembershipSelect = {
  id: true,
  teams: { where: { externalTeamId: { not: null } }, select: { id: true }, take: 1 },
} as const

const isTeamProjectedProject = (project: { teams: { id: string }[] }): boolean =>
  project.teams.length > 0

const sendTeamProjectedRefusal = (reply: Parameters<typeof sendApiError>[0]): void => {
  sendApiError(
    reply,
    409,
    'TEAM_PROJECT_MEMBERSHIP_MANAGED_BY_SSO',
    'This project mirrors a team in UnlikeOtherAI, so its members are that team\'s members. Change the team\'s membership there instead.',
  )
}

export const registerProjectRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
  options: { uoaRoster?: UoaRosterDeps } = {},
): void => {
  const {
    prisma,
    requireActorContext,
    requireProjectModifier,
    resolveMembershipRole,
    MEMBERSHIP_ROLES,
    isProjectAccessibleToActor,
  } = deps

  registerProjectReadRoutes(app, deps)


  app.get('/api/projects/:projectId/members', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { projectId } = request.params as { projectId: string }
    if (!(await isProjectAccessibleToActor(actorContext, projectId))) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    const project = await prisma.project.findFirst({
      where: {
        channelRoot: false,
        deletedAt: null,
        id: projectId,
        organizationId: actorContext.tenant.organizationId,
      },
      include: {
        members: {
          select: { role: true, userId: true },
          orderBy: { createdAt: 'asc' },
        },
      },
    })
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }

    let people: Awaited<ReturnType<typeof listLiveTeamPeopleWithNames>>
    try {
      people = await listLiveTeamPeopleWithNames(prisma, {
        organizationId: actorContext.tenant.organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        userId: actorContext.actor.actorId,
        ...(actorContext.actionContext.uoaIdentity
          ? { uoaIdentity: actorContext.actionContext.uoaIdentity } : {}),
      }, options.uoaRoster)
    } catch (error) {
      if (sendUoaAuthorityError(reply, error)) return reply
      throw error
    }
    const livePeople = new Map(people.map((person) => [person.userId, person]))
    return createApiResponse(parseApiResponse(ProjectMemberRecordSchema.array(), project.members.flatMap((member) => {
      const person = livePeople.get(member.userId)
      return person ? [{
        userId: member.userId,
        displayName: person.displayName,
        email: person.email,
        role: member.role,
      }] : []
    })))
  })

  // Any member of the organisation may create a project. What has to be earned
  // is the placement — the team named in the body — and `createProjectForUser`
  // decides that: a member of that team, or an organisation owner or admin.
  app.post('/api/projects', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const body = parseInput(CreateProjectBodySchema, request.body, reply)
    if (!body) return reply

    // The same function the `project_create` tool calls: the creator's
    // membership row and the default board columns are written in one place.
    let project
    try {
      project = await createProjectForUser(prisma, {
        name: body.name,
        organizationId: actorContext.tenant.organizationId,
        selectedTeamId: selectedTeamIdOf(actorContext.tenant),
        teamId: body.teamId,
        userId: actorContext.actor.actorId,
        ...(actorContext.actionContext.uoaIdentity
          ? { uoaIdentity: actorContext.actionContext.uoaIdentity }
          : {}),
        // Defaulting is `createProjectForUser`'s, not the route's, so the
        // Agent Designer's `project_create` tool lands on the same `public`.
        ...(body.visibility === undefined ? {} : { visibility: body.visibility }),
      })
    } catch (error) {
      if (error instanceof ProjectValidationError) {
        sendApiError(reply, 400, 'NAME_REQUIRED', error.message)
        return reply
      }
      throw error
    }

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'project.created',
      resourceType: 'project',
      resourceId: project.id,
      outcome: 'success',
    })

    return reply.code(201).send(
      createApiResponse(parseApiResponse(ProjectRecordSchema, project)),
    )
  })

  // Every write below takes `requireProjectModifier`: any member of the
  // project, or an organisation owner or admin. Everybody else cannot see the
  // project and gets the same 404 the read gives them.
  app.patch('/api/projects/:projectId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { projectId } = request.params as { projectId: string }
    if (!(await requireProjectModifier(actorContext, projectId, reply))) return reply
    const body = parseInput(UpdateProjectBodySchema, request.body, reply)
    if (!body) return reply

    const project = await prisma.project.findFirst({
      where: {
        channelRoot: false,
        deletedAt: null,
        id: projectId,
        organizationId: actorContext.tenant.organizationId,
      },
      select: {
        id: true,
        name: true,
        teams: { where: { externalTeamId: { not: null } }, select: { id: true }, take: 1 },
      },
    })
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }

    // A UOA team's anchor Project must not become a durable local label
    // fallback. Rename the team in team settings instead.
    if (body.name !== undefined && project.teams.length > 0 && body.name !== project.name) {
      sendApiError(
        reply,
        409,
        'TEAM_NAME_MANAGED_BY_SSO',
        'Rename this team in team settings.',
      )
      return reply
    }

    if (body.avatarAttachmentId) {
      const attachment = await prisma.attachment.findUnique({
        where: { id: body.avatarAttachmentId },
      })
      if (
        !attachment
        || !(await isRelinkableAttachment(prisma, attachment))
        || !(await canAccessAttachment(prisma, attachment, {
          organizationId: actorContext.tenant.organizationId,
          teamId: selectedTeamIdOf(actorContext.tenant),
          userId: actorContext.actor.actorId,
        }))
      ) {
        sendApiError(reply, 404, 'ATTACHMENT_NOT_FOUND', 'Attachment not found')
        return reply
      }
      if (attachment.kind !== 'image') {
        sendApiError(reply, 400, 'INVALID_PROJECT_AVATAR', 'Project photo must be an image')
        return reply
      }
    }

    const avatarIdentity = body.avatarAttachmentId
      ? { avatarAttachmentId: body.avatarAttachmentId, avatarEmoji: null }
      : body.avatarEmoji
        ? { avatarAttachmentId: null, avatarEmoji: body.avatarEmoji }
        : {
            ...(body.avatarAttachmentId === null ? { avatarAttachmentId: null } : {}),
            ...(body.avatarEmoji === null ? { avatarEmoji: null } : {}),
          }

    const updatedProject = await prisma.project.update({
      where: { id: project.id },
      data: {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.description !== undefined ? { description: body.description || null } : {}),
        ...(body.visibility !== undefined ? { visibility: body.visibility } : {}),
        ...avatarIdentity,
      },
      include: projectCountsInclude,
    })

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'project.updated',
      resourceType: 'project',
      resourceId: updatedProject.id,
      outcome: 'success',
    })

    return createApiResponse(parseApiResponse(ProjectRecordSchema, toProjectRecord(updatedProject)))
  })

  app.delete('/api/projects/:projectId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { projectId } = request.params as { projectId: string }
    if (!(await requireProjectModifier(actorContext, projectId, reply))) return reply
    // What deleting a project destroys is owned by `deleteProject`, not by this
    // handler: it enumerates every blocking family in one place and returns one
    // typed refusal per family. The route parses, calls, and maps.
    const result = await deleteProject(prisma, {
      actorUserId: actorContext.actor.actorId,
      organizationId: actorContext.tenant.organizationId,
      projectId,
    })

    if (result.kind === 'not_found') {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return reply
    }
    if (result.kind === 'blocked') {
      // The first family is the code and the message; every family travels in
      // `details` so a person emptying the project is not sent round the loop
      // once per family.
      const primary = result.blocks[0]!
      sendApiError(reply, 409, primary.code, primary.message, undefined, {
        blocks: result.blocks.map((block) => ({
          code: block.code,
          count: block.count,
          message: block.message,
        })),
      })
      return reply
    }
    if (result.kind === 'referenced') {
      sendApiError(
        reply,
        409,
        'PROJECT_NOT_EMPTY',
        'Something in this project still references it. Empty the project and try again.',
      )
      return reply
    }

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'project.deleted',
      resourceType: 'project',
      resourceId: projectId,
      outcome: 'success',
    })

    return createApiResponse({ ok: true })
  })

  app.post('/api/projects/:projectId/members', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { projectId } = request.params as { projectId: string }
    if (!(await requireProjectModifier(actorContext, projectId, reply))) return reply

    // `role` is still accepted and stored, but it grants nothing: every member
    // of a project has the same rights in it (`canModifyProject`).
    const body = parseInput(AddMemberBodySchema, request.body, reply)
    if (!body) return reply

    const role = resolveMembershipRole(body.role)
    if (!role) {
      sendApiError(reply, 400, 'INVALID_ROLE', `role must be one of: ${MEMBERSHIP_ROLES.join(', ')}`)
      return reply
    }

    const project = await prisma.project.findFirst({
      where: {
        channelRoot: false,
        deletedAt: null,
        id: projectId,
        organizationId: actorContext.tenant.organizationId,
      },
      select: projectMembershipSelect,
    })
    if (!project) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Project not found')
      return reply
    }
    if (isTeamProjectedProject(project)) {
      sendTeamProjectedRefusal(reply)
      return reply
    }

    // `userId` is raw request body. Confirm it is an active member of this
    // organisation so a foreign-tenant or deactivated id cannot be written into
    // the membership table.
    const organization = await prisma.organization.findUnique({
      where: { id: actorContext.tenant.organizationId },
      select: { externalOrgId: true },
    })
    let targetIsInScope = false
    if (organization?.externalOrgId) {
      const identity = actorContext.actionContext.uoaIdentity
      if (!identity) {
        sendApiError(reply, 403, 'UOA_SESSION_REQUIRED', 'Sign in with UnlikeOtherAI to verify team access.')
        return reply
      }
      try {
        const people = await listLiveTeamPeopleWithNames(prisma, {
          organizationId: actorContext.tenant.organizationId,
          teamId: selectedTeamIdOf(actorContext.tenant),
          userId: actorContext.actor.actorId,
          uoaIdentity: identity,
        })
        targetIsInScope = people.some((person) => person.userId === body.userId)
      } catch (error) {
        if (sendMemberManagementError(request, reply, error, 'team')) return reply
        throw error
      }
    } else {
      targetIsInScope = await prisma.organizationMember.count({
        where: {
          deactivatedAt: null,
          organizationId: actorContext.tenant.organizationId,
          userId: body.userId,
        },
      }) > 0
    }
    if (!targetIsInScope) {
      sendApiError(reply, 404, 'USER_NOT_FOUND', 'User is not a member of this organization')
      return reply
    }

    await prisma.projectMember.create({
      data: {
        projectId,
        userId: body.userId,
        role,
      },
    })

    return reply.code(201).send(createApiResponse({ ok: true }))
  })

  app.delete('/api/projects/:projectId/members/:userId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(ProjectMemberParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { projectId, userId } = params
    if (!(await requireProjectModifier(actorContext, projectId, reply))) return reply

    const project = await prisma.project.findFirst({
      where: {
        channelRoot: false,
        deletedAt: null,
        id: projectId,
        organizationId: actorContext.tenant.organizationId,
      },
      select: projectMembershipSelect,
    })
    if (!project) {
      sendApiError(reply, 404, 'NOT_FOUND', 'Project not found')
      return reply
    }
    if (isTeamProjectedProject(project)) {
      sendTeamProjectedRefusal(reply)
      return reply
    }

    // Removed from the project, they may no longer edit its boards: any
    // machine access they gave its triggers ends in the same transaction.
    const result = await prisma.$transaction(async (tx) => {
      const removed = await tx.projectMember.deleteMany({ where: { projectId, userId } })
      if (removed.count > 0) {
        await endStandingPoliciesForAuthorInTransaction(tx, {
          actor: { requestId: actorContext.actionContext.requestId, userId: actorContext.actor.actorId },
          organizationId: actorContext.tenant.organizationId,
          userId,
        })
      }
      return removed
    })
    if (result.count === 0) {
      sendApiError(reply, 404, 'MEMBER_NOT_FOUND', 'Project member not found')
      return reply
    }

    return createApiResponse({ ok: true })
  })
}
