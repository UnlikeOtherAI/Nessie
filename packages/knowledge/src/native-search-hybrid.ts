import { Prisma, type PrismaClient } from '@prisma/client'
import {
  buildLexicalTsQuery,
  lexicalCoverageTerms,
  fuseHybridCandidates,
  toVectorLiteral,
  type FusedRetrievalResult,
  type RankedRetrievalCandidate,
  type RetrievalCandidateBase,
} from '@nessie/retrieval'
import type { DisclosureViewer } from '@nessie/runtime'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { releasedProjectBodyProjection, releasedSearchVersions } from './project-body-projection.js'
import { mapPage, pageInclude } from './native-mappers.js'
import { readableSpaceIdsSqlForViewer } from './native-search-access.js'
import { readableSearchVersionJoin } from './readable-search-version.js'
import { projectReadableKnowledgePage } from './readable-page.js'
import type { SpaceViewer } from './access.js'
import type {
  HybridSearchPagesInput,
  KnowledgePageCursorPage,
  KnowledgePageRecord,
  KnowledgeSearchHit,
  KnowledgeSearchPassage,
} from './types.js'

/**
 * Document search: the one candidate and materialisation path behind the
 * shared search's document generator, `kb_search`, `nessie_doc_search`, the
 * Documents search box and the search summary
 * (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, "Documents").
 *
 * Admission is one page predicate repeated in every query, before any rank or
 * limit: the organisation, a live unarchived non-folder page in a live space,
 * the viewer's readable spaces inside the selected team, the page's privacy,
 * the caller's own narrowing, and the version this viewer may read
 * (`readableSearchVersionJoin`: the latest when every version is readable,
 * otherwise an authorised published one). A candidate chunk must belong to
 * that version, so a hidden page or version never takes a place in either arm,
 * and the card read repeats the predicate instead of loading every version.
 */

const MIN_ARM_LIMIT = 40
/**
 * The least cosine a chunk needs to count as a meaning match, as tickets use.
 * Without it every embedded document is someone's nearest neighbour, so a
 * search never comes back empty and always says there is more.
 */
const SEMANTIC_FLOOR = 0.3
const MAX_ARM_LIMIT = 400
const SNIPPET_MAX_LENGTH = 280
const MAX_PASSAGES_PER_PAGE = 3
const DEFAULT_PAGE_LIMIT = 20
const MAX_PAGE_LIMIT = 50
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Who searches and where. Narrowing a caller owns (a space, a project, a ticket, a run's fence) is part of it. */
export type DocumentSearchScope = {
  organizationId: string
  /** The space-read rule; absent only for a service caller that reads every space. */
  viewer?: SpaceViewer
  disclosureViewer?: DisclosureViewer
  publishedOnly?: boolean
  projectId?: string
  spaceId?: string
  /** Only these spaces; an empty list matches nothing (a website chat's answer folders). */
  spaceIds?: readonly string[]
  taskId?: string
}

/** The query as the document arms read it. */
export type DocumentSearchQuery = {
  /** The text as typed, for windowing a snippet. */
  text: string
  /**
   * Any word as a prefix (`buildLexicalTsQuery`), ranked by how many match. Chunks keep their
   * stored `english` vector in step 2, so each term is normalised by the same
   * configuration on the query side; no language is assumed of the query.
   */
  lexical: string | null
  embedding: number[] | null
  embeddingModel: string | null
  exactIds: readonly string[]
}

/** One admitted page, as this viewer may receive it. */
export type DocumentSearchMatch = {
  /** Projected for this viewer: published-only readers get the published projection. */
  page: KnowledgePageRecord
  /** The version whose bytes matched and that this viewer reads. */
  versionId: string
  spaceName: string
  exact: boolean
  /** Restricted content is found but never quoted: it has no passages. */
  restricted: boolean
  passages: KnowledgeSearchPassage[]
  /** The best passage the words matched; null for a meaning-only match and for restricted content. */
  wordPassage: KnowledgeSearchPassage | null
  score: number
}

type ChunkCandidateRow = {
  id: string
  pageId: string
  versionId: string
  content: string
  startOffset: number
  endOffset: number
  updatedAt: Date
}

type ChunkCandidate = RetrievalCandidateBase & Omit<ChunkCandidateRow, 'updatedAt'>

type MaterialRow = { id: string; fullAccess: boolean; visibleVersionId: string; spaceName: string; restricted: boolean }

const clampPageLimit = (limit?: number): number =>
  Math.min(Math.max(limit ?? DEFAULT_PAGE_LIMIT, 1), MAX_PAGE_LIMIT)

const uuidList = (ids: readonly string[]): Prisma.Sql => Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))

// Chunk-level privacy beyond the page and space rules: a chunk carries its
// page's tier and agent privacy. Agents never see restricted chunks or another
// agent's private ones; people never see agent-private chunks.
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

// The same rule on the page row itself, which the exact-id query reads.
const pagePrivacyWhere = (viewer?: SpaceViewer): Prisma.Sql => {
  if (!viewer || viewer.bypass) return Prisma.empty
  if (viewer.agent) {
    return Prisma.sql`
      AND p.sensitivity_tier <> 'restricted'::"SensitivityTier"
      AND (p.private_to_agent_id IS NULL OR p.private_to_agent_id = ${viewer.agent.id}::uuid)
    `
  }
  return Prisma.sql`AND p.private_to_agent_id IS NULL`
}

/** The joins every admitted query reads: the space and this viewer's readable version of the page. */
const admittedJoins = (scope: DocumentSearchScope, releasedVersionIds: string[]): Prisma.Sql => Prisma.sql`
  JOIN knowledge_spaces s ON s.id = p.space_id
  ${readableSearchVersionJoin(scope.disclosureViewer, scope.publishedOnly, releasedVersionIds)}
`

/** Admission for one page row `p`, before any ranking or limit. */
const admittedPage = (scope: DocumentSearchScope): Prisma.Sql => {
  const readableSpaces = scope.viewer ? readableSpaceIdsSqlForViewer(scope.organizationId, scope.viewer) : null
  return Prisma.sql`
    p.organization_id = ${scope.organizationId}::uuid
    AND p.deleted_at IS NULL
    AND p.status <> 'archived'::"KnowledgePageStatus"
    AND p.kind <> 'folder'::"KnowledgePageKind"
    AND s.deleted_at IS NULL
    AND visible_version.id IS NOT NULL
    ${scope.projectId ? Prisma.sql`AND p.project_id = ${scope.projectId}::uuid` : Prisma.empty}
    ${scope.spaceId ? Prisma.sql`AND p.space_id = ${scope.spaceId}::uuid` : Prisma.empty}
    ${scope.spaceIds
      ? scope.spaceIds.length > 0 ? Prisma.sql`AND p.space_id IN (${uuidList(scope.spaceIds)})` : Prisma.sql`AND FALSE`
      : Prisma.empty}
    ${scope.taskId ? Prisma.sql`AND p.task_id = ${scope.taskId}::uuid` : Prisma.empty}
    ${readableSpaces ? Prisma.sql`AND p.space_id IN (${readableSpaces})` : Prisma.empty}
    ${pagePrivacyWhere(scope.viewer)}
  `
}

/** A chunk of an admitted page, from exactly the version this viewer reads. */
const admittedChunk = (scope: DocumentSearchScope): Prisma.Sql => Prisma.sql`
  ${admittedPage(scope)}
  AND c.organization_id = ${scope.organizationId}::uuid
  AND c.version_id = visible_version.id
  ${scope.taskId ? Prisma.sql`AND c.task_id = ${scope.taskId}::uuid` : Prisma.empty}
  ${chunkPrivacyWhere(scope.viewer)}
`

const chunkColumns = Prisma.sql`
  c.id, c.page_id AS "pageId", c.version_id AS "versionId", c.content,
  c.start_offset AS "startOffset", c.end_offset AS "endOffset",
  CASE WHEN access.full_access THEN p.updated_at ELSE visible_version.created_at END AS "updatedAt"
`

const runLexicalArm = (
  prisma: PrismaClient, scope: DocumentSearchScope, released: string[], lexical: string, limit: number,
): Promise<ChunkCandidateRow[]> => prisma.$queryRaw<ChunkCandidateRow[]>(Prisma.sql`
  SELECT ${chunkColumns}
  FROM knowledge_page_chunks c
  JOIN knowledge_pages p ON p.id = c.page_id
  ${admittedJoins(scope, released)}
  CROSS JOIN to_tsquery('english', ${lexical}) q
  WHERE ${admittedChunk(scope)} AND c.search_vector @@ q
  -- Words matched lead, so a chunk with every word beats one with some; then
  -- equal ranks, which are common, are settled by the chunk id, so a candidate's
  -- rank, the fused order and which pages make a limited list repeat on every run.
  ORDER BY (SELECT count(*) FROM unnest(${lexicalCoverageTerms(lexical)}::text[]) AS w(term)
            WHERE c.search_vector @@ to_tsquery('english', w.term)) DESC,
           ts_rank_cd(c.search_vector, q) DESC, c.id ASC
  LIMIT ${limit}
`)

/**
 * Admission is materialised before the distance order and limit, so an HNSW
 * index scan cannot spend the arm's limit on nearer chunks the reader may not see.
 */
const runSemanticArm = (
  prisma: PrismaClient, scope: DocumentSearchScope, released: string[], vector: string, model: string, limit: number,
): Promise<ChunkCandidateRow[]> => prisma.$queryRaw<ChunkCandidateRow[]>(Prisma.sql`
  WITH admitted AS MATERIALIZED (
    SELECT ${chunkColumns}, c.embedding <=> ${vector}::vector AS distance
    FROM knowledge_page_chunks c
    JOIN knowledge_pages p ON p.id = c.page_id
    ${admittedJoins(scope, released)}
    WHERE ${admittedChunk(scope)}
      AND c.embedding IS NOT NULL
      AND c.embedding_model = ${model}
  )
  SELECT id, "pageId", "versionId", content, "startOffset", "endOffset", "updatedAt"
  FROM admitted
  WHERE 1 - distance >= ${SEMANTIC_FLOOR}
  ORDER BY distance ASC, id ASC
  LIMIT ${limit}
`)

/** Exact page ids through the same admission: a hidden, other-team or missing id answers alike. */
const runExactArm = (
  prisma: PrismaClient, scope: DocumentSearchScope, released: string[], ids: readonly string[], limit: number,
): Promise<{ id: string }[]> => prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
  SELECT p.id
  FROM knowledge_pages p
  ${admittedJoins(scope, released)}
  WHERE ${admittedPage(scope)} AND p.id IN (${uuidList(ids)})
  ORDER BY p.id
  LIMIT ${limit}
`)

/** The card read: the same admission again, so a page that left the viewer's reach since the arms is absent. */
const readAdmitted = (
  prisma: PrismaClient, scope: DocumentSearchScope, released: string[], ids: readonly string[],
): Promise<MaterialRow[]> => prisma.$queryRaw<MaterialRow[]>(Prisma.sql`
  SELECT p.id, access.full_access AS "fullAccess", visible_version.id AS "visibleVersionId",
         CASE WHEN oa.id IS NOT NULL THEN oa.name || ' — Documents' ELSE s.name END AS "spaceName",
         (p.sensitivity_tier = 'restricted'::"SensitivityTier"
           OR s.sensitivity_tier = 'restricted'::"SensitivityTier") AS restricted
  FROM knowledge_pages p
  ${admittedJoins(scope, released)}
  LEFT JOIN agents oa ON oa.id = s.owner_agent_id
  WHERE ${admittedPage(scope)} AND p.id IN (${uuidList(ids)})
`)

const toRankedCandidates = (rows: ChunkCandidateRow[]): RankedRetrievalCandidate<ChunkCandidate>[] =>
  rows.map(({ updatedAt, ...row }, index) => ({ candidate: { ...row, createdAt: updatedAt }, rank: index + 1 }))

export type GroupedPageHit = {
  pageId: string
  versionId: string
  score: number
  passages: KnowledgeSearchPassage[]
  /** Passages whose chunk the words arm found, best first. */
  wordPassages: KnowledgeSearchPassage[]
}

// Groups fused chunk results by page and version, keeping up to
// MAX_PASSAGES_PER_PAGE best passages per page. `fused` is sorted best first,
// so the order of first appearance is the order of each page's best chunk.
export const groupFusedChunksByPage = (
  fused: FusedRetrievalResult<ChunkCandidate>[],
  limit: number,
): GroupedPageHit[] => {
  const byPage = new Map<string, GroupedPageHit>()
  for (const { candidate, similarity, lexicalRank } of fused) {
    const key = `${candidate.pageId}:${candidate.versionId}`
    let entry = byPage.get(key)
    if (!entry) {
      entry = { pageId: candidate.pageId, versionId: candidate.versionId, score: similarity, passages: [],
        wordPassages: [] }
      byPage.set(key, entry)
    }
    const passage = { content: candidate.content, startOffset: candidate.startOffset,
      endOffset: candidate.endOffset, score: similarity }
    if (entry.passages.length < MAX_PASSAGES_PER_PAGE) entry.passages.push(passage)
    if (lexicalRank !== null && entry.wordPassages.length < MAX_PASSAGES_PER_PAGE) entry.wordPassages.push(passage)
  }
  return [...byPage.values()].slice(0, limit)
}

// Truncates snippet content to a word boundary, appending an ellipsis when truncated.
export const truncateSnippet = (content: string, maxLength: number = SNIPPET_MAX_LENGTH): string => {
  if (content.length <= maxLength) return content
  const truncated = content.slice(0, maxLength)
  const lastSpace = truncated.lastIndexOf(' ')
  const boundary = lastSpace > 0 ? truncated.slice(0, lastSpace) : truncated
  return `${boundary}…`
}

// A snippet shows WHY the passage matched: window it around the first query
// word that occurs in it, in any script, and fall back to the head when no
// word occurs literally (a meaning-only match).
export const snippetAroundMatch = (
  content: string,
  query: string,
  maxLength: number = SNIPPET_MAX_LENGTH,
): string => {
  if (content.length <= maxLength) return content
  const terms = query.normalize('NFC').toLowerCase().split(/[^\p{L}\p{M}\p{N}]+/u).filter((term) => term.length >= 3)
  const haystack = content.normalize('NFC').toLowerCase()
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

const usableVector = (query: DocumentSearchQuery): string | null =>
  query.embedding && query.embeddingModel && query.embedding.length === EMBEDDING_DIMENSIONS
    && query.embedding.every(Number.isFinite)
    ? toVectorLiteral(query.embedding)
    : null

/**
 * The admitted pages for one query, best first, exact ids first, at most
 * `take`. Pages are hydrated with only their latest and published versions:
 * whether this viewer may read every version comes from the card read.
 */
export const searchDocumentMatches = async (
  prisma: PrismaClient,
  scope: DocumentSearchScope,
  query: DocumentSearchQuery,
  take: number,
): Promise<DocumentSearchMatch[]> => {
  const exactIds = query.exactIds.filter((id) => UUID.test(id))
  const vector = usableVector(query)
  if (take < 1 || (!query.lexical && !vector && exactIds.length === 0)) return []
  const releases = await releasedSearchVersions(prisma, scope)
  const released = [...releases.keys()]
  const armLimit = Math.min(Math.max(take * 4, MIN_ARM_LIMIT), MAX_ARM_LIMIT)

  const [exactRows, lexicalRows, semanticRows] = await Promise.all([
    exactIds.length > 0 ? runExactArm(prisma, scope, released, exactIds, take) : Promise.resolve([]),
    query.lexical ? runLexicalArm(prisma, scope, released, query.lexical, armLimit) : Promise.resolve([]),
    vector && query.embeddingModel
      ? runSemanticArm(prisma, scope, released, vector, query.embeddingModel, armLimit)
      : Promise.resolve([]),
  ])
  const grouped = groupFusedChunksByPage(fuseHybridCandidates({
    lexicalCandidates: toRankedCandidates(lexicalRows),
    semanticCandidates: toRankedCandidates(semanticRows),
  }), armLimit)
  const exact = new Set(exactRows.map((row) => row.id))
  // A page can surface from two versions when one is published between the
  // arms; the card read decides which one this viewer reads now.
  const groupsByPage = new Map<string, GroupedPageHit[]>()
  for (const group of grouped) groupsByPage.set(group.pageId, [...groupsByPage.get(group.pageId) ?? [], group])
  const order = [...exact, ...[...groupsByPage.keys()].filter((id) => !exact.has(id))].slice(0, take)
  if (order.length === 0) return []

  const admitted = new Map((await readAdmitted(prisma, scope, released, order)).map((row) => [row.id, row]))
  const pages = new Map((await prisma.knowledgePage.findMany({
    where: { id: { in: [...admitted.keys()] }, organizationId: scope.organizationId },
    include: pageInclude,
  })).map((page) => [page.id, page]))

  return order.flatMap((id): DocumentSearchMatch[] => {
    const row = admitted.get(id)
    const stored = pages.get(id)
    if (!row || !stored) return []
    // Candidate bytes belong to one immutable version: passages from a version
    // this viewer no longer reads are never shown as the current one's.
    const group = groupsByPage.get(id)?.find((candidate) => candidate.versionId === row.visibleVersionId)
    if (!group && !exact.has(id)) return []
    const record = mapPage(stored)
    const ordinary = projectReadableKnowledgePage(record, row.fullAccess, scope.disclosureViewer ?? null,
      scope.publishedOnly)
    const release = stored.publishedVersionId ? releases.get(stored.publishedVersionId) : undefined
    const page = release && (scope.publishedOnly || !ordinary) ? releasedProjectBodyProjection(record, release)
      : ordinary
    if (!page || page.latestVersion?.id !== row.visibleVersionId) return []
    return [{
      page, versionId: row.visibleVersionId, spaceName: row.spaceName, exact: exact.has(id),
      restricted: row.restricted,
      passages: row.restricted ? [] : group?.passages ?? [],
      wordPassage: row.restricted ? null : group?.wordPassages[0] ?? null,
      score: group?.score ?? 0,
    }]
  })
}

/** A hit's snippet: the best passage, windowed on the query; restricted content has none. */
export const documentSnippet = (match: DocumentSearchMatch, query: string): string => {
  if (match.restricted) return ''
  const best = match.passages[0]
  return best ? snippetAroundMatch(best.content, query) : match.page.title
}

/** The provider's ranked search (`searchPagesHybrid`), over the same admitted path. */
export const searchNativePagesHybrid = async (
  prisma: PrismaClient,
  input: HybridSearchPagesInput,
): Promise<KnowledgePageCursorPage<KnowledgeSearchHit>> => {
  const query = input.query.trim()
  if (!query) return { data: [], meta: { cursor: null, hasMore: false } }
  const matches = await searchDocumentMatches(prisma, input, {
    text: query,
    lexical: buildLexicalTsQuery(query),
    embedding: input.queryEmbedding,
    // A vector means something only in the space that made it: without the
    // model's name the meaning arm stays off rather than compare across models.
    embeddingModel: input.embeddingModel ?? null,
    exactIds: [],
  }, clampPageLimit(input.limit))
  return {
    data: matches.map((match) => ({
      page: match.page,
      snippet: documentSnippet(match, query),
      passages: match.passages,
      score: match.score,
    })),
    meta: { cursor: null, hasMore: false },
  }
}
