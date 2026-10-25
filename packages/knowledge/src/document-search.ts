import { Prisma, type PrismaClient } from '@prisma/client'

export type DocumentSectionHit = {
  sectionIndex: number; pageNumber: number | null; startOffset: number; endOffset: number
  content: string; matchExcerpt?: string
}

/** A literal phrase may straddle a section boundary. Keep original sections intact and return a separate excerpt. */
export const searchDocumentSections = async (prisma: PrismaClient, input: {
  extractionId: string; query: string; section: number; take: number; skip: number
}): Promise<{ rows: DocumentSectionHit[]; totalMatches: number }> => {
  const source = Prisma.sql`
    WITH candidates AS (
      SELECT s.*, RIGHT(s.content, 300) AS tail,
        CASE WHEN s.page_number IS NOT DISTINCT FROM n.page_number
          THEN COALESCE(LEFT(n.content, 300), '') ELSE '' END AS head
      FROM document_sections s
      LEFT JOIN document_sections n ON n.extraction_id = s.extraction_id AND n.section_index = s.section_index + 1
      WHERE s.extraction_id = ${input.extractionId}::uuid AND s.section_index >= ${input.section}
    ), positions AS (
      SELECT *, STRPOS(LOWER(content), LOWER(${input.query})) AS native_at,
        STRPOS(LOWER(tail || head), LOWER(${input.query})) AS boundary_at
      FROM candidates
    ), matches AS (
      SELECT * FROM positions WHERE native_at > 0 OR (
        boundary_at > 0 AND boundary_at <= CHAR_LENGTH(tail)
        AND boundary_at + CHAR_LENGTH(${input.query}) - 1 > CHAR_LENGTH(tail)
      )
    )
  `
  const [rows, counts] = await Promise.all([
    prisma.$queryRaw<DocumentSectionHit[]>(Prisma.sql`${source}
      SELECT section_index AS "sectionIndex", page_number AS "pageNumber", start_offset AS "startOffset",
        end_offset AS "endOffset", content,
        CASE WHEN native_at > 0 THEN SUBSTRING(content FROM GREATEST(1, native_at - 100) FOR 450)
          ELSE SUBSTRING(tail || head FROM GREATEST(1, boundary_at - 100) FOR 450) END AS "matchExcerpt"
      FROM matches ORDER BY section_index ASC LIMIT ${input.take + 1} OFFSET ${input.skip}
    `),
    prisma.$queryRaw<Array<{ count: bigint }>>(Prisma.sql`${source} SELECT COUNT(*) AS count FROM matches`),
  ])
  return { rows, totalMatches: Number(counts[0]?.count ?? 0) }
}
