import { z } from 'zod'
import type { ApiResponse } from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'
import { createPageContinuation } from '../pagination/continuation'
import type { KnowledgePageRecord } from '../knowledge/hooks'
import { SAVED_REPLY_LABEL } from './hooks'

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

/** A source export, never a URL crawl. All content remains in the chosen Knowledge audience. */
export const parseSavedReplyExport = (raw: string): SourceReply[] => {
  const rows = z.array(SourceReplySchema).min(1).max(1_000).parse(JSON.parse(raw))
  const ids = new Set<string>()
  for (const row of rows) {
    if (ids.has(row.sourceId)) throw new Error('Duplicate sourceId in reply export')
    ids.add(row.sourceId)
  }
  return rows
}

const contentHash = async (body: string): Promise<string> => {
  const bytes = new TextEncoder().encode(body)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('')
}

const sourceMetadata = (source: SourceReply, hash: string) => ({
  commsSavedReplyImport: {
    sourceId: source.sourceId,
    contentHash: hash,
    topic: source.topic,
    ...(source.sourceUrl ? { sourceUrl: source.sourceUrl } : {}),
    ...(source.author ? { author: source.author } : {}),
    ...(source.sourceVersion ? { sourceVersion: source.sourceVersion } : {}),
    ...(source.importedAt ? { importedAt: source.importedAt } : {}),
  },
})

const importedId = (page: KnowledgePageRecord): string | undefined => {
  const source = page.metadata?.commsSavedReplyImport
  if (typeof source !== 'object' || source === null || !('sourceId' in source)) return undefined
  return typeof source.sourceId === 'string' ? source.sourceId : undefined
}

export type SavedReplyImportResult = { created: number; updated: number; unchanged: number }

export const importSavedReplies = async (
  api: ApiClient,
  spaceId: string,
  rows: SourceReply[],
): Promise<SavedReplyImportResult> => {
  const existing = new Map<string, KnowledgePageRecord>()
  const continuation = createPageContinuation()
  let cursor: string | undefined
  do {
    const params = new URLSearchParams({ includeArchived: 'true', limit: '200' })
    if (cursor) params.set('cursor', cursor)
    const response: ApiResponse<KnowledgePageRecord[]> = await api.getPage(
      `/api/knowledge-base/spaces/${spaceId}/pages?${params}`,
    )
    cursor = continuation(response.meta)
    for (const page of response.data) {
      if (!page.labels.includes(SAVED_REPLY_LABEL)) continue
      const id = importedId(page)
      if (id) {
        if (existing.has(id)) throw new Error('Duplicate imported sourceId in Knowledge space')
        existing.set(id, page)
      }
    }
  } while (cursor)

  const result: SavedReplyImportResult = { created: 0, updated: 0, unchanged: 0 }
  const written: Array<{ id: string; sourceId: string; body: string }> = []
  for (const row of rows) {
    const current = existing.get(row.sourceId)
    const metadata = sourceMetadata(row, await contentHash(row.body))
    if (current) {
      if (current.status === 'archived') throw new Error('Archived reply must be reviewed in Knowledge')
      const previous = current.metadata?.commsSavedReplyImport
      const previousHash = typeof previous === 'object' && previous !== null && 'contentHash' in previous
        ? previous.contentHash : undefined
      if (typeof previousHash !== 'string' || !current.latestVersion?.body
        || await contentHash(current.latestVersion.body) !== previousHash) {
        throw new Error('Locally edited reply must be reviewed in Knowledge')
      }
      const sameContent = current.latestVersion?.body === row.body
      const sameSource = JSON.stringify(current.metadata?.commsSavedReplyImport)
        === JSON.stringify(metadata.commsSavedReplyImport)
      if (current.title === row.title && sameContent && sameSource) {
        result.unchanged += 1
        continue
      }
      const updated = await api.patch<KnowledgePageRecord>(`/api/knowledge-base/pages/${current.id}`, {
        title: row.title, body: row.body, metadata,
        labels: [...new Set([...current.labels, SAVED_REPLY_LABEL])],
        changeComment: 'Updated from selected saved reply export',
      })
      written.push({ id: updated.id, sourceId: row.sourceId, body: row.body })
      result.updated += 1
    } else {
      const created = await api.post<KnowledgePageRecord>(`/api/knowledge-base/spaces/${spaceId}/pages`, {
        title: row.title, body: row.body, metadata, labels: [SAVED_REPLY_LABEL],
        changeComment: 'Imported from selected saved reply export',
      })
      written.push({ id: created.id, sourceId: row.sourceId, body: row.body })
      result.created += 1
    }
  }
  for (const expected of written) {
    const saved = await api.get<KnowledgePageRecord>(`/api/knowledge-base/pages/${expected.id}`)
    if (saved.spaceId !== spaceId || saved.status !== 'draft'
      || saved.latestVersion?.body !== expected.body || importedId(saved) !== expected.sourceId) {
      throw new Error('Imported reply did not verify in Knowledge')
    }
  }
  return result
}
