import { registerKnowledgeArchiveRoutes } from '../../routes/knowledge-archives.js'
import { registerKnowledgeAttachmentSaveRoutes } from '../../routes/knowledge-attachment-save.js'
import { registerKnowledgeBaseFileRoutes } from '../../routes/knowledge-base-files.js'
import { registerKnowledgeBaseRoutes } from '../../routes/knowledge-base.js'
import { registerKnowledgeCommentRoutes } from '../../routes/knowledge-comments.js'
import { registerKnowledgeDocumentTriggerRoutes } from '../../routes/knowledge-document-triggers.js'
import { registerKnowledgeFinderRoutes } from '../../routes/knowledge-finder.js'
import { registerKnowledgeLibrarianRoutes } from '../../routes/knowledge-librarian.js'
import { registerKnowledgeLinkRoutes } from '../../routes/knowledge-links.js'
import { registerKnowledgePublicLinkRoutes } from '../../routes/knowledge-public-links.js'
import { registerKnowledgeRecentPagesRoutes } from '../../routes/knowledge-recent-pages.js'
import { registerKnowledgeSharedWithMeRoutes } from '../../routes/knowledge-shared-with-me.js'
import { registerKnowledgeShareRoutes } from '../../routes/knowledge-shares.js'
import { registerKnowledgeSpreadsheetRoutes } from '../../routes/knowledge-spreadsheets.js'
import { registerKnowledgeSummaryRoutes } from '../../routes/knowledge-summary.js'
import { registerKnowledgeTaskRoutes } from '../../routes/knowledge-tasks.js'
import { registerKnowledgeTransferRoutes } from '../../routes/knowledge-transfers.js'
import { registerKnowledgeWorkbookPreviewRoutes } from '../../routes/knowledge-workbook-preview.js'
import { registerKnowledgeWorkbookProgressRoutes } from '../../routes/knowledge-workbook-progress.js'
import { registerUploadRoutes } from '../../routes/uploads.js'
import type { FastifyInstance } from 'fastify'
import type { SectionContext } from '../context.js'

type Context = Pick<SectionContext, 'deps' | 'spreadsheetContext'>

export function registerSection(app: FastifyInstance, context: Context): void {
  const { deps, spreadsheetContext } = context
  registerUploadRoutes(app, deps)
  registerKnowledgeBaseRoutes(app, deps, spreadsheetContext)
  registerKnowledgeAttachmentSaveRoutes(app, deps)
  registerKnowledgeBaseFileRoutes(app, deps)
  registerKnowledgeWorkbookPreviewRoutes(app, deps)
  registerKnowledgeWorkbookProgressRoutes(app, deps)
  registerKnowledgeArchiveRoutes(app, deps)
  registerKnowledgeCommentRoutes(app, deps)
  registerKnowledgeDocumentTriggerRoutes(app, deps)
  registerKnowledgeFinderRoutes(app, deps)
  registerKnowledgeLibrarianRoutes(app, deps)
  registerKnowledgeLinkRoutes(app, deps)
  registerKnowledgeRecentPagesRoutes(app, deps)
  registerKnowledgeSharedWithMeRoutes(app, deps)
  registerKnowledgeShareRoutes(app, deps)
  registerKnowledgePublicLinkRoutes(app, deps)
  registerKnowledgeSpreadsheetRoutes(app, deps, spreadsheetContext)
  registerKnowledgeSummaryRoutes(app, deps)
  registerKnowledgeTaskRoutes(app, deps, spreadsheetContext)
  registerKnowledgeTransferRoutes(app, deps)
}
