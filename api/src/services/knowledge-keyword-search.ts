import { type SpaceViewer } from '@nessie/knowledge'
import type { AuthorizedActionContext } from '@nessie/schemas'
import type { z } from 'zod'
import type { SearchKnowledgePagesBodySchema } from '../contracts/knowledge-base.js'
import type { KnowledgeAccess } from '../mcp/tool-context.js'
import { publishedKnowledgeSnippet } from './knowledge-search-snippet.js'

export const searchKnowledgePagesByKeyword = async (
  access: KnowledgeAccess, actor: AuthorizedActionContext, viewer: SpaceViewer,
  body: z.infer<typeof SearchKnowledgePagesBodySchema>,
) => {
  const result = await access.provider.searchPages({
    ...body, organizationId: actor.tenant.organizationId, viewer,
    disclosureViewer: access.buildDisclosureViewer(viewer) ?? undefined,
  })
  const readable = await access.filterReadablePages(viewer, result.data.map((hit) => hit.page), true)
  const pages = new Map(readable.map((page) => [page.id, page]))
  return { ...result, data: result.data.flatMap((hit) => {
    const page = pages.get(hit.page.id)
    if (!page) return []
    return [{ page,
      snippet: page.publishedReadOnly ? publishedKnowledgeSnippet(page.publishedVersion?.body) : hit.snippet,
    }]
  }) }
}
