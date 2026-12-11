import type { KnowledgePageRecord, KnowledgePageVersionRecord } from '@nessie/knowledge'
import { z } from 'zod'

import { readableKnowledgePageVersion, readableKnowledgePageVersions } from '../../routes/knowledge-base-file-access.js'
import { searchKnowledgePages } from '../../services/knowledge-page-search.js'
import { requireScope } from '../scopes.js'
import type { McpToolContext, McpToolDefinition } from '../tool-context.js'
import { admitMcpDocument, documentViewer, NOT_AVAILABLE } from './document-access.js'
import { DOCUMENT_CURSOR_INVALID, hasDocumentCursorAuthority, openDocVersionsCursor, sealDocVersionsCursor,
} from './document-cursor.js'

/**
 * Finding documents and reading their history.
 *
 * Search is the Documents search box and the version list is the page's
 * history: the same functions `POST /api/knowledge-base/search` and
 * `GET /api/knowledge-base/pages/:pageId/versions` call, under the same policy
 * and the same viewer. A program finds what the person would and nothing more,
 * and a page it cannot read moves no result, order or cursor.
 */

/** Versions per call, newest first. */
const VERSION_PAGE_SIZE = 50

/** The hybrid provider's own ceiling, so a larger limit would only be ignored. */
const SEARCH_LIMIT_MAX = 50

const VERSION_UNREACHABLE = {
  error: 'Version not found, or not one this account can use.',
} as const

const versionSummary = (page: KnowledgePageRecord, version: KnowledgePageVersionRecord) => ({
  id: version.id,
  versionNumber: version.versionNumber,
  createdAt: version.createdAt,
  authorType: version.authorType,
  authorId: version.authorId,
  changeComment: version.changeComment,
  latest: version.id === page.latestVersion?.id,
  published: version.id === page.publishedVersionId,
})

/**
 * `nessie_doc_get` with a `versionId`: the page is admitted first, as the
 * version list admits it, and then the one version is checked, as the version
 * download and preview check it.
 */
export const readDocumentVersion = async (context: McpToolContext, pageId: string, versionId: string) => {
  requireScope(context.scopes, 'documents_read')
  const access = context.knowledge
  if (!access) return NOT_AVAILABLE
  const admitted = await admitMcpDocument(context, pageId, 'read')
  if ('error' in admitted) return admitted
  const { page, viewer } = admitted
  const version = await readableKnowledgePageVersion(
    access, context.actorContext.tenant.organizationId, viewer, page.id, versionId)
  if (!version) return VERSION_UNREACHABLE
  return {
    page: { id: page.id, spaceId: page.spaceId, title: page.title, kind: page.kind,
      latestVersionId: page.latestVersion?.id ?? null, publishedVersionId: page.publishedVersionId },
    version: { ...versionSummary(page, version), body: version.body, attachmentId: version.attachmentId },
  }
}

export const documentSearchTools = (): McpToolDefinition[] => [
  {
    name: 'nessie_doc_search',
    title: 'Search documents',
    effect: 'read',
    description: 'Search the documents this account can read by what they say, across every readable space '
      + 'or in one spaceId. Use it when you need a document and do not have its pageId. Returns up to limit hits, '
      + 'best first, each with id, title, kind, spaceId, a snippet and updatedAt. Read a hit in full with '
      + 'nessie_doc_get. No hits means nothing this account can read matched, not that no such document exists.',
    inputSchema: {
      query: z.string().trim().min(1).max(500).describe('Words or a phrase to look for.'),
      spaceId: z.string().uuid().optional().describe('A space from nessie_space_list, to search only there.'),
      limit: z.number().int().min(1).max(SEARCH_LIMIT_MAX).optional().describe('Most hits to return; default 20.'),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'documents_read')
      const access = context.knowledge
      if (!access) return NOT_AVAILABLE
      const decision = await context.checkPolicy(context.prisma, context.actorContext, 'knowledge_page', 'search')
      if (!decision.allowed) return { error: `Knowledge base access denied: ${decision.reasonCode}` }
      const admitted = await documentViewer(context, access)
      if (!admitted.viewer) return { error: admitted.error }
      const { actor, viewer } = admitted
      // The shared search, as the person's search box asks it: admission is
      // inside every query before its limit, so a page this account cannot
      // read moves no hit, order or cursor.
      const result = await searchKnowledgePages(context.prisma, access, context.sharedModelClient, actor, viewer, {
        query: input.query as string,
        ...(typeof input.spaceId === 'string' ? { spaceId: input.spaceId } : {}),
        ...(typeof input.limit === 'number' ? { limit: input.limit } : {}),
      })
      return {
        hits: result.data.map(({ page, snippet }) => ({
          id: page.id, title: page.title, kind: page.kind, spaceId: page.spaceId, snippet, updatedAt: page.updatedAt,
        })),
      }
    },
  },
  {
    name: 'nessie_doc_versions',
    title: 'List document versions',
    effect: 'read',
    description: 'List the saved versions of one document, newest first, 50 per call. Use it to see when and by '
      + 'whom a document changed, or to find an earlier version. Each has id, versionNumber, createdAt, author, '
      + 'changeComment and whether it is the latest or the published one. Pass nextCursor as cursor for older '
      + 'versions; a cursor works only for this connection and page, for ten minutes. '
      + 'Read one in full with nessie_doc_get and its versionId.',
    inputSchema: {
      pageId: z.string().uuid(),
      cursor: z.string().min(1).max(4000).optional().describe('nextCursor from the previous call for this page.'),
    },
    run: async (context, input) => {
      requireScope(context.scopes, 'documents_read')
      const access = context.knowledge
      if (!access) return NOT_AVAILABLE
      if (!hasDocumentCursorAuthority(context)) return { error: 'Version history is unavailable on this connection.' }
      const admitted = await admitMcpDocument(context, input.pageId as string, 'read')
      if ('error' in admitted) return admitted
      const { page, viewer } = admitted
      const pageId = input.pageId as string
      const cursor = typeof input.cursor === 'string'
        ? openDocVersionsCursor(context, pageId, input.cursor) : undefined
      if (cursor === null) return DOCUMENT_CURSOR_INVALID
      const readable = await readableKnowledgePageVersions(
        access, context.actorContext.tenant.organizationId, viewer, page.id)
      // Keyset on the version number of the last version returned, so the
      // pages follow the readable list alone.
      const before = cursor?.beforeVersion ?? Number.POSITIVE_INFINITY
      const older = readable.filter((version) => version.versionNumber < before)
      const versions = older.slice(0, VERSION_PAGE_SIZE)
      const last = versions.at(-1)
      return {
        versions: versions.map((version) => versionSummary(page, version)),
        nextCursor: older.length > VERSION_PAGE_SIZE && last
          ? sealDocVersionsCursor(context, pageId, last.versionNumber)
          : null,
      }
    },
  },
]
