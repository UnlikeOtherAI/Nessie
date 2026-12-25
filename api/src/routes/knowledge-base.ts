import { documentPublicationPolicy } from '../services/knowledge-document-policy.js'
import { routeParams } from '../lib/request-input.js'
import { randomUUID } from 'node:crypto'
import type { FastifyInstance } from 'fastify';
import { KnowledgePageRevisionConflictError, purgeArchiveFileCleanups, canWriteSpace, coreDocumentFilename, isAgentCoreDocumentPage, isHtmlFilePage, restoreSpreadsheetVersion, type KnowledgePageRecord } from '@nessie/knowledge';
import { attributionFromActorContext } from '@nessie/runtime';
import { MoveKnowledgePageBodySchema, PublishKnowledgePageBodySchema, RestoreKnowledgePageVersionBodySchema, UpdateKnowledgePageBodySchema } from '../contracts/knowledge-base.js';
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js';
import { readIfMatchRevision, sendMalformedIfMatch, sendRevisionConflict } from '../lib/if-match.js';
import { emitAuditEvent } from '../services/audit.js';
import { publishDirectoryChange } from '../realtime/publish-invalidation.js';
import { actorAuthorType, attachPageEnvelope, createKnowledgeAccess, requireKnowledgePolicy, requireAgentCoreDocumentEditAuthority, requestIds, type KnowledgeRouteDeps } from './knowledge-base-access.js';
import { sendKnowledgeMutationError } from './knowledge-base-errors.js';
import { createSpreadsheetRouteContext, sendSpreadsheetError, spreadsheetActorFor, type SpreadsheetRouteContext } from './knowledge-spreadsheets-context.js';

import { registerKnowledgeDirectoryRoutes } from './knowledge-directory.js'
import { registerKnowledgePageCreationRoutes } from './knowledge-page-creations.js'
import { registerSavedReplyImportRoute } from './comms/saved-reply-import.js'
import { registerKnowledgeBodyDisclosureRoutes } from './knowledge-body-disclosure.js'
import { registerKnowledgeSpaceRoutes } from './knowledge-spaces.js'
import { registerKnowledgePageReadRoutes } from './knowledge-page-reads.js'
import { registerKnowledgeLiveDraftRoute } from './knowledge-live-draft.js'
import { registerKnowledgePageStepsRoute } from './knowledge-page-steps.js'
import { registerKnowledgeLiveRoute } from './knowledge-live.js'
import { registerKnowledgePackageRoutes } from './knowledge-packages.js'
import { createKnowledgePresenceRouteContext, registerKnowledgePresenceRoutes } from './knowledge-presence.js'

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
  const { prisma, requireActorContext } = deps
  const access = createKnowledgeAccess(deps)
  const { provider, buildViewer, accessPageSpace, projectPageParent,
    canReadVersion, requirePageOwnerWrite } = access
  registerKnowledgePageCreationRoutes(app, deps, access)
  registerSavedReplyImportRoute(app, deps, access)
  registerKnowledgeBodyDisclosureRoutes(app, deps)
  registerKnowledgeSpaceRoutes(app, deps, access)
  registerKnowledgePageReadRoutes(app, deps, access)
  registerKnowledgeDirectoryRoutes(app, deps, access)
  // The live lane and collaboration presence serve every page kind with a
  // presence surface, so they belong here rather than to spreadsheets. Built
  // once per registration — once per process — for the frame budget.
  const presenceContext = createKnowledgePresenceRouteContext(deps, access)
  registerKnowledgeLiveRoute(app, deps, presenceContext)
  registerKnowledgePresenceRoutes(app, deps, presenceContext)
  registerKnowledgeLiveDraftRoute(app, deps, presenceContext)
  registerKnowledgePageStepsRoute(app, deps, access)
  registerKnowledgePackageRoutes(app, deps)

  // Lazy and memoised: the restore branch is the only spreadsheet work this
  // module does, and building the service eagerly here would give this module
  // a second model cache beside the one the spreadsheet routes own.
  let ownSpreadsheetContext: SpreadsheetRouteContext | null = null
  const spreadsheets = (routeDeps: KnowledgeRouteDeps): SpreadsheetRouteContext => {
    if (spreadsheetContext) return spreadsheetContext
    ownSpreadsheetContext ??= createSpreadsheetRouteContext(routeDeps)
    return ownSpreadsheetContext
  }

  app.patch('/api/v1/knowledge/pages/:pageId', { bodyLimit: 10 * 1024 * 1024 }, async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(UpdateKnowledgePageBodySchema, request.body, reply)
    if (!body) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    const existingPage = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!existingPage) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    const space = await accessPageSpace(actorContext, existingPage, viewer, 'write', reply)
    if (!space) return reply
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
    const { version, ...update } = body
    let page: KnowledgePageRecord | null
    try {
      page = await provider.updatePage(pageId, {
        ...update,
        requireObservedDraft: body.body !== undefined || body.bodyRef !== undefined,
        ...(version === undefined ? {} : { versionIntent: version ? 'version' as const : 'autosave' as const }),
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
    // An autosave that changed nothing leaves the revision alone and records nothing.
    if (page.revision !== existingPage.revision) await emitAuditEvent(prisma, {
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
    publishDirectoryChange(deps.realtimeHub, actorContext, { kind: 'knowledge-page', id: page.id, spaceId: page.spaceId })
    return createApiResponse(attachPageEnvelope(await projectPageParent(page, space, viewer), decision))
  })

  app.delete('/api/v1/knowledge/pages/:pageId', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const { pageId } = routeParams(request.params, 'pageId')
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
    const operationId = randomUUID()
    let page
    try {
      page = await provider.archivePage(actorContext.tenant.organizationId, pageId, {
        operationId, expectedRevision: existingPage.revision,
        cleanupAttribution: attributionFromActorContext(actorContext),
      })
    } catch (error) {
      return sendKnowledgeMutationError(request, reply, error, {
        code: 'KNOWLEDGE_PAGE_INVALID', message: 'Page could not be deleted', statusCode: 400,
      })
    }
    await purgeArchiveFileCleanups(prisma, deps.fileService, { operationId, folderSync: false })
    if (!page) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    await emitAuditEvent(prisma, {
      actorContext,
      action: 'kb.page.archived',
      resourceType: 'knowledge_page',
      resourceId: page.id,
      outcome: 'success',
      ...requestIds(request),
    })
    publishDirectoryChange(deps.realtimeHub, actorContext, { kind: 'knowledge-page', id: page.id, spaceId: page.spaceId })
    return createApiResponse(attachPageEnvelope(page, decision))
  })

  app.post('/api/v1/knowledge/pages/:pageId/publish', async (request, reply) => {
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
    const body = parseInput(PublishKnowledgePageBodySchema, request.body ?? {}, reply)
    if (!body) return reply
    const { pageId } = routeParams(request.params, 'pageId')
    const existingPage = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!existingPage) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    const space = await requirePageOwnerWrite(actorContext, existingPage, viewer, reply)
    if (!space) return reply
    const decision = await documentPublicationPolicy(prisma, actorContext, existingPage, space)
    if (!decision.allowed) return access.denyAccess(reply, decision.reasonCode)
    if (!(await requireAgentCoreDocumentEditAuthority(deps, actorContext, pageId, reply))) return reply
    const ifMatch = readIfMatchRevision(request)
    if (ifMatch.kind === 'malformed') return sendMalformedIfMatch(reply)
    const expectedRevision = ifMatch.kind === 'revision' ? ifMatch.revision : existingPage.revision
    if (expectedRevision !== existingPage.revision) {
      return sendRevisionConflict(reply, 'KNOWLEDGE_PAGE_REVISION_CONFLICT',
        'This page changed since you started editing', existingPage.revision)
    }
    let page: KnowledgePageRecord | null
    try {
      page = await provider.publishPage({
        expectedVersionId: body.expectedVersionId,
        expectedDraftRevision: body.expectedDraftRevision ?? (ifMatch.kind === 'revision'
          || existingPage.publishedVersionId === body.expectedVersionId ? undefined : 0),
        expectedRevision,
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
    publishDirectoryChange(deps.realtimeHub, actorContext, { kind: 'knowledge-page', id: page.id, spaceId: page.spaceId })
    return createApiResponse(attachPageEnvelope(page, decision))
  })

  app.post('/api/v1/knowledge/pages/:pageId/move', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(MoveKnowledgePageBodySchema, request.body, reply)
    if (!body) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const { pageId } = routeParams(request.params, 'pageId')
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
    publishDirectoryChange(deps.realtimeHub, actorContext, { kind: 'knowledge-page', id: page.id, spaceId: page.spaceId })
    return createApiResponse(attachPageEnvelope(page, decision))
  })

  app.post('/api/v1/knowledge/pages/:pageId/versions/:versionId/restore', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(RestoreKnowledgePageVersionBodySchema, request.body, reply)
    if (!body) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const { pageId, versionId } = routeParams(request.params, 'pageId', 'versionId')
    const existingPage = await provider.getPage(actorContext.tenant.organizationId, pageId)
    if (!existingPage) return sendApiError(reply, 404, 'KNOWLEDGE_PAGE_NOT_FOUND', 'Page not found')
    const viewer = await buildViewer(actorContext)
    if (!(await accessPageSpace(actorContext, existingPage, viewer, 'write', reply))) return reply
    if (!(await requireAgentCoreDocumentEditAuthority(deps, actorContext, pageId, reply))) return reply
    const restoreTarget = (await provider.listVersions(actorContext.tenant.organizationId, pageId, versionId))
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

    const ifMatch = readIfMatchRevision(request)
    if (ifMatch.kind === 'malformed') return sendMalformedIfMatch(reply)
    if (ifMatch.kind === 'absent' && existingPage.latestVersion
      && existingPage.latestVersion.id !== existingPage.publishedVersionId) {
      return sendRevisionConflict(reply, 'KNOWLEDGE_PAGE_REVISION_CONFLICT',
        'Review the active draft before restoring a version', existingPage.revision)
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
        expectedRevision: ifMatch.kind === 'revision' ? ifMatch.revision : existingPage.revision,
        keepStep: isHtmlFilePage(existingPage),
        releaseAttachment: attachmentId => deps.fileService.delete(
          attachmentId, actorContext.tenant.organizationId, attributionFromActorContext(actorContext),
          undefined, { onlyUnreferenced: true },
        ).catch(error => request.log.warn({ err: error, attachmentId }, 'released file bytes stayed')),
      })
    } catch (error) {
      if (error instanceof KnowledgePageRevisionConflictError) {
        return sendRevisionConflict(reply, 'KNOWLEDGE_PAGE_REVISION_CONFLICT',
          'This page changed since you started editing', error.currentRevision)
      }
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
    publishDirectoryChange(deps.realtimeHub, actorContext, { kind: 'knowledge-page', id: page.id, spaceId: page.spaceId })
    return createApiResponse(attachPageEnvelope(page, decision))
  })
}
