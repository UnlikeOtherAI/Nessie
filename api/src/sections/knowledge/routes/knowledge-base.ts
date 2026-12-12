import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  KnowledgePageRevisionConflictError,
  buildNativeSourceRef,
  canWriteSpace,
  coreDocumentFilename,
  isAgentCoreDocumentPage,
  restoreSpreadsheetVersion,
  type KnowledgePageRecord,
} from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import {
  MoveKnowledgePageBodySchema,
  RestoreKnowledgePageVersionBodySchema,
  UpdateKnowledgePageBodySchema,
} from '../contracts/knowledge-base.js'
import { NonEmptyStringSchema } from '../../../platform/contracts.js'
import { createApiResponse, parseInput, parseRequest, sendApiError } from '../../../platform/http.js'
import {
  readIfMatchRevision,
  sendMalformedIfMatch,
  sendRevisionConflict,
} from '../../../platform/if-match.js'
import { emitAuditEvent } from '../../../platform/audit.js'
import {
  actorAuthorType,
  attachPageEnvelope,
  createKnowledgeAccess,
  policyTrace,
  requireKnowledgePolicy,
  requireAgentCoreDocumentEditAuthority,
  requestIds,
  type KnowledgeRouteDeps,
} from './knowledge-base-access.js'
import { sendKnowledgeMutationError } from './knowledge-base-errors.js'
import { registerKnowledgeSpaceRoutes } from './knowledge-spaces.js'
import {
  createSpreadsheetRouteContext,
  sendSpreadsheetError,
  spreadsheetActorFor,
  type SpreadsheetRouteContext,
} from './knowledge-spreadsheets-context.js'

const PageParamsSchema = z.object({ pageId: NonEmptyStringSchema })
const PageVersionParamsSchema = z.object({
  pageId: NonEmptyStringSchema,
  versionId: NonEmptyStringSchema,
})

export const registerKnowledgeBaseRoutes = (
  app: FastifyInstance,
  deps: KnowledgeRouteDeps,
  /**
   * The one spreadsheet service this process owns, for the kind-aware restore
   * branch below. Passed in rather than built here so this module and the
   * spreadsheet routes share a single model cache; omitted, this module builds
   * its own, which is correct but wasteful — the cache is never an authority,
   * it is fast-forwarded from the journal under the page lock before every use.
   */
  spreadsheetContext?: SpreadsheetRouteContext,
): void => {
  registerKnowledgeSpaceRoutes(app, deps)

  const { prisma, requireActorContext } = deps
  const {
    provider,
    buildViewer,
    accessPageSpace,
    canReadVersion,
    requirePageOwnerWrite,
  } = createKnowledgeAccess(deps)

  // Lazy and memoised: the restore branch is the only spreadsheet work this
  // module does, and building the service eagerly here would give this module
  // a second model cache beside the one the spreadsheet routes own.
  let ownSpreadsheetContext: SpreadsheetRouteContext | null = null
  const spreadsheets = (routeDeps: KnowledgeRouteDeps): SpreadsheetRouteContext => {
    if (spreadsheetContext) return spreadsheetContext
    ownSpreadsheetContext ??= createSpreadsheetRouteContext(routeDeps)
    return ownSpreadsheetContext
  }

  app.get('/pages/:pageId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const params = parseInput(PageParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { pageId } = params
    const page = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, page, viewer, 'read', reply))) return reply
    return createApiResponse(attachPageEnvelope(page, decision))
  })

  app.patch('/pages/:pageId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest(
      { body: UpdateKnowledgePageBodySchema, params: PageParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply
    const { body, params: { pageId } } = parsed
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const existingPage = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!existingPage) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, existingPage, viewer, 'write', reply))) return reply
    const space = await provider.getSpace(actorContext.tenant.organizationId, existingPage.spaceId)
    // Saving an owner's published document is itself the human publication act.
    // An agent or a share recipient still creates a draft for owner review.
    const publishOnSave = existingPage.kind === 'document'
      && existingPage.status === 'published'
      && actorContext.actor.actorType === 'user'
      && !!space && canWriteSpace(space, viewer)
    if (!(await requireAgentCoreDocumentEditAuthority(deps, actorContext, pageId, reply))) return reply
    const core = await isAgentCoreDocumentPage(prisma, pageId)
    if (core && body.title !== undefined && body.title !== coreDocumentFilename(core.role)) {
      return sendApiError(
        reply,
        409,
        'AGENT_CORE_FILENAME_REQUIRED',
        `Required agent instructions must keep the filename ${coreDocumentFilename(core.role)}`,
      )
    }
    if (core && (body.visibility !== undefined || body.sensitivityTier !== undefined)) {
      return sendApiError(
        reply,
        409,
        'AGENT_CORE_SCOPE_REQUIRED',
        'Required agent instructions inherit the document home access scope',
      )
    }
    // The auto-saving editor states the revision it edited; a stale save is
    // refused so the client can offer the choice in place, never resolved by
    // taking the last write (docs/navigation/overview.md → "Drafts").
    const ifMatch = readIfMatchRevision(request)
    if (ifMatch.kind === 'malformed') return sendMalformedIfMatch(reply)
    let page: KnowledgePageRecord | null
    try {
      page = await provider.updatePage(pageId, {
        ...body,
        ...(ifMatch.kind === 'revision' ? { expectedRevision: ifMatch.revision } : {}),
        organizationId: actorContext.tenant.organizationId,
        authorId: actorContext.actor.actorId,
        authorType: actorAuthorType(actorContext),
        publishOnSave,
      })
    } catch (error) {
      if (error instanceof KnowledgePageRevisionConflictError) {
        return sendRevisionConflict(
          reply,
          'KNOWLEDGE_PAGE_REVISION_CONFLICT',
          'This page changed since you started editing',
          error.currentRevision,
        )
      }
      return sendKnowledgeMutationError(request, reply, error, {
        code: 'KNOWLEDGE_PAGE_INVALID',
        message: 'Knowledge page could not be updated',
        statusCode: 400,
      })
    }
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'kb.page.updated',
      resourceType: 'knowledge_page',
      resourceId: page.id,
      outcome: 'success',
      metadata: { latestVersionId: page.latestVersion?.id ?? null },
      ...requestIds(request),
    })
    if (publishOnSave && page.publishedVersionId !== existingPage.publishedVersionId) {
      await emitAuditEvent(prisma, {
        actorContext,
        action: 'kb.page.published',
        resourceType: 'knowledge_page',
        resourceId: page.id,
        outcome: 'success',
        metadata: { publishedVersionId: page.publishedVersionId },
        ...requestIds(request),
      })
    }
    return createApiResponse(attachPageEnvelope(page, decision))
  })

  app.delete('/pages/:pageId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const params = parseInput(PageParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { pageId } = params
    const existingPage = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!existingPage) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    // Archiving is the owner's act: the tree and the bytes stay theirs however
    // generously they shared the page.
    if (!(await requirePageOwnerWrite(actorContext, existingPage, viewer, reply))) return reply
    if (!(await requireAgentCoreDocumentEditAuthority(deps, actorContext, pageId, reply))) return reply
    if (await isAgentCoreDocumentPage(prisma, pageId)) {
      return sendApiError(
        reply,
        409,
        'AGENT_CORE_DOCUMENT_REQUIRED',
        'Required agent instructions cannot be archived',
      )
    }
    // Free the page's stored files (file-node versions + drawer attachments) and
    // decrement storage usage before archiving, so deletion always updates usage.
    await deps.fileService.purgeKnowledgePageFiles(
      pageId,
      actorContext.tenant.organizationId,
      attributionFromActorContext(actorContext),
    )
    const page = await provider.archivePage(actorContext.tenant.organizationId, pageId)
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'kb.page.archived',
      resourceType: 'knowledge_page',
      resourceId: page.id,
      outcome: 'success',
      ...requestIds(request),
    })
    return createApiResponse(attachPageEnvelope(page, decision))
  })

  app.post('/pages/:pageId/publish', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    // Agents draft; only a human may publish. Agents request publication via
    // kb_publish_request, which opens a knowledge.page.publish approval instead.
    if (actorContext.actor.actorType === 'agent') {
      sendApiError(
        reply,
        403,
        'POLICY_DENIED',
        'Agents cannot publish knowledge pages directly — request publication via approval instead',
      )
      return reply
    }
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'approve')
    if (!decision) return reply
    const params = parseInput(PageParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { pageId } = params
    const existingPage = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!existingPage) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    // Publication is the owner's statement that a version is current. An editor
    // who could publish would replace the owner's published version without an
    // act of theirs, so this arm ignores shares entirely.
    if (!(await requirePageOwnerWrite(actorContext, existingPage, viewer, reply))) return reply
    if (!(await requireAgentCoreDocumentEditAuthority(deps, actorContext, pageId, reply))) return reply
    let page: KnowledgePageRecord | null
    try {
      page = await provider.publishPage({
        actorUserId: actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : null,
        organizationId: actorContext.tenant.organizationId,
        pageId,
      })
    } catch (error) {
      return sendKnowledgeMutationError(request, reply, error, {
        code: 'KNOWLEDGE_PAGE_INVALID',
        message: 'Knowledge page could not be published',
        statusCode: 400,
      })
    }
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'kb.page.published',
      resourceType: 'knowledge_page',
      resourceId: page.id,
      outcome: 'success',
      metadata: { publishedVersionId: page.publishedVersionId },
      ...requestIds(request),
    })
    return createApiResponse(attachPageEnvelope(page, decision))
  })

  app.post('/pages/:pageId/move', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest(
      { body: MoveKnowledgePageBodySchema, params: PageParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply
    const { body, params: { pageId } } = parsed
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const existingPage = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!existingPage) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    // The tree is the owner's structure, including inside a folder they shared.
    if (!(await requirePageOwnerWrite(actorContext, existingPage, viewer, reply))) return reply
    if (!(await requireAgentCoreDocumentEditAuthority(deps, actorContext, pageId, reply))) return reply
    const ifMatch = readIfMatchRevision(request)
    if (ifMatch.kind === 'malformed') return sendMalformedIfMatch(reply)
    let page: KnowledgePageRecord | null
    try {
      page = await provider.movePage({
        organizationId: actorContext.tenant.organizationId,
        pageId,
        parentPageId: body.parentPageId,
        position: body.position,
        ...(ifMatch.kind === 'revision' ? { expectedRevision: ifMatch.revision } : {}),
      })
    } catch (error) {
      if (error instanceof KnowledgePageRevisionConflictError) {
        return sendRevisionConflict(
          reply,
          'KNOWLEDGE_PAGE_REVISION_CONFLICT',
          'This page changed since you started moving it',
          error.currentRevision,
        )
      }
      return sendKnowledgeMutationError(request, reply, error, {
        code: 'KNOWLEDGE_PAGE_MOVE_INVALID',
        message: 'Knowledge page could not be moved',
        statusCode: 400,
      })
    }
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'kb.page.moved',
      resourceType: 'knowledge_page',
      resourceId: page.id,
      outcome: 'success',
      metadata: { parentPageId: page.parentPageId, position: page.position },
      ...requestIds(request),
    })
    return createApiResponse(attachPageEnvelope(page, decision))
  })

  app.get('/pages/:pageId/versions', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const params = parseInput(PageParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const { pageId } = params
    const versionsPage = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!versionsPage) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, versionsPage, viewer, 'read', reply))) return reply
    const versions = await provider.listVersions(actorContext.tenant.organizationId, pageId)
    const decisions = await Promise.all(versions.map((version) => canReadVersion(viewer, version)))
    const readableVersions = versions.filter((_, index) => decisions[index])
    return createApiResponse(readableVersions.map((version) => ({
      ...version,
      policyChainTrace: policyTrace(decision),
      sourceRef: buildNativeSourceRef(pageId, version.id),
      visibilityReason: `version history visible, ${decision.reasonCode}`,
    })))
  })

  app.post('/pages/:pageId/versions/:versionId/restore', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const parsed = parseRequest(
      { body: RestoreKnowledgePageVersionBodySchema, params: PageVersionParamsSchema },
      request,
      reply,
    )
    if (!parsed) return reply
    const { body, params: { pageId, versionId } } = parsed
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const existingPage = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!existingPage) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, existingPage, viewer, 'write', reply))) return reply
    if (!(await requireAgentCoreDocumentEditAuthority(deps, actorContext, pageId, reply))) return reply
    const restoreTarget = (await provider.listVersions(actorContext.tenant.organizationId, pageId))
      .find((version) => version.id === versionId)
    if (!restoreTarget || !(await canReadVersion(viewer, restoreTarget))) {
      return sendApiError(reply, 404, 'KNOWLEDGE_VERSION_NOT_FOUND', 'Version not found')
    }
    // A spreadsheet's state is its workbook, not a version row's body: the
    // generic restore would append a version pointing at the old xlsx and
    // leave the live head exactly where it was. The spreadsheet path rebuilds
    // the head from the version, takes its own "before: restore" version first
    // so the restore is reversible, and appends a `restore` batch that tells
    // every open pane to re-bootstrap.
    if (existingPage.kind === 'spreadsheet') {
      try {
        const restored = await restoreSpreadsheetVersion(spreadsheets(deps).service, {
          organizationId: actorContext.tenant.organizationId,
          pageId,
          versionId,
          actor: await spreadsheetActorFor(deps, actorContext),
          attribution: attributionFromActorContext(actorContext),
        })
        await emitAuditEvent(prisma, {
          actorContext,
          action: 'kb.spreadsheet.restored',
          resourceType: 'knowledge_page',
          resourceId: pageId,
          outcome: 'success',
          metadata: {
            restoredVersionId: versionId,
            seq: restored.seq,
            previousVersionId: restored.previousVersionId,
          },
          ...requestIds(request),
        })
        const reloaded = await provider.getPage(actorContext.tenant.organizationId, pageId)
        if (!reloaded) {
          return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
        }
        return createApiResponse(attachPageEnvelope(reloaded, decision))
      } catch (error) {
        return sendSpreadsheetError(reply, error)
      }
    }

    let page: KnowledgePageRecord | null
    try {
      page = await provider.restoreVersion({
        organizationId: actorContext.tenant.organizationId,
        pageId,
        versionId,
        authorId: actorContext.actor.actorId,
        authorType: actorAuthorType(actorContext),
        changeComment: body.changeComment,
      })
    } catch (error) {
      return sendKnowledgeMutationError(request, reply, error, {
        code: 'KNOWLEDGE_VERSION_INVALID',
        message: 'Knowledge version could not be restored',
        statusCode: 400,
      })
    }
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_VERSION_NOT_FOUND', 'Version not found')
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'kb.page.restored',
      resourceType: 'knowledge_page',
      resourceId: page.id,
      outcome: 'success',
      metadata: { restoredVersionId: versionId, latestVersionId: page.latestVersion?.id ?? null },
      ...requestIds(request),
    })
    return createApiResponse(attachPageEnvelope(page, decision))
  })
}
