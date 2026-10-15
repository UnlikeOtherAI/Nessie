import type { FastifyInstance } from 'fastify'
import { buildNativeSourceRef, restoreSpreadsheetVersion, type KnowledgePageRecord } from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import { RestoreKnowledgePageVersionBodySchema } from '../contracts/knowledge-base.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { emitAuditEvent } from '../services/audit.js'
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
import {
  createSpreadsheetRouteContext,
  sendSpreadsheetError,
  spreadsheetActorFor,
  type SpreadsheetRouteContext,
} from './knowledge-spreadsheets-context.js'

export const registerKnowledgeHistoryRoutes = (
  app: FastifyInstance, deps: KnowledgeRouteDeps,
  access: ReturnType<typeof createKnowledgeAccess>,
  spreadsheetContext?: SpreadsheetRouteContext,
): void => {
  const { prisma, requireActorContext } = deps
  const { provider, buildViewer, accessPageSpace, canReadVersion } = access

  // Lazy and memoised: the restore branch is the only spreadsheet work this
  // module does, and building the service eagerly here would give this module
  // a second model cache beside the one the spreadsheet routes own.
  let ownSpreadsheetContext: SpreadsheetRouteContext | null = null
  const spreadsheets = (routeDeps: KnowledgeRouteDeps): SpreadsheetRouteContext => {
    if (spreadsheetContext) return spreadsheetContext
    ownSpreadsheetContext ??= createSpreadsheetRouteContext(routeDeps)
    return ownSpreadsheetContext
  }

  app.get('/api/knowledge-base/pages/:pageId/versions', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'read')
    if (!decision) return reply
    const { pageId } = request.params as { pageId: string }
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

  app.post('/api/knowledge-base/pages/:pageId/versions/:versionId/restore', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(RestoreKnowledgePageVersionBodySchema, request.body, reply)
    if (!body) return reply
    const decision = await requireKnowledgePolicy(deps, actorContext, reply, 'knowledge_page', 'edit')
    if (!decision) return reply
    const { pageId, versionId } = request.params as { pageId: string; versionId: string }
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
