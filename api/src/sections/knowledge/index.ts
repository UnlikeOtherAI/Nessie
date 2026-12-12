import { createFileService, getStorage } from '@nessie/runtime'

import type { RouteDeps, ServerContext } from '../../platform/server-context.js'
import { defineApiSection } from '../../platform/section.js'
import { buildSectionApp } from '../../platform/server-shell.js'
import type { KnowledgeSectionDeps } from './deps.js'
import {
  createKnowledgePageAttachmentDeleter,
  registerKnowledgeBaseFileRoutes,
} from './routes/knowledge-base-files.js'
import { registerKnowledgeBaseRoutes } from './routes/knowledge-base.js'
import { registerKnowledgeCommentRoutes } from './routes/knowledge-comments.js'
import { registerKnowledgeDocumentTriggerRoutes } from './routes/knowledge-document-triggers.js'
import { registerKnowledgeFinderRoutes } from './routes/knowledge-finder.js'
import { registerKnowledgeLibrarianRoutes } from './routes/knowledge-librarian.js'
import { registerKnowledgeLinkRoutes } from './routes/knowledge-links.js'
import { registerKnowledgeRecentPagesRoutes } from './routes/knowledge-recent-pages.js'
import { registerKnowledgeSharedWithMeRoutes } from './routes/knowledge-shared-with-me.js'
import { registerKnowledgeShareRoutes } from './routes/knowledge-shares.js'
import { createSpreadsheetRouteContext } from './routes/knowledge-spreadsheets-context.js'
import { registerKnowledgeSpreadsheetRoutes } from './routes/knowledge-spreadsheets.js'
import { registerKnowledgeSummaryRoutes } from './routes/knowledge-summary.js'
import { registerKnowledgeTaskRoutes } from './routes/knowledge-tasks.js'
import { registerKnowledgeTransferRoutes } from './routes/knowledge-transfers.js'
import { registerUploadRoutes } from './routes/uploads.js'
import { runKnowledgeInferenceRequestContext } from './services/knowledge-inference-origin.js'

export type { KnowledgeSectionDeps } from './deps.js'

/**
 * The `knowledge` API section (`/api/v1/knowledge/*`).
 *
 * Owns:
 * - knowledge spaces, pages, versions, search, and document triggers,
 * - knowledge files, attachments, and storage usage,
 * - annotations (comments, notes, replies, reactions), backlinks, and shares,
 * - finder root/latest/info/reindex, recent pages, shared-with-me, and transfers,
 * - spreadsheets, filters, import/export, and live presence SSE,
 * - search summary, librarian bootstrap, task-bound docs, and general uploads/attachments.
 */
export const knowledgeSection = defineApiSection<'knowledge', KnowledgeSectionDeps, RouteDeps>({
  name: 'knowledge',
  selectDeps: (rootDeps) => ({
    allowedCorsOrigins: rootDeps.allowedCorsOrigins,
    config: rootDeps.config,
    fileService: rootDeps.fileService,
    isProjectAccessibleToActor: rootDeps.isProjectAccessibleToActor,
    listAccessibleProjectIds: rootDeps.listAccessibleProjectIds,
    prisma: rootDeps.prisma,
    realtimeHub: rootDeps.realtimeHub,
    requireActorContext: rootDeps.requireActorContext,
    requireUserActor: rootDeps.requireUserActor,
    sharedModelClient: rootDeps.sharedModelClient,
    spreadsheetContext: rootDeps.spreadsheetContext,
    teamHostBaseDomain: rootDeps.teamHostBaseDomain,
  }),
  registerRoutes: (app, deps) => {
    const spreadsheetContext = deps.spreadsheetContext ?? createSpreadsheetRouteContext(deps)
    registerKnowledgeBaseRoutes(app, deps, spreadsheetContext)
    registerKnowledgeBaseFileRoutes(app, deps)
    registerKnowledgeCommentRoutes(app, deps)
    registerKnowledgeDocumentTriggerRoutes(app, deps)
    registerKnowledgeFinderRoutes(app, deps)
    registerKnowledgeLibrarianRoutes(app, deps)
    registerKnowledgeLinkRoutes(app, deps)
    registerKnowledgeRecentPagesRoutes(app, deps)
    registerKnowledgeSharedWithMeRoutes(app, deps)
    registerKnowledgeShareRoutes(app, deps)
    registerKnowledgeSpreadsheetRoutes(app, deps, spreadsheetContext)
    registerKnowledgeSummaryRoutes(app, deps)
    registerKnowledgeTaskRoutes(app, deps)
    registerKnowledgeTransferRoutes(app, deps)
    registerUploadRoutes(app, deps, {
      deleteKnowledgePageAttachment: createKnowledgePageAttachmentDeleter(deps),
    })
  },
})

/**
 * Boot the `knowledge` section as a standalone Fastify server with only its
 * own dependencies and `/api/v1/health` + `/api/v1/health/ready` probes.
 */
export const buildKnowledgeApp = async (options: {
  deps: Pick<KnowledgeSectionDeps, 'realtimeHub'> & Partial<KnowledgeSectionDeps>
  serverContext: ServerContext
}) => {
  const { serverContext } = options
  const fileService = options.deps.fileService ?? createFileService({
    prisma: serverContext.prisma,
    storage: getStorage(serverContext.config.storage),
    maxUploadBytes: serverContext.config.storage.maxUploadBytes,
    signedDownloadMinBytes: serverContext.config.storage.signedDownloadMinBytes,
  })

  const deps: KnowledgeSectionDeps = {
    allowedCorsOrigins: serverContext.allowedCorsOrigins,
    config: serverContext.config,
    fileService,
    isProjectAccessibleToActor: serverContext.isProjectAccessibleToActor,
    listAccessibleProjectIds: serverContext.listAccessibleProjectIds,
    prisma: serverContext.prisma,
    requireActorContext: serverContext.requireActorContext,
    requireUserActor: serverContext.requireUserActor,
    sharedModelClient: null,
    teamHostBaseDomain: serverContext.teamHostBaseDomain,
    ...options.deps,
  }

  return buildSectionApp(knowledgeSection, {
    deps,
    onRequestWrapper: runKnowledgeInferenceRequestContext,
    serverContext,
  })
}
