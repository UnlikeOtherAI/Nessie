import { releasedSearchVersions, releasedProjectBodyProjection } from './project-body-projection.js'
import { Prisma, type PrismaClient } from '@prisma/client'
import { knowledgeBodyPreview } from './published-page-projection.js'
import { clampLimit, parseCursor, trimPage } from './pagination.js'
import { normalizeLabels } from './native-labels.js'
import { mapPage, pageInclude } from './native-mappers.js'
import { readableSpaceIdsSqlForViewer } from './native-search-access.js'
import { readableSearchVersionJoin } from './readable-search-version.js'
import { projectReadableKnowledgePage } from './readable-page.js'
import type {
  KnowledgePageCursorPage,
  KnowledgeSearchHit,
  SearchPagesInput,
} from './types.js'

type SearchRow = {
  id: string
  snippet: string | null
  updatedAt: Date
  /** Every version readable: computed by the version join, so no page loads its whole history. */
  fullAccess: boolean
}

export const searchNativePages = async (
  prisma: PrismaClient,
  input: SearchPagesInput,
): Promise<KnowledgePageCursorPage<KnowledgeSearchHit>> => {
  const releases = await releasedSearchVersions(prisma, input)
  const limit = clampLimit(input.limit)
  const cursor = parseCursor(input.cursor)
  const query = input.query?.trim()
  const likeQuery = query ? `%${query}%` : null
  const labels = normalizeLabels(input.labels).map((label) => label.normalizedName)
  const spaceFilter = input.viewer
    ? readableSpaceIdsSqlForViewer(input.organizationId, input.viewer)
    : null
  const rows = await prisma.$queryRaw<SearchRow[]>(Prisma.sql`
    SELECT p.id, access.full_access AS "fullAccess",
           CASE WHEN access.full_access THEN p.updated_at ELSE visible_version.created_at END AS "updatedAt",
           CASE WHEN access.full_access THEN COALESCE(p.summary, p.title) ELSE visible_version.body END AS snippet
    FROM knowledge_pages p
    JOIN knowledge_spaces s ON s.id = p.space_id
    ${readableSearchVersionJoin(input.disclosureViewer, input.publishedOnly, [...releases.keys()])}
    WHERE p.organization_id = ${input.organizationId}::uuid
      AND (access.full_access OR visible_version.id IS NOT NULL)
      AND p.deleted_at IS NULL
      AND p.status <> 'archived'::"KnowledgePageStatus"
      AND s.deleted_at IS NULL
      ${input.projectId ? Prisma.sql`AND p.project_id = ${input.projectId}::uuid` : Prisma.empty}
      ${input.spaceId ? Prisma.sql`AND p.space_id = ${input.spaceId}::uuid` : Prisma.empty}
      ${input.taskId ? Prisma.sql`AND p.task_id = ${input.taskId}::uuid` : Prisma.empty}
      ${spaceFilter ? Prisma.sql`AND p.space_id IN (${spaceFilter})` : Prisma.empty}
      ${cursor
        ? Prisma.sql`
          AND (
            (CASE WHEN access.full_access THEN p.updated_at ELSE visible_version.created_at END) < ${cursor.cursorDate}
            OR ((CASE WHEN access.full_access THEN p.updated_at ELSE visible_version.created_at END) = ${cursor.cursorDate}
              AND p.id < ${cursor.cursorId}::uuid)
          )`
        : Prisma.empty}
      ${likeQuery
        ? Prisma.sql`
          AND (
            visible_version.body ILIKE ${likeQuery}
            OR (access.full_access AND (p.title ILIKE ${likeQuery}
            OR p.summary ILIKE ${likeQuery}
            OR EXISTS (
              SELECT 1 FROM page_labels pl
              WHERE pl.page_id = p.id
                AND pl.normalized_name ILIKE ${likeQuery.toLowerCase()}
            )))
          )`
        : Prisma.empty}
      ${labels.length > 0
        ? Prisma.sql`
          AND access.full_access AND p.id IN (
            SELECT pl.page_id
            FROM page_labels pl
            WHERE pl.normalized_name IN (${Prisma.join(labels)})
            GROUP BY pl.page_id
            HAVING COUNT(DISTINCT pl.normalized_name) = ${labels.length}
          )`
        : Prisma.empty}
    ORDER BY "updatedAt" DESC, p.id DESC
    LIMIT ${limit + 1}
  `)
  const fullAccess = new Map(rows.map((row) => [row.id, row.fullAccess]))
  // Only the latest and published versions: whether every version is readable
  // came from the query, so a page's history is never hydrated here.
  const pages = await prisma.knowledgePage.findMany({
    where: {
      id: { in: [...fullAccess.keys()] },
      organizationId: input.organizationId,
      deletedAt: null,
      status: { not: 'archived' },
    },
    include: pageInclude,
  })
  const readable = pages.map(page => {
    const release = page.publishedVersionId ? releases.get(page.publishedVersionId) : null
    const ordinary = projectReadableKnowledgePage(
      mapPage(page), fullAccess.get(page.id) === true, input.disclosureViewer ?? null, input.publishedOnly,
    )
    return release && (input.publishedOnly || !ordinary)
      ? releasedProjectBodyProjection(mapPage(page), release) : ordinary
  })
  const pagesById = new Map(readable.filter(page => page !== null).map(page => [page.id, page]))
  const hits: Array<KnowledgeSearchHit & { id: string; updatedAt: string }> = rows
    .map((row) => {
      const page = pagesById.get(row.id)
      return page
        ? {
            id: row.id,
            updatedAt: row.updatedAt.toISOString(),
            page,
            snippet: page.publishedReadOnly ? knowledgeBodyPreview(page.publishedVersion?.body ?? '') : row.snippet ?? page.title,
          }
        : null
    })
    .filter((hit): hit is KnowledgeSearchHit & { id: string; updatedAt: string } => hit !== null)
  const page = trimPage(hits, limit)
  return {
    data: page.data.map(({ page: hitPage, snippet }) => ({ page: hitPage, snippet })),
    meta: page.meta,
  }
}
