import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import { parseProjectId } from '@nessie/schemas'
import { resolveLiveEntitlements } from '@nessie/runtime'
import { publishDirectoryChange } from '../realtime/publish-invalidation.js'
import {
  createProjectForUser,
  deleteProject,
  endStandingPoliciesForAuthorInTransaction,
  mapProjectRecord,
  ProjectAbbreviationTakenError,
  ProjectValidationError,
  readSupervisedMemberIds,
  updateProjectFields,
} from '@nessie/team-admin'

import {
  CreateProjectBodySchema,
  MembershipInputSchema,
  ProjectRecordSchema,
  UpdateProjectBodySchema,
} from '../contracts/team.js'
import { canAccessAttachment, isRelinkableAttachment } from '@nessie/dashboard'
import { acknowledge, createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { withProjectSharedTeams } from '../services/project-shared-teams.js'
import { requestUoaReadOf } from '../services/request-uoa-read.js'
import { listSelectedTeamPeople } from '../services/selected-team-people.js'
import { registerProjectArchiveRoutes } from './project-archive.js'
import { registerProjectAutonomousDriveRoutes } from './project-autonomous-drive.js'
import { registerProjectQualityReadinessRoutes } from './project-quality-readiness.js'
import { registerProjectReadRoutes } from './project-reads.js'
import type { RouteDeps } from './types.js'

const toProjectRecord = mapProjectRecord

/**
 * Project membership is Nessie's own: UOA owns organisation and team
 * membership, and has never heard of a project. So a UOA-bound organisation
 * manages a real project's members here, exactly as an unbound one does, and
 * `requireUnboundMembershipManagement` does not gate these routes.
 *
 * One kind of project is not Nessie's: the anchor project `createTeamEnvironment`
 * fabricates for a UOA-bound team (`Team.projectId`). Sign-in writes its
 * `ProjectMember` rows from the verified team membership
 * (`ensureTeamMemberships`), re-projects their role (`projectUoaRoles`) and
 * removes them when UOA withdraws the team (`reconcileUoaMembershipProjection`).
 * A local write there would fight that projection — a removal undone at the next
 * login, an addition surviving as a second authority UOA never granted — so it
 * is refused, and the team's membership is the place to change it.
 */
const projectMembershipSelect = {
  id: true,
  teams: { where: { externalTeamId: { not: null } }, select: { id: true }, take: 1 },
} as const

const isTeamProjectedProject = (project: { teams: { id: string }[] }): boolean =>
  project.teams.length > 0

const sendAbbreviationTaken = (reply: Parameters<typeof sendApiError>[0], error: ProjectAbbreviationTakenError) =>
  sendApiError(reply, 409, 'PROJECT_ABBREVIATION_TAKEN', error.message, 'abbreviation')

/** A refused body whose only fault is the abbreviation says so by its own code, so a form can word it. */
const onlyAbbreviationRefused = (error: { issues: { path: PropertyKey[] }[] }): boolean =>
  error.issues.length > 0 && error.issues.every((issue) => issue.path[0] === 'abbreviation')

const sendAbbreviationInvalid = (reply: Parameters<typeof sendApiError>[0], message: string) =>
  sendApiError(reply, 400, 'PROJECT_ABBREVIATION_INVALID', message, 'abbreviation')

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
): void => {
  const {
    prisma,
    requireActorContext,
    requireProjectModifier,
    resolveMembershipRole,
    MEMBERSHIP_ROLES,
  } = deps

  registerProjectReadRoutes(app, deps)
  registerProjectArchiveRoutes(app, deps)
  registerProjectAutonomousDriveRoutes(app, deps)
  registerProjectQualityReadinessRoutes(app, deps)

  const isEligibleProjectMember = async (
    actorContext: NonNullable<ReturnType<typeof requireActorContext>>,
    userId: string,
  ): Promise<boolean> => {
    const organizationId = actorContext.tenant.organizationId
    const organization = await prisma.organization.findUnique({
      where: { id: organizationId },
      select: { externalOrgId: true },
    })
    if (organization?.externalOrgId) {
      const people = await listSelectedTeamPeople(prisma, {
        identity: actorContext.actionContext.uoaIdentity,
        organizationId,
        teamId: selectedTeamIdOf(actorContext.tenant),
      }, deps.uoaIdentityDirectory)
      return people.some((person) => person.id === userId && !person.deactivatedAt)
    }
    const count = await prisma.organizationMember.count({
      where: { deactivatedAt: null, organizationId, userId },
    })
    return count > 0
  }


  // Creating a project requires access at the team level. The shared
  // `createProjectForUser` checks placement for both the API and agent tools.
  app.post('/api/v1/tasks/projects', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const body = CreateProjectBodySchema.safeParse(request.body)
    if (!body.success && onlyAbbreviationRefused(body.error)) {
      sendAbbreviationInvalid(reply, body.error.issues[0]!.message)
      return reply
    }
    if (!body.success) {
      sendApiError(reply, 400, 'PROJECT_TEAM_REQUIRED', 'A project name and an existing team are required')
      return reply
    }

    // The same function the `project_create` tool calls: the creator's
    // membership row and the default board columns are written in one place.
    // A bound organisation keeps no local membership rows: UnlikeOtherAI's
    // live answer is who may create here (`createProjectForUser`).
    const liveEntitlements = () => resolveLiveEntitlements(prisma, {
      organizationId: actorContext.tenant.organizationId,
      userId: actorContext.actor.actorId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      uoaReadScope: requestUoaReadOf(actorContext),
    }, deps.uoaReadDeps)
    let project
    try {
      project = await createProjectForUser(prisma, {
        resolveLiveEntitlements: liveEntitlements,
        name: body.data.name,
        organizationId: actorContext.tenant.organizationId,
        selectedTeamId: selectedTeamIdOf(actorContext.tenant),
        teamId: body.data.teamId,
        userId: actorContext.actor.actorId,
        // Defaulting is `createProjectForUser`'s, not the route's, so the
        // Agent Designer's `project_create` tool lands on the same `public`.
        ...(body.data.visibility === undefined ? {} : { visibility: body.data.visibility }),
        ...(body.data.abbreviation === undefined ? {} : { abbreviation: body.data.abbreviation }),
      })
    } catch (error) {
      if (error instanceof ProjectValidationError) {
        sendApiError(reply, 400, 'NAME_REQUIRED', error.message)
        return reply
      }
      if (error instanceof ProjectAbbreviationTakenError) {
        sendAbbreviationTaken(reply, error)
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

    publishDirectoryChange(deps.realtimeHub, actorContext, { kind: 'project', id: parseProjectId(project.id) })
    return reply.code(201).send(
      createApiResponse(ProjectRecordSchema.parse(project)),
    )
  })

  // Every write below takes `requireProjectModifier`: any member of the
  // project, or an organisation owner or admin. Everybody else cannot see the
  // project and gets the same 404 the read gives them.
  app.patch('/api/v1/tasks/projects/:projectId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { projectId } = routeParams(request.params, 'projectId')
    if (!(await requireProjectModifier(actorContext, projectId, reply))) return reply
    const checked = UpdateProjectBodySchema.safeParse(request.body)
    if (!checked.success && onlyAbbreviationRefused(checked.error)) {
      sendAbbreviationInvalid(reply, checked.error.issues[0]!.message)
      return reply
    }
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
      },
    })
    if (!project) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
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
      sourceActor: actorContext,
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

    let updatedProject
    try {
      updatedProject = await updateProjectFields(prisma, project.id, {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.abbreviation !== undefined ? { abbreviation: body.abbreviation } : {}),
        ...(body.description !== undefined ? { description: body.description || null } : {}),
        ...(body.visibility !== undefined ? { visibility: body.visibility } : {}),
        ...avatarIdentity,
      })
    } catch (error) {
      if (error instanceof ProjectAbbreviationTakenError) {
        sendAbbreviationTaken(reply, error)
        return reply
      }
      throw error
    }

    await emitAuditEvent(prisma, {
      actorContext,
      action: 'project.updated',
      resourceType: 'project',
      resourceId: updatedProject.id,
      outcome: 'success',
    })

    const [record] = await withProjectSharedTeams(prisma, {
      teamId: selectedTeamIdOf(actorContext.tenant), userId: actorContext.actor.actorId,
    }, [toProjectRecord(updatedProject)])
    publishDirectoryChange(deps.realtimeHub, actorContext, { kind: 'project', id: parseProjectId(updatedProject.id) })
    return createApiResponse(ProjectRecordSchema.parse(record))
  })

  app.delete('/api/v1/tasks/projects/:projectId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply

    const { projectId } = routeParams(request.params, 'projectId')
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

    return acknowledge()
  })

  app.post('/api/v1/tasks/projects/:projectId/members', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { projectId } = routeParams(request.params, 'projectId')
    if (!(await requireProjectModifier(actorContext, projectId, reply))) return reply

    // `role` is still accepted and stored, but it grants nothing: every member
    // of a project has the same rights in it (`canModifyProject`).
    const body = MembershipInputSchema.parse(request.body)
    if (!body?.userId) {
      sendApiError(reply, 400, 'USER_ID_REQUIRED', 'userId is required')
      return reply
    }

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
      select: { ...projectMembershipSelect, teamId: true, visibility: true },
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
    // the membership table. In a UOA-bound organisation UOA owns that
    // membership: someone who has not signed in to Nessie yet has a principal
    // reference but no local `OrganizationMember` row, so the check is the
    // same current team directory the people picker offers.
    if (!(await isEligibleProjectMember(actorContext, body.userId))) {
      sendApiError(reply, 404, 'USER_NOT_FOUND', 'User is not a member of this organization')
      return reply
    }

    // A protected project is read in full only by its members and the
    // organisation's owners and admins (the admin-only project behind a
    // family's Safe is one). A supervised member is never made one of its
    // members (docs/standards/member-supervision.md): a structural fact of
    // the project's team, whoever asks.
    const supervisionTeamId = project.teamId ?? selectedTeamIdOf(actorContext.tenant)
    if (project.visibility === 'protected' && supervisionTeamId && (await readSupervisedMemberIds(prisma, {
      organizationId: actorContext.tenant.organizationId, teamId: supervisionTeamId, userIds: [body.userId],
    })).has(body.userId)) {
      sendApiError(reply, 403, 'SUPERVISED_MEMBER_PROTECTED_PROJECT',
        'A supervised member cannot be added to a protected project.')
      return reply
    }

    await prisma.projectMember.create({
      data: {
        projectId,
        userId: body.userId,
        role,
      },
    })

    return reply.code(201).send(acknowledge())
  })

  app.delete('/api/v1/tasks/projects/:projectId/members/:userId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { projectId, userId } = routeParams(request.params, 'projectId', 'userId')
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

    return acknowledge()
  })
}
