import type { PrismaClient } from '@prisma/client'
import {
  generatorSetOf,
  searchEntities,
  type EntitySearchGenerator,
  type SearchContinuationCodec,
  type SearchHit,
} from '@nessie/retrieval'
import { buildEntityPath, type EntitySearchMode, type SearchCoverageEntry } from '@nessie/schemas'
import {
  documentSnippet,
  searchDocumentMatches,
  snippetAroundMatch,
  type DocumentSearchMatch,
  type DocumentSearchScope,
} from './native-search-hybrid.js'

/**
 * Documents in the shared search (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md).
 * The generator is built per request with the reader's own space and version
 * rules (`DocumentSearchScope`); admission lives inside every query of
 * `searchDocumentMatches`, so a page this reader may not open never takes a
 * place, moves an order or lights "more".
 */

const TITLE_MAX = 300
const PASSAGE_MAX = 400

const cardFor = (match: DocumentSearchMatch, text: string): SearchHit<'document'> => {
  const { page } = match
  // A passage only for a match on the words, and never for restricted content:
  // a meaning-only match has nothing in the text to point at.
  const quoted = match.wordPassage
  return {
    card: {
      ref: { kind: 'document', id: page.id },
      title: page.title.slice(0, TITLE_MAX),
      context: match.spaceName.slice(0, TITLE_MAX),
      state: page.status,
      updatedAt: page.updatedAt,
      destination: buildEntityPath('document', { id: page.id, spaceId: page.spaceId }),
      visual: null,
    },
    passage: quoted ? { text: snippetAroundMatch(quoted.content, text).slice(0, PASSAGE_MAX), field: 'body',
      label: null } : null,
    exact: match.exact,
    basis: { spaceId: page.spaceId, versionId: match.versionId },
  }
}

/**
 * The document generator for one reader. `onMatches` hands a caller that
 * presents more than a card (the Documents search box, `kb_search`,
 * `nessie_doc_search`) the admitted pages behind the hits it is given.
 */
export const createDocumentSearchGenerator = (
  prisma: PrismaClient,
  scope: DocumentSearchScope,
  onMatches?: (matches: readonly DocumentSearchMatch[]) => void,
): EntitySearchGenerator<'document'> => ({
  kind: 'document',
  authority: 'local',
  usesQueryVector: true,
  search: async ({ query, take }) => {
    const matches = await searchDocumentMatches(prisma, scope, {
      text: query.text,
      lexical: query.lexical,
      embedding: query.mode === 'hybrid' ? query.embedding : null,
      embeddingModel: query.embeddingModel,
      exactIds: query.exactIds,
    }, take)
    onMatches?.(matches)
    return { state: 'searched', hits: matches.map((match) => cardFor(match, query.text)) }
  },
})

/** A search a caller answers in one page: there is no next page to seal or open. */
const ONE_PAGE: SearchContinuationCodec = {
  seal: () => 'one-page',
  open: () => {
    throw new Error('This document search has no further page.')
  },
}

export type DocumentSearchPage = {
  hits: { hit: SearchHit<'document'>; match: DocumentSearchMatch; snippet: string }[]
  coverage: SearchCoverageEntry
}

/**
 * One page of documents through the shared search, for a caller with its own
 * presentation: the same tokenizer, exact references, query vector and
 * admission as `GET /api/v1/messaging/search`, and the admitted page behind each hit.
 */
export const searchDocumentsOnce = async (
  prisma: PrismaClient,
  scope: DocumentSearchScope,
  request: {
    query: string
    mode: EntitySearchMode
    limit: number
    embedQuery: (text: string) => Promise<number[] | null>
    embeddingModel: string | null
  },
): Promise<DocumentSearchPage> => {
  const seen = new Map<string, DocumentSearchMatch>()
  const generator = createDocumentSearchGenerator(prisma, scope, (matches) => {
    for (const match of matches) seen.set(match.page.id, match)
  })
  const viewer = scope.viewer
  const result = await searchEntities({
    viewer: {
      organizationId: scope.organizationId,
      teamId: viewer?.team?.teamId ?? '',
      userId: viewer?.agent?.id ?? viewer?.userId ?? '',
    },
    request: { query: request.query, mode: request.mode, kinds: ['document'], limit: request.limit },
    generators: generatorSetOf(generator),
    embedQuery: request.embedQuery,
    embeddingModel: request.embeddingModel,
    continuation: ONE_PAGE,
  })
  const coverage = result.coverage.find((entry) => entry.kind === 'document')
  if (!coverage) throw new Error('The shared search left documents out of its coverage.')
  return {
    coverage,
    hits: result.hits.flatMap((hit) => {
      const match = hit.card.ref.kind === 'document' ? seen.get(hit.card.ref.id) : undefined
      return match
        ? [{ hit: hit as SearchHit<'document'>, match, snippet: documentSnippet(match, result.query) }]
        : []
    }),
  }
}
