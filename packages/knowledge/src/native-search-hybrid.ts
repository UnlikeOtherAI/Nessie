import { releasedSearchVersions, releasedProjectBodyProjection } from './project-body-projection.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import {
  fuseHybridCandidates,
  toVectorLiteral,
  type FusedRetrievalResult,
  type RankedRetrievalCandidate,
  type RetrievalCandidateBase,
} from '@nessie/retrieval'
import { mapPage, pageInclude } from './native-mappers.js'
import { readableSpaceIdsSqlForViewer } from './native-search-access.js'
import { readableSearchVersionJoin } from './readable-search-version.js'
import { readableKnowledgePageFromVersions } from './readable-page.js'
import type { SpaceViewer } from './access.js'
import type {
  HybridSearchPagesInput,
  KnowledgePageCursorPage,
  KnowledgeSearchHit,
  KnowledgeSearchPassage,
} from './types.js'

// Per-channel candidate pool size, before RRF fusion narrows it down.
const CHANNEL_CANDIDATE_LIMIT = 40
// Fused candidate pool handed to the page-grouping step.
const FUSED_CANDIDATE_LIMIT = 60
const SNIPPET_MAX_LENGTH = 280
const MAX_PASSAGES_PER_PAGE = 3
const DEFAULT_PAGE_LIMIT = 20
const MAX_PAGE_LIMIT = 50

type ChunkCandidateRow = {
  id: string
  pageId: string
  versionId: string
  content: string
  startOffset: number
  endOffset: number
  updatedAt: Date
}

type ChunkCandidate = RetrievalCandidateBase & {
  pageId: string
  versionId: string
  content: string
  startOffset: number
  endOffset: number
}

const clampPageLimit = (limit?: number): number =>
  Math.min(Math.max(limit ?? DEFAULT_PAGE_LIMIT, 1), MAX_PAGE_LIMIT)

// Chunk-level privacy predicates beyond the space-level filter: a chunk
// inherits its page's sensitivityTier/privateToAgentId, and pages can be more
// restrictive than their space. Agent viewers never see restricted chunks or
// chunks privately scoped to a different agent; user (and bypass) viewers
// never see agent-private chunks at all — that privacy is agent-to-agent, not
// a grant any user principal holds.
const chunkPrivacyWhere = (viewer?: SpaceViewer): Prisma.Sql => {
  if (!viewer || viewer.bypass) return Prisma.empty
  if (viewer.agent) {
    return Prisma.sql`
      AND c.sensitivity_tier <> 'restricted'::"SensitivityTier"
      AND (c.private_to_agent_id IS NULL OR c.private_to_agent_id = ${viewer.agent.id}::uuid)
    `
  }
  return Prisma.sql`AND c.private_to_agent_id IS NULL`
}

// A fence of spaces: only these, and none at all when it is empty.
const spaceFenceWhere = (spaceIds: readonly string[]): Prisma.Sql => spaceIds.length > 0
  ? Prisma.sql`AND p.space_id IN (${Prisma.join(spaceIds.map((id) => Prisma.sql`${id}::uuid`))})`
  : Prisma.sql`AND FALSE`

// Predicates shared by the lexical and semantic candidate queries: same
// organization/lifecycle/scope filters, restricted to the latest version's
// chunks and (when a viewer is supplied) the spaces/chunks they may read.
const sharedChunkWhere = (input: HybridSearchPagesInput): Prisma.Sql => {
  const spaceFilter = input.viewer
    ? readableSpaceIdsSqlForViewer(input.organizationId, input.viewer)
    : null
  return Prisma.sql`
    c.organization_id = ${input.organizationId}::uuid
    AND p.deleted_at IS NULL
    AND p.status <> 'archived'::"KnowledgePageStatus"
    ${input.projectId ? Prisma.sql`AND p.project_id = ${input.projectId}::uuid` : Prisma.empty}
    ${input.spaceId ? Prisma.sql`AND p.space_id = ${input.spaceId}::uuid` : Prisma.empty}
    ${input.spaceIds ? spaceFenceWhere(input.spaceIds) : Prisma.empty}
    ${input.taskId ? Prisma.sql`AND c.task_id = ${input.taskId}::uuid` : Prisma.empty}
    ${spaceFilter ? Prisma.sql`AND p.space_id IN (${spaceFilter})` : Prisma.empty}
    ${chunkPrivacyWhere(input.viewer)}
  `
}

// A viewer holding all sources searches the latest version. Others search only
// an authorized published version, without admitting the private draft chunks.
type ReleasedSearchInput = HybridSearchPagesInput & { releasedVersionIds?: string[] }
const selectedVersionJoin = (input: ReleasedSearchInput): Prisma.Sql => Prisma.sql`
  ${readableSearchVersionJoin(input.disclosureViewer, input.publishedOnly, input.releasedVersionIds)}
  JOIN knowledge_page_versions selected ON selected.id = c.version_id AND selected.id = visible_version.id
`

const runLexicalQuery = (
  prisma: PrismaClient,
  input: ReleasedSearchInput,
  query: string,
): Promise<ChunkCandidateRow[]> =>
  prisma.$queryRaw<ChunkCandidateRow[]>(Prisma.sql`
    SELECT c.id, c.page_id AS "pageId", c.version_id AS "versionId", c.content,
           c.start_offset AS "startOffset", c.end_offset AS "endOffset",
           CASE WHEN access.full_access THEN p.updated_at ELSE visible_version.created_at END AS "updatedAt"
    FROM knowledge_page_chunks c
    JOIN knowledge_pages p ON p.id = c.page_id
    ${selectedVersionJoin(input)}
    WHERE ${sharedChunkWhere(input)}
      AND c.search_vector @@ websearch_to_tsquery('english', ${query})
    -- Equal ranks are common (the same words, the same count). The chunk id
    -- settles them, so a candidate's rank, and with it the fused order and
    -- which pages make a limited list, is the same on every run of a search.
    ORDER BY ts_rank_cd(c.search_vector, websearch_to_tsquery('english', ${query})) DESC, c.id ASC
    LIMIT ${CHANNEL_CANDIDATE_LIMIT}
  `)

const runSemanticQuery = (
  prisma: PrismaClient,
  input: ReleasedSearchInput,
  vectorLiteral: string,
): Promise<ChunkCandidateRow[]> =>
  prisma.$queryRaw<ChunkCandidateRow[]>(Prisma.sql`
    WITH admitted AS MATERIALIZED (
      SELECT c.id, c.page_id, c.version_id, c.content, c.start_offset, c.end_offset,
             CASE WHEN access.full_access THEN p.updated_at ELSE visible_version.created_at END AS updated_at,
             c.embedding <=> ${vectorLiteral}::vector AS distance
      FROM knowledge_page_chunks c
      JOIN knowledge_pages p ON p.id = c.page_id
      ${selectedVersionJoin(input)}
      WHERE ${sharedChunkWhere(input)}
        AND c.embedding IS NOT NULL
        ${input.embeddingModel
          ? Prisma.sql`AND c.embedding_model = ${input.embeddingModel}`
          : Prisma.empty}
    )
    SELECT id, page_id AS "pageId", version_id AS "versionId", content,
           start_offset AS "startOffset", end_offset AS "endOffset", updated_at AS "updatedAt"
    FROM admitted
    ORDER BY distance ASC
    LIMIT ${CHANNEL_CANDIDATE_LIMIT}
  `)

const toRankedCandidates = (
  rows: ChunkCandidateRow[],
): RankedRetrievalCandidate<ChunkCandidate>[] =>
  rows.map((row, index) => ({
    candidate: {
      id: row.id,
      createdAt: row.updatedAt,
      pageId: row.pageId,
      versionId: row.versionId,
      content: row.content,
      startOffset: row.startOffset,
      endOffset: row.endOffset,
    },
    rank: index + 1,
  }))

export type GroupedPageHit = {
  pageId: string
  versionId: string
  score: number
  passages: KnowledgeSearchPassage[]
}

// Groups fused chunk results by page, keeping up to MAX_PASSAGES_PER_PAGE best
// passages per page. `fused` is already sorted by similarity descending, so
// the first chunk seen for a page is that page's best chunk — which is why
// the page order below (order of first appearance) is exactly "best chunk
// score descending" without a second sort pass.
export const groupFusedChunksByPage = (
  fused: FusedRetrievalResult<ChunkCandidate>[],
  limit: number,
): GroupedPageHit[] => {
  const byPage = new Map<string, GroupedPageHit>()
  const pageOrder: string[] = []
  for (const result of fused) {
    const { candidate, similarity } = result
    const key = `${candidate.pageId}:${candidate.versionId}`
    let entry = byPage.get(key)
    if (!entry) {
      entry = { pageId: candidate.pageId, versionId: candidate.versionId, score: similarity, passages: [] }
      byPage.set(key, entry)
      pageOrder.push(key)
    }
    if (entry.passages.length < MAX_PASSAGES_PER_PAGE) {
      entry.passages.push({
        content: candidate.content,
        startOffset: candidate.startOffset,
        endOffset: candidate.endOffset,
        score: similarity,
      })
    }
  }
  return pageOrder.slice(0, limit).map((pageId) => {
    const entry = byPage.get(pageId)
    if (!entry) throw new Error(`Missing grouped entry for page ${pageId}`)
    return entry
  })
}

// Truncates snippet content to a word boundary, appending an ellipsis when
// truncated. Pure so it is unit-testable without a database.
export const truncateSnippet = (
  content: string,
  maxLength: number = SNIPPET_MAX_LENGTH,
): string => {
  if (content.length <= maxLength) return content
  const truncated = content.slice(0, maxLength)
  const lastSpace = truncated.lastIndexOf(' ')
  const boundary = lastSpace > 0 ? truncated.slice(0, lastSpace) : truncated
  return `${boundary}…`
}

// A snippet must show WHY the passage matched: when the first query-term
// occurrence sits past the truncation window, a plain head-truncation hides
// the match entirely. Window the snippet around the first matching term
// (word-boundary aligned) instead; fall back to head truncation when no term
// occurs literally (e.g. semantic-only matches).
export const snippetAroundMatch = (
  content: string,
  query: string,
  maxLength: number = SNIPPET_MAX_LENGTH,
): string => {
  if (content.length <= maxLength) return content
  const terms = query.toLowerCase().split(/\W+/).filter((term) => term.length >= 3)
  const haystack = content.toLowerCase()
  let matchIndex = -1
  for (const term of terms) {
    const index = haystack.indexOf(term)
    if (index >= 0 && (matchIndex === -1 || index < matchIndex)) matchIndex = index
  }
  if (matchIndex === -1 || matchIndex + maxLength / 2 <= maxLength) {
    return truncateSnippet(content, maxLength)
  }
  const windowStart = Math.max(0, matchIndex - Math.floor(maxLength / 4))
  const alignedStart = content.indexOf(' ', windowStart)
  const start = alignedStart >= 0 && alignedStart < matchIndex ? alignedStart + 1 : windowStart
  return `…${truncateSnippet(content.slice(start), maxLength - 1)}`
}

export const searchNativePagesHybrid = async (
  prisma: PrismaClient,
  input: HybridSearchPagesInput,
): Promise<KnowledgePageCursorPage<KnowledgeSearchHit>> => {
  const releases = await releasedSearchVersions(prisma, input)
  const searchInput = { ...input, releasedVersionIds: [...releases.keys()] }
  const limit = clampPageLimit(input.limit)
  const query = input.query.trim()
  if (!query) {
    return { data: [], meta: { cursor: null, hasMore: false } }
  }

  // A vector has meaning only in the embedding space that created it.  If the
  // caller cannot name that model, retain lexical retrieval but fail closed on
  // the semantic lane rather than comparing potentially incompatible vectors.
  const vectorLiteral = input.embeddingModel
    ? toVectorLiteral(input.queryEmbedding)
    : null
  const [lexicalRows, semanticRows] = await Promise.all([
    runLexicalQuery(prisma, searchInput, query),
    vectorLiteral ? runSemanticQuery(prisma, searchInput, vectorLiteral) : Promise.resolve([]),
  ])

  const fused = fuseHybridCandidates({
    lexicalCandidates: toRankedCandidates(lexicalRows),
    semanticCandidates: toRankedCandidates(semanticRows),
    limit: FUSED_CANDIDATE_LIMIT,
  })
  const grouped = groupFusedChunksByPage(fused, FUSED_CANDIDATE_LIMIT)
  if (grouped.length === 0) {
    return { data: [], meta: { cursor: null, hasMore: false } }
  }

  const pages = await prisma.knowledgePage.findMany({
    where: {
      id: { in: grouped.map((group) => group.pageId) },
      organizationId: input.organizationId,
      deletedAt: null,
      status: { not: 'archived' },
    },
    include: { ...pageInclude, versions: { ...pageInclude.versions, take: undefined } },
  })
  const readable = pages.map(page => {
    const release = page.publishedVersionId ? releases.get(page.publishedVersionId) : null
    const ordinary = readableKnowledgePageFromVersions(
      mapPage(page), page.versions, input.disclosureViewer ?? null, input.publishedOnly,
    )
    return release && (input.publishedOnly || !ordinary)
      ? releasedProjectBodyProjection(mapPage(page), release) : ordinary
  })
  const pagesById = new Map(readable.filter(page => page !== null).map(page => [page.id, page]))

  const hits: KnowledgeSearchHit[] = grouped
    .map((group): KnowledgeSearchHit | null => {
      const page = pagesById.get(group.pageId)
      // Candidate bytes belong to this immutable version, never a publication selected later.
      if (!page || page.latestVersion?.id !== group.versionId) return null
      const bestPassage = group.passages[0]
      return {
        page,
        snippet: bestPassage ? snippetAroundMatch(bestPassage.content, query) : page.title,
        passages: group.passages,
        score: group.score,
      }
    })
    .filter((hit): hit is KnowledgeSearchHit => hit !== null)
    .slice(0, limit)

  return { data: hits, meta: { cursor: null, hasMore: false } }
}
