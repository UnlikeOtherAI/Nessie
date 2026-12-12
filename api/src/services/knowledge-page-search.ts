import type { PrismaClient } from '@prisma/client'
import {
  createDocumentSearchGenerator,
  htmlToPlainText,
  searchDocumentsOnce,
  type DocumentSearchScope,
  type KnowledgeProvider,
  type KnowledgeSearchHit,
  type SpaceViewer,
} from '@nessie/knowledge'
import type { EntitySearchGenerator, NotOfferedGenerator } from '@nessie/retrieval'
import { attributionFromActorContext } from '@nessie/runtime'
import { ENTITY_SEARCH_LIMIT_MAX, type AuthorizedActionContext } from '@nessie/schemas'
import type { SearchKnowledgePagesBody } from '../contracts/knowledge-base.js'
import type { KnowledgeAccess } from '../mcp/tool-context.js'
import { createKnowledgeAccess, type KnowledgeRouteDeps } from '../routes/knowledge-base-access.js'
import type { RouteDeps } from '../routes/types.js'
import { searchKnowledgePagesByKeyword } from './knowledge-keyword-search.js'
import { checkPolicy } from './policy.js'
import { getQueryEmbedding } from './search-query-embedding.js'

export type KnowledgePageSearchResult = {
  data: KnowledgeSearchHit[]
  meta: Awaited<ReturnType<KnowledgeProvider['searchPages']>>['meta']
}

const DEFAULT_LIMIT = 20
const SNIPPET_MAX_LENGTH = 280

/**
 * Documents in `GET /api/v1/messaging/search` for a signed-in person: offered only when
 * the `knowledge_page` `search` policy allows them, as the Documents search
 * box is, and read with the person's own space and version rules. The live
 * viewer is built once, on the first search that asks for documents.
 */
export const personDocumentSearchGenerator = async (
  deps: KnowledgeRouteDeps, actor: AuthorizedActionContext,
): Promise<EntitySearchGenerator<'document'> | NotOfferedGenerator> => {
  if (!(await checkPolicy(deps.prisma, actor, 'knowledge_page', 'search')).allowed) {
    return { notOffered: 'section_disabled' }
  }
  const access = createKnowledgeAccess(deps)
  let scope: Promise<DocumentSearchScope> | null = null
  const scopeOf = () => scope ??= access.buildViewer(actor).then((viewer) => ({
    organizationId: actor.tenant.organizationId,
    viewer,
    disclosureViewer: access.buildDisclosureViewer(viewer) ?? undefined,
  }))
  return {
    kind: 'document',
    authority: 'local',
    usesQueryVector: true,
    search: async (request) => createDocumentSearchGenerator(deps.prisma, await scopeOf()).search(request),
  }
}

/**
 * The Documents search box, for a viewer already admitted by the
 * `knowledge_page` `search` policy.
 *
 * `POST /api/v1/knowledge/search` and the paired-agent `nessie_doc_search`
 * both answer from here, so a connected program finds exactly what the person
 * would. A ranked search goes through the shared search
 * (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md): the space,
 * team, page and version this viewer may read are admitted inside every query
 * before its limit, and the cards are read again under the same admission, so
 * nothing is filtered afterwards. The keyword path (wikilinks, saved replies)
 * is unchanged.
 */
export const searchKnowledgePages = async (
  prisma: PrismaClient, access: KnowledgeAccess, modelClient: RouteDeps['sharedModelClient'] | undefined,
  actor: AuthorizedActionContext, viewer: SpaceViewer, body: SearchKnowledgePagesBody,
): Promise<KnowledgePageSearchResult> => {
  const query = body.query?.trim()
  const mode = body.mode ?? (query ? 'hybrid' : 'keyword')
  if (mode !== 'hybrid' || !query) {
    return searchKnowledgePagesByKeyword(access, actor, viewer, body)
  }
  const result = await searchDocumentsOnce(prisma, {
    organizationId: actor.tenant.organizationId,
    viewer,
    disclosureViewer: access.buildDisclosureViewer(viewer) ?? undefined,
    // Explicit-only, for the same reason the space list is org-wide: the
    // viewer's own read rules already gate every hit, so defaulting to the
    // session's project only hid pages the caller may read.
    projectId: body.projectId,
    spaceId: body.spaceId,
  }, {
    query,
    mode: 'hybrid',
    limit: Math.min(body.limit ?? DEFAULT_LIMIT, ENTITY_SEARCH_LIMIT_MAX),
    embedQuery: (text) => getQueryEmbedding(modelClient ?? null, text, attributionFromActorContext(actor)),
    embeddingModel: modelClient?.embeddingModel ?? null,
  })
  return {
    // Ranked, never cursor-paged.
    meta: { cursor: null, hasMore: false },
    data: result.hits.map(({ match, snippet }) => {
      const { page } = match
      // Restricted content is found but never quoted. A published-only reader
      // sees the published words, never a draft's passages or the score they earned.
      if (match.restricted) return { page, snippet: '' }
      return page.publishedReadOnly
        ? { page, snippet: htmlToPlainText(page.publishedVersion?.body ?? '').slice(0, SNIPPET_MAX_LENGTH) }
        : { page, snippet, passages: match.passages, score: match.score }
    }),
  }
}
