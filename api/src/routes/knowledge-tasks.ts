import { canViewerReachProject } from '../services/knowledge-document-policy.js'
import { routeParams } from '../lib/request-input.js'
import type { PrismaClient } from '@prisma/client'
import type { FastifyReply, FastifyRequest, FastifyInstance } from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { attributionFromActorContext } from '@nessie/runtime'
import {
  createSpreadsheetPage,
  ensureMyDocsSpace,
  ensureProjectDocumentsSpace,
  mapPage,
  pageInclude,
  ProjectDocumentsUnavailableError,
  readableKnowledgePageVersionsWhere,
  type KnowledgePageRecord,
} from '@nessie/knowledge'
import {
  CreateTaskDocumentBodySchema,
  MyDocsSpaceResponseSchema,
} from '../contracts/knowledge-base.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
import { sendFileServiceError } from './uploads.js'
import {
  actorAuthorType,
  attachPageEnvelope,
  createKnowledgeAccess,
  requireKnowledgePolicy,
  requireProjectId,
  requestIds,
  type KnowledgeRouteDeps,
} from './knowledge-base-access.js'
import { sendKnowledgeMutationError } from './knowledge-base-errors.js'
import { registerTaskDocumentLinkRoutes } from './task-document-links.js'
import { createSpreadsheetRouteContext, sendSpreadsheetError, type SpreadsheetRouteContext } from './knowledge-spreadsheets-context.js'

// Ticket documents belong directly to the project's Documents space.
// Reading a ticket must never provision a space or a per-ticket folder.
const loadTask = (
  prisma: PrismaClient,
  organizationId: string,
  taskId: string,
): Promise<{ id: string; projectId: string | null } | null> =>
  prisma.task.findFirst({
    where: { id: taskId, organizationId },
    select: { id: true, projectId: true },
  })

export const registerKnowledgeTaskRoutes = (
  app: FastifyInstance,
  deps: KnowledgeRouteDeps,
  spreadsheetContext?: SpreadsheetRouteContext,
): void => {
  let spreadsheet = spreadsheetContext
  registerTaskDocumentLinkRoutes(app, deps)
  const { prisma, requireActorContext, fileService } = deps
  const { provider, buildViewer, buildDisclosureViewer, accessSpace } = createKnowledgeAccess(deps)

  // ─── Provision the caller's personal "My Docs" space ──────────────────────
  app.post('/api/v1/knowledge/my-docs', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    if (actorContext.actor.actorType !== 'user') {
      sendApiError(
        reply,
        403,
        'ACTOR_TYPE_NOT_ALLOWED',
        'Only a user can provision a personal My Docs space',
      )
      return reply
    }
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_space', 'create')
    if (!decision) return reply
    const projectId = requireProjectId(actorContext, undefined, reply)
    if (!projectId) return reply

    const teamId = actorContext.tenant.teamId
    if (!teamId) {
      sendApiError(reply, 400, 'TEAM_CONTEXT_REQUIRED', 'My Documents belong to a team')
      return reply
    }
    const { spaceId, created } = await ensureMyDocsSpace(prisma, {
      organizationId: actorContext.tenant.organizationId,
      projectId,
      teamId,
      userId: actorContext.actor.actorId,
    })
    if (created) {
      await emitAuditEvent(prisma, {
        actorContext,
        action: 'kb.space.created',
        resourceType: 'knowledge_space',
        resourceId: spaceId,
        outcome: 'success',
        metadata: { name: 'My Docs', personal: true },
        ...requestIds(request),
      })
    }
    return createApiResponse(MyDocsSpaceResponseSchema.parse({ spaceId }))
  })

  // Check reach before writes; read requests only resolve an existing space.
  const resolveTicketTeam = async (
    _request: FastifyRequest,
    reply: FastifyReply,
    actorContext: AuthorizedActionContext,
    taskId: string,
    mode: 'read' | 'write',
  ) => {
    const task = await loadTask(prisma, actorContext.tenant.organizationId, taskId)
    if (!task) {
      sendApiError(reply, 404, 'TASK_NOT_FOUND', 'Task not found')
      return null
    }
    if (!task.projectId) {
      sendApiError(
        reply,
        409,
        'TASK_PROJECT_REQUIRED',
        'Assign this ticket to a project before using its documents',
      )
      return null
    }
    const projectId = task.projectId

    const viewer = await buildViewer(actorContext)
    // Prove entitlement before the space provisioner writes. Otherwise a caller
    // who merely knows a foreign ticket id can become the creator of its
    // lazily-provisioned Project Documents space and bypass the project fence.
    if (!canViewerReachProject(viewer, projectId)) {
      sendApiError(
        reply,
        403,
        'POLICY_DENIED',
        'Knowledge base access denied: PROJECT_ACCESS_REQUIRED',
      )
      return null
    }
    const existing = mode === 'read' ? await prisma.knowledgeSpace.findFirst({
      where: { organizationId: actorContext.tenant.organizationId, projectId,
        visibility: 'project', deletedAt: null, metadata: { path: ['projectDocuments'], equals: true } },
      select: { id: true },
    }) : null
    if (mode === 'read' && !existing) return { task, projectId, docsSpaceId: null }
    const ensured = existing ? { spaceId: existing.id } : await ensureProjectDocumentsSpace(prisma, {
      organizationId: actorContext.tenant.organizationId, projectId, actorId: actorContext.actor.actorId,
    }).catch((error: unknown) => {
      if (error instanceof ProjectDocumentsUnavailableError) return null
      throw error
    })
    if (!ensured) {
      sendApiError(reply, 404, 'PROJECT_NOT_FOUND', 'Project not found')
      return null
    }
    const docsSpaceId = ensured.spaceId
    if (!(await accessSpace(actorContext, docsSpaceId, viewer, mode, reply))) return null
    return { task, projectId, docsSpaceId }
  }

  // ─── List a ticket's documents ─────────────────────────────────────────────
  app.get('/api/v1/knowledge/tasks/:taskId/pages', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'view')
    if (!decision) return reply
    const { taskId } = routeParams(request.params, 'taskId')

    const team = await resolveTicketTeam(request, reply, actorContext, taskId, 'read')
    if (!team) return reply
    if (!team.docsSpaceId) return createApiResponse([])

    const viewer = await buildViewer(actorContext)
    const disclosureViewer = buildDisclosureViewer(viewer)
    const pages = await prisma.knowledgePage.findMany({
      where: {
        taskId,
        organizationId: actorContext.tenant.organizationId,
        projectId: team.projectId,
        spaceId: team.docsSpaceId,
        deletedAt: null,
        ...readableKnowledgePageVersionsWhere(disclosureViewer ?? undefined),
        status: { not: 'archived' },
      },
      include: pageInclude,
      orderBy: [{ createdAt: 'asc' }],
    })
    return createApiResponse(pages.map((page) => attachPageEnvelope(mapPage(page), decision)))
  })

  // ─── Create a ticket document ───────────────────────────────────────────────
  app.post('/api/v1/knowledge/tasks/:taskId/pages', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(CreateTaskDocumentBodySchema, request.body, reply)
    if (!body) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'create')
    if (!decision) return reply
    const { taskId } = routeParams(request.params, 'taskId')

    const team = await resolveTicketTeam(request, reply, actorContext, taskId, 'write')
    if (!team?.docsSpaceId) return reply

    let page: KnowledgePageRecord
    try {
      const input = {
        organizationId: actorContext.tenant.organizationId,
        projectId: team.projectId,
        spaceId: team.docsSpaceId,
        parentPageId: null,
        taskId,
        title: body.title,
        authorId: actorContext.actor.actorId,
        authorType: actorAuthorType(actorContext),
        createdBy: actorContext.actor.actorId,
      }
      if (body.kind === 'spreadsheet') {
        spreadsheet ??= createSpreadsheetRouteContext(deps)
        page = await createSpreadsheetPage(spreadsheet.service, input)
      } else page = await provider.createPage({ ...input, body: body.body ?? null })
    } catch (error) {
      if (body.kind === 'spreadsheet') return sendSpreadsheetError(reply, error)
      return sendKnowledgeMutationError(request, reply, error, {
        code: 'KNOWLEDGE_PAGE_INVALID',
        message: 'Ticket document could not be created',
        statusCode: 400,
      })
    }
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'kb.page.created',
      resourceType: 'knowledge_page',
      resourceId: page.id,
      outcome: 'success',
      metadata: { spaceId: team.docsSpaceId, taskId, title: page.title },
      ...requestIds(request),
    })
    return reply.code(201).send(createApiResponse(attachPageEnvelope(page, decision)))
  })

  // ─── Upload a ticket file document ──────────────────────────────────────────
  // NOTE: the store→create-page→rollback-on-failure sequence below duplicates
  // the pattern in knowledge-base-files.ts's `POST /spaces/:spaceId/files`
  // (owned by a different workstream in this change) rather than extracting a
  // shared helper — extraction would require editing that file, which this
  // task does not own. Keep the two in sync if the upload/rollback shape ever
  // changes.
  app.post('/api/v1/knowledge/tasks/:taskId/files', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'create')
    if (!decision) return reply
    const { taskId } = routeParams(request.params, 'taskId')

    const team = await resolveTicketTeam(request, reply, actorContext, taskId, 'write')
    if (!team?.docsSpaceId) return reply

    const file = await request.file()
    if (!file) {
      sendApiError(reply, 400, 'NO_FILE', 'No file part found in the upload')
      return reply
    }
    const mime = file.mimetype || 'application/octet-stream'
    const filename = file.filename || 'upload.bin'

    let attachmentId: string
    try {
      const stored = await fileService.store({
        attribution: attributionFromActorContext(actorContext),
        organizationId: actorContext.tenant.organizationId,
        uploaderId: actorContext.actor.actorId,
        filename,
        mime,
        body: file.file,
        scope: { projectId: team.projectId, spaceId: team.docsSpaceId },
      })
      attachmentId = stored.attachment.id
      if (file.file.truncated) {
        await fileService.delete(
          attachmentId,
          actorContext.tenant.organizationId,
          attributionFromActorContext(actorContext),
          undefined,
          { onlyUnreferenced: true },
        )
        sendApiError(reply, 413, 'FILE_TOO_LARGE', 'File exceeds the upload limit')
        return reply
      }
    } catch (error) {
      if (sendFileServiceError(reply, error)) return reply
      throw error
    }

    try {
      const page = await provider.createPage({
        organizationId: actorContext.tenant.organizationId,
        projectId: team.projectId,
        spaceId: team.docsSpaceId,
        parentPageId: null,
        taskId,
        kind: 'file',
        title: filename,
        attachmentId,
        authorId: actorContext.actor.actorId,
        authorType: actorAuthorType(actorContext),
        createdBy: actorContext.actor.actorId,
      })
      await emitAuditEvent(prisma, {
        actorContext,
        action: 'kb.page.created',
        resourceType: 'knowledge_page',
        resourceId: page.id,
        outcome: 'success',
        metadata: { spaceId: team.docsSpaceId, taskId, title: page.title, kind: 'file' },
        ...requestIds(request),
      })
      return reply.code(201).send(createApiResponse(attachPageEnvelope(page, decision)))
    } catch (error) {
      await fileService
        .delete(attachmentId, actorContext.tenant.organizationId, attributionFromActorContext(actorContext),
          undefined, { onlyUnreferenced: true })
        .catch(() => undefined)
      return sendKnowledgeMutationError(request, reply, error, {
        code: 'KNOWLEDGE_PAGE_INVALID',
        message: 'Ticket file document could not be created',
        statusCode: 400,
      })
    }
  })
}
