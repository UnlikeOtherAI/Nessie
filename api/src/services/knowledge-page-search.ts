import { htmlToPlainText, type KnowledgeProvider, type KnowledgeSearchHit, type SpaceViewer } from '@nessie/knowledge'
import { attributionFromActorContext } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { SearchKnowledgePagesBody } from '../contracts/knowledge-base.js'
import type { KnowledgeAccess } from '../mcp/tool-context.js'
import type { RouteDeps } from '../routes/types.js'
import { searchKnowledgePagesByKeyword } from './knowledge-keyword-search.js'
import { getQueryEmbedding } from './search-query-embedding.js'

export type KnowledgePageSearchResult = {
  data: KnowledgeSearchHit[]
  meta: Awaited<ReturnType<KnowledgeProvider['searchPages']>>['meta']
}

/**
 * The Documents search box, for a viewer already admitted by the
 * `knowledge_page` `search` policy.
 *
 * `POST /api/knowledge-base/search` and the paired-agent `nessie_doc_search`
 * both answer from here, so a connected program finds exactly what the person
 * would. Hybrid needs query text and provider support; anything else is the
 * keyword path. Both pass `viewer` so the provider applies the space-read SQL
 * pre-filter itself (readableSpaceIdsSql), and both keep only pages whose
 * history or published version this viewer may read.
 */
export const searchKnowledgePages = async (
  access: KnowledgeAccess, modelClient: RouteDeps['sharedModelClient'] | undefined,
  actor: AuthorizedActionContext, viewer: SpaceViewer, body: SearchKnowledgePagesBody,
): Promise<KnowledgePageSearchResult> => {
  const query = body.query?.trim()
  const hybridSearch = access.provider.searchPagesHybrid
  const mode = body.mode ?? (query ? 'hybrid' : 'keyword')
  if (!(mode === 'hybrid' && query && hybridSearch)) {
    return searchKnowledgePagesByKeyword(access, actor, viewer, body)
  }
  const queryEmbedding = await getQueryEmbedding(modelClient ?? null, query, attributionFromActorContext(actor))
  const result = await hybridSearch({
    disclosureViewer: access.buildDisclosureViewer(viewer) ?? undefined,
    organizationId: actor.tenant.organizationId,
    query,
    queryEmbedding,
    embeddingModel: modelClient?.embeddingModel ?? null,
    viewer,
    // Explicit-only, for the same reason the space list is org-wide: the
    // viewer's own read rules already gate every hit, so defaulting to the
    // session's project only hid pages the caller may read.
    projectId: body.projectId,
    spaceId: body.spaceId,
    limit: body.limit,
  })
  const readablePages = new Map((await access.filterReadablePages(
    viewer,
    result.data.map((hit) => hit.page),
    true,
  )).map((page) => [page.id, page]))
  return {
    meta: result.meta,
    data: result.data.flatMap((hit) => {
      const page = readablePages.get(hit.page.id)
      if (!page) return []
      // A published-only reader sees the published words, never a draft's
      // passages or the score they earned.
      return [{ page,
        snippet: page.publishedReadOnly ? htmlToPlainText(page.publishedVersion?.body ?? '').slice(0, 280) : hit.snippet,
        passages: page.publishedReadOnly ? undefined : hit.passages,
        score: page.publishedReadOnly ? undefined : hit.score,
      }]
    }),
  }
}
