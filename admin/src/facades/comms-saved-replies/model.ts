import { z } from 'zod'

export const SAVED_REPLY_LABEL = 'comms-saved-reply'

const SourceReplySchema = z.object({
  sourceId: z.string().trim().min(1).max(200),
  title: z.string().trim().min(1).max(240),
  body: z.string().trim().min(1).max(100_000),
  topic: z.string().trim().min(1).max(200),
  sourceUrl: z.string().url().startsWith('https://').optional(),
  author: z.string().trim().min(1).max(200).optional(),
  sourceVersion: z.string().trim().min(1).max(100).optional(),
  importedAt: z.string().datetime().optional(),
}).strict()

export type SourceReply = z.infer<typeof SourceReplySchema>

export const validateSavedReplyRows = (input: unknown): SourceReply[] => {
  const rows = z.array(SourceReplySchema).max(1_000).parse(input)
  const ids = new Set<string>()
  for (const row of rows) {
    if (ids.has(row.sourceId)) throw new Error('Duplicate sourceId in reply export')
    ids.add(row.sourceId)
  }
  return rows
}

/** A source export, never a URL crawl. All content remains in the chosen Knowledge audience. */
export const parseSavedReplyExport = (raw: string): SourceReply[] => {
  const rows = validateSavedReplyRows(JSON.parse(raw))
  if (!rows.length) throw new Error('Reply export must contain at least one source')
  return rows
}

