import type { FastifyInstance } from 'fastify';
import { KnowledgeSpaceMemberAuthorityError, type KnowledgeSpaceMemberValidator, type KnowledgeSpaceRecord } from '@nessie/knowledge';
import type { Prisma } from '@prisma/client';
import { consumePreparedLiveTeamPeople, prepareLiveTeamPeopleWithNames } from '@nessie/team-admin';
import { CreateKnowledgeSpaceBodySchema, KnowledgeListQuerySchema, UpdateKnowledgeSpaceBodySchema } from '../contracts/knowledge-base.js';
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js';
import { sendPreparedLiveTeamPeopleError, sendUoaAuthorityError } from '../lib/uoa-authority-errors.js';
import { emitAuditEvent } from '../services/audit.js';
import { attachSpaceEnvelope, canViewerReachProject, canManageKnowledgeSpaceAccess, createKnowledgeAccess, requireKnowledgePolicy, requireProjectId, requestIds, toKnowledgePaginationMeta, type KnowledgeRouteDeps } from './knowledge-base-access.js';
import { sendKnowledgeMutationError } from './knowledge-base-errors.js';

export const registerKnowledgeSpaceRoutes = (
  app: FastifyInstance, deps: KnowledgeRouteDeps,
  access: ReturnType<typeof createKnowledgeAccess>,
): void => {
  const { prisma, requireActorContext } = deps
  const { provider, buildViewer, accessSpace } = access

  const prepareMemberValidator = async (
    actorContext: import('@nessie/schemas').AuthorizedActionContext,
    teamId: string | null,
    memberUserIds: readonly string[] | undefined,
  ): Promise<KnowledgeSpaceMemberValidator | undefined> => {
    if (!memberUserIds?.length) return undefined
    const organizationId = actorContext.tenant.organizationId
    const organization = await prisma.organization.findUnique({
      where: { id: organizationId }, select: { externalOrgId: true },
    })
    if (!organization?.externalOrgId) return undefined
    const userId = actorContext.actionContext.effectiveUserId
      ?? (actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : null)
    const uoaIdentity = actorContext.actionContext.uoaIdentity
    if (!teamId || !userId || !uoaIdentity) throw new KnowledgeSpaceMemberAuthorityError('required')
    const receipt = await prepareLiveTeamPeopleWithNames(prisma, {
      organizationId, teamId, userId, uoaIdentity,
    })
    return Object.freeze({
      validateInTransaction: async (
        tx: Prisma.TransactionClient,
        input: { organizationId: string; teamId: string; memberUserIds: readonly string[] },
      ) => {
        const people = await consumePreparedLiveTeamPeople(tx, receipt, {
          organizationId: input.organizationId, teamId: input.teamId, userId, uoaIdentity,
        })
        const activeIds = new Set(people.map(({ userId: id }) => id))
        if (input.memberUserIds.some((id) => !activeIds.has(id))) {
          throw new KnowledgeSpaceMemberAuthorityError('denied')
        }
      },
    })
  }

  const sendMemberMutationError = (
    reply: Parameters<typeof sendApiError>[0],
    error: unknown,
  ): boolean => {
    if (error instanceof KnowledgeSpaceMemberAuthorityError) {
      sendApiError(reply, error.code === 'denied' ? 403 : 503,
        error.code === 'denied' ? 'KNOWLEDGE_SPACE_MEMBER_DENIED' : 'UOA_DIRECTORY_UNAVAILABLE',
        error.code === 'denied'
          ? 'One or more selected people are no longer members of this team.'
          : 'Current team membership could not be checked. Try again shortly.')
      return true
    }
    if (sendPreparedLiveTeamPeopleError(reply, error, {
      missingCode: 'KNOWLEDGE_SPACE_NOT_FOUND', missingMessage: 'Space or team not found',
      staleCode: 'KNOWLEDGE_SPACE_MEMBER_AUTHORITY_CHANGED',
      staleMessage: 'Team membership changed while the space was being updated. Try again.',
    })) return true
    return sendUoaAuthorityError(reply, error)
  }

  app.get('/api/knowledge-base/spaces', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(KnowledgeListQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const decision = await requireKnowledgePolicy(
      deps,
      actorContext,
      reply,
      'knowledge_space',
      'view',
    )
    if (!decision) return reply
    const viewer = await buildViewer(actorContext)
    // Org-wide by default, narrowed only when the caller explicitly asks for a
    // project. The session's `proj` claim is just the caller's oldest project
    // membership (session-issuers.ts) — falling back to it here silently hid
    // spaces the caller is fully entitled to read: org-visibility spaces filed
    // in a sibling project, their own personal "My Docs" when it was
    // provisioned under a different project, and any project's "Project
    // Documents" they belong to. Worse, the admin reads an empty list as "first
    // visit" and seeds a fresh "General" space, so the narrowing manufactured
    // duplicate spaces. What the caller may see is `canReadSpace`'s decision,
    // applied inside listSpaces — never the session's incidental project.
    const result = await provider.listSpaces({
      organizationId: actorContext.tenant.organizationId,
      projectId: query.projectId,
      cursor: query.cursor,
      direction: query.direction,
      includePersonal: query.includePersonal === 'true',
      limit: query.limit,
      viewer,
    })
    // The provider counts against the same readable-space predicate it applies
    // before pagination, so the shared admin pager can name an honest page
    // count without leaking unreadable spaces.
    return createApiResponse(
      result.data.map((space) => attachSpaceEnvelope(space, decision, viewer, actorContext)),
      toKnowledgePaginationMeta(result.meta),
    )
  })

  app.post('/api/knowledge-base/spaces', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(CreateKnowledgeSpaceBodySchema, request.body, reply)
    if (!body) return reply
    const projectId = requireProjectId(actorContext, body.projectId, reply)
    if (!projectId) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_space', 'create')
    if (!decision) return reply
    const viewer = await buildViewer(actorContext)
    // The org-wide knowledge_space:create grant is evaluated against the caller's
    // own session project, so without this check a user (or agent) could pass any
    // sibling project's id in the body and plant a writable space there. Human
    // actors may only create in a project they belong to; agents may only create
    // in a project reached via one of their channel bindings; services keep bypass.
    const project = await prisma.project.findFirst({
      where: { id: projectId, organizationId: actorContext.tenant.organizationId, deletedAt: null },
      select: { id: true, teamId: true },
    })
    if (!project || !canViewerReachProject(viewer, projectId)) {
      sendApiError(
        reply,
        403,
        'POLICY_DENIED',
        'Cannot create a knowledge space in a project you do not belong to',
      )
      return reply
    }
    let space: KnowledgeSpaceRecord
    try {
      const memberValidator = await prepareMemberValidator(actorContext, project.teamId, body.memberUserIds)
      space = await provider.createSpace({
        ...body,
        organizationId: actorContext.tenant.organizationId,
        projectId,
        createdBy: actorContext.actor.actorId,
      }, memberValidator)
    } catch (error) {
      if (sendMemberMutationError(reply, error)) return reply
      return sendKnowledgeMutationError(request, reply, error, {
        code: 'KNOWLEDGE_SPACE_INVALID',
        message: 'Knowledge space could not be created',
        statusCode: 400,
      })
    }
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'kb.space.created',
      resourceType: 'knowledge_space',
      resourceId: space.id,
      outcome: 'success',
      metadata: { name: space.name },
      ...requestIds(request),
    })
    return reply.code(201).send(
      createApiResponse(attachSpaceEnvelope(space, decision, viewer, actorContext)),
    )
  })

  app.get('/api/knowledge-base/spaces/:spaceId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_space', 'view')
    if (!decision) return reply
    const { spaceId } = request.params as { spaceId: string }
    const viewer = await buildViewer(actorContext)
    const space = await accessSpace(actorContext, spaceId, viewer, 'read', reply)
    if (!space) return reply
    return createApiResponse(attachSpaceEnvelope(space, decision, viewer, actorContext))
  })

  app.patch('/api/knowledge-base/spaces/:spaceId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(UpdateKnowledgeSpaceBodySchema, request.body, reply)
    if (!body) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_space', 'edit')
    if (!decision) return reply
    const { spaceId } = request.params as { spaceId: string }
    const viewer = await buildViewer(actorContext)
    const changesAccess = body.writeRestricted !== undefined
      || body.memberUserIds !== undefined
      || body.memberAgentIds !== undefined
      || body.visibility !== undefined
      || body.sensitivityTier !== undefined
    // Access administrators must be able to reverse writeRestricted even when
    // it has removed their ordinary content-write permission. Read remains the
    // floor: no administrator may configure a space they cannot discover.
    const currentSpace = await accessSpace(
      actorContext,
      spaceId,
      viewer,
      changesAccess ? 'read' : 'write',
      reply,
    )
    if (!currentSpace) return reply
    if (changesAccess && !canManageKnowledgeSpaceAccess(currentSpace, actorContext, viewer)) {
      sendApiError(
        reply,
        403,
        'POLICY_DENIED',
        'Knowledge base access denied: SPACE_ADMIN_REQUIRED',
      )
      return reply
    }
    let space: KnowledgeSpaceRecord | null
    try {
      const project = await prisma.project.findFirst({
        where: { id: currentSpace.projectId, organizationId: actorContext.tenant.organizationId },
        select: { teamId: true },
      })
      const owningTeamId = currentSpace.teamId ?? project?.teamId ?? null
      const memberValidator = await prepareMemberValidator(actorContext, owningTeamId, body.memberUserIds)
      space = await provider.updateSpace(actorContext.tenant.organizationId, spaceId, body, memberValidator)
    } catch (error) {
      if (sendMemberMutationError(reply, error)) return reply
      return sendKnowledgeMutationError(request, reply, error, {
        code: 'KNOWLEDGE_SPACE_INVALID',
        message: 'Knowledge space could not be updated',
        statusCode: 400,
      })
    }
    if (!space) return sendApiError(reply, 404, 'KNOWLEDGE_SPACE_NOT_FOUND', 'Space not found')
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'kb.space.updated',
      resourceType: 'knowledge_space',
      resourceId: space.id,
      outcome: 'success',
      ...requestIds(request),
    })
    return createApiResponse(attachSpaceEnvelope(space, decision, viewer, actorContext))
  })

  app.delete('/api/knowledge-base/spaces/:spaceId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_space', 'edit')
    if (!decision) return reply
    const { spaceId } = request.params as { spaceId: string }
    const viewer = await buildViewer(actorContext)
    if (!(await accessSpace(actorContext, spaceId, viewer, 'write', reply))) return reply
    const requiredHome = await prisma.knowledgeSpace.findFirst({
      where: { id: spaceId, organizationId: actorContext.tenant.organizationId },
      select: { ownerAgentId: true },
    })
    if (requiredHome?.ownerAgentId) {
      return sendApiError(
        reply,
        409,
        'AGENT_DOCUMENT_HOME_REQUIRED',
        'An agent document home cannot be archived',
      )
    }
    const space = await provider.archiveSpace(actorContext.tenant.organizationId, spaceId)
    if (!space) return sendApiError(reply, 404, 'KNOWLEDGE_SPACE_NOT_FOUND', 'Space not found')
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'kb.space.archived',
      resourceType: 'knowledge_space',
      resourceId: space.id,
      outcome: 'success',
      ...requestIds(request),
    })
    return createApiResponse(attachSpaceEnvelope(space, decision, viewer, actorContext))
  })

}
