import type { PrismaClient } from '@prisma/client'
import type { KnowledgeProvider } from '@nessie/knowledge'
import type {
  FileService,
  ModelClient,
  resolveDisclosureViewer,
  resolveLiveEntitlements,
} from '@nessie/runtime'

import type { RealtimeHub, ServerContext } from '../../platform/server-context.js'
import type { SpreadsheetRouteContext } from './routes/knowledge-spreadsheets-context.js'

/**
 * Narrow dependency contract for the `knowledge` API section.
 *
 * Declaring only what `knowledge` genuinely requires — rather than taking the
 * monolith's `RouteDeps` — makes this section bootable as an independent
 * server without constructing unrelated comms, MCP, billing, or memory stores.
 */
export type KnowledgeSectionDeps = Pick<
  ServerContext,
  | 'allowedCorsOrigins'
  | 'config'
  | 'isProjectAccessibleToActor'
  | 'listAccessibleProjectIds'
  | 'requireActorContext'
  | 'requireUserActor'
  | 'teamHostBaseDomain'
> & {
  fileService: FileService
  knowledgeProvider?: KnowledgeProvider
  prisma: PrismaClient
  realtimeHub: RealtimeHub
  resolveDisclosureViewer?: typeof resolveDisclosureViewer
  resolveLiveEntitlements?: typeof resolveLiveEntitlements
  sharedModelClient: ModelClient | null
  /**
   * Optional shared spreadsheet context (model cache + presence budget).
   * Passed by the monolith so MCP endpoint routes and knowledge routes share
   * one process-wide spreadsheet instance; constructed automatically when unset.
   */
  spreadsheetContext?: SpreadsheetRouteContext
}
