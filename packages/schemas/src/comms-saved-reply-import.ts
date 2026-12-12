import { z } from 'zod'

export const SAVED_REPLY_LABEL = 'comms-saved-reply'
export const SAVED_REPLY_EXPORT_MAX_BYTES = 2_000_000
export const SavedReplyImportBodySchema = z.object({
  exportJson: z.string().min(1).max(SAVED_REPLY_EXPORT_MAX_BYTES),
}).strict()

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

type SourceReply = z.infer<typeof SourceReplySchema>

export class SavedReplyExportError extends Error {
  constructor(readonly code: 'INVALID_SAVED_REPLY_EXPORT' | 'SAVED_REPLY_IMPORT_CONFLICT', message: string) {
    super(message)
  }
}

/** Each source id may occur once. A source URL is provenance only. */
export const parseSavedReplyExport = (raw: string): SourceReply[] => {
  let rows: SourceReply[]
  try {
    rows = z.array(SourceReplySchema).min(1).max(1_000).parse(JSON.parse(raw))
  } catch {
    throw new SavedReplyExportError('INVALID_SAVED_REPLY_EXPORT', 'Use a JSON export with 1 to 1,000 saved replies.')
  }
  if (new Set(rows.map(row => row.sourceId)).size !== rows.length) {
    throw new SavedReplyExportError('INVALID_SAVED_REPLY_EXPORT', 'Duplicate sourceId in reply export.')
  }
  return rows
}

const contentHash = async (body: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
}

type ImportPage = {
  id: string
  title: string
  status: string
  labels: readonly string[]
  metadata?: Record<string, unknown> | null
  latestVersion?: { body?: string | null } | null
  revision: number
}
const sourceInfo = (page: Pick<ImportPage, 'metadata'>) => {
  const metadata = page.metadata?.commsSavedReplyImport
  return typeof metadata === 'object' && metadata !== null ? metadata as Record<string, unknown> : null
}

export const importedSavedReplyId = (page: Pick<ImportPage, 'metadata'>): string | undefined => {
  const id = sourceInfo(page)?.sourceId
  return typeof id === 'string' ? id : undefined
}

export type SavedReplyImportResult = { created: number; updated: number; unchanged: number }

/** Preflight every row before saving any drafts. Preserve existing local edits. */
export const planSavedReplyImport = async (rows: readonly SourceReply[], pages: readonly ImportPage[]) => {
  const existing = new Map<string, ImportPage>()
  for (const page of pages) {
    const id = importedSavedReplyId(page)
    if (!id || !page.labels.includes(SAVED_REPLY_LABEL)) continue
    if (existing.has(id)) {
      throw new SavedReplyExportError('SAVED_REPLY_IMPORT_CONFLICT', 'Duplicate imported sourceId in Knowledge space.')
    }
    existing.set(id, page)
  }
  return Promise.all(rows.map(async ({ title, body, ...source }) => {
    const record = { ...source, contentHash: await contentHash(body) }
    const current = existing.get(source.sourceId)
    const fields = { title, body, metadata: { commsSavedReplyImport: record } }
    if (!current) return { kind: 'create', fields: { ...fields, labels: [SAVED_REPLY_LABEL] } } as const
    if (current.status === 'archived') {
      throw new SavedReplyExportError('SAVED_REPLY_IMPORT_CONFLICT', 'Archived reply must be reviewed in Knowledge.')
    }
    const previous = sourceInfo(current)
    const previousBody = current.latestVersion?.body
    if (!previous || !previousBody || await contentHash(previousBody) !== previous.contentHash) {
      throw new SavedReplyExportError('SAVED_REPLY_IMPORT_CONFLICT',
        'Locally edited reply must be reviewed in Knowledge.')
    }
    const entries = Object.entries(record)
    const sameSource = Object.keys(previous).length === entries.length
      && entries.every(([key, value]) => previous[key] === value)
    if (current.title === title && previousBody === body && sameSource) return { kind: 'unchanged' } as const
    return {
      kind: 'update', pageId: current.id, expectedRevision: current.revision,
      fields: { ...fields, metadata: { ...current.metadata, ...fields.metadata }, labels: [...current.labels] },
    } as const
  }))
}
