import type { ApiResponse } from '@nessie/schemas'
import type { ApiClient } from '../../lib/api-client'
import { createPageContinuation } from '../pagination/continuation'
import type { KnowledgePageRecord } from '../knowledge/hooks'
import { SAVED_REPLY_LABEL, validateSavedReplyRows, type SourceReply } from './model'
export { parseSavedReplyExport, type SourceReply } from './model'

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

// JSONB does not preserve the export's object-property order. These receipts
// contain scalar strings; compare their fields rather than their JSON spelling.
const sameImportReceipt = (left: unknown, right: unknown): boolean =>
  typeof left === 'object' && left !== null && !Array.isArray(left)
  && typeof right === 'object' && right !== null && !Array.isArray(right)
  && Object.keys(left).length === Object.keys(right).length
  && Object.entries(left).every(([key, value]) => typeof value === 'string'
    && Object.hasOwn(right, key) && Reflect.get(right, key) === value)

export type SavedReplyImportResult = { created: number; updated: number; unchanged: number }

/** A list omits bodies; its selected owning read must still name the same record. */
const readSelectedReply = async (api: ApiClient, spaceId: string, listed: KnowledgePageRecord) => {
  const page = await api.get<KnowledgePageRecord>(`/api/knowledge-base/pages/${listed.id}`)
  if (!page || page.id !== listed.id || page.spaceId !== spaceId || page.deletedAt
    || page.kind !== 'document' || page.status !== listed.status || page.publishedReadOnly
    || page.title !== listed.title || page.publishedVersionId !== listed.publishedVersionId
    || !Array.isArray(page.labels) || !page.labels.every(label => typeof label === 'string')
    || !page.labels.includes(SAVED_REPLY_LABEL)
    || importedId(page) !== importedId(listed)
    || !sameImportReceipt(page.metadata?.commsSavedReplyImport, listed.metadata?.commsSavedReplyImport)
    || !listed.latestVersion?.id || page.latestVersion?.id !== listed.latestVersion.id
    || page.latestVersion?.pageId !== page.id
    || (listed.revision !== undefined && page.revision !== listed.revision)) {
    throw new Error('Selected reply changed or could not be read consistently in Knowledge')
  }
  return page
}

export const importSavedReplies = async (
  api: ApiClient,
  spaceId: string,
  rows: SourceReply[],
): Promise<SavedReplyImportResult> => {
  rows = validateSavedReplyRows(rows)
  const existing = new Map<string, KnowledgePageRecord>()
  const pageIds = new Set<string>()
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
      if (!page || typeof page.id !== 'string' || !page.id.trim() || pageIds.has(page.id) || page.spaceId !== spaceId
        || !Array.isArray(page.labels) || !page.labels.every(label => typeof label === 'string')
        || (page.metadata !== null && (typeof page.metadata !== 'object' || Array.isArray(page.metadata)))
        || !['draft', 'published', 'archived'].includes(page.status)) {
        throw new Error('Knowledge inventory contains an inconsistent page')
      }
      pageIds.add(page.id)
      if (!page.labels.includes(SAVED_REPLY_LABEL)) continue
      const id = importedId(page)
      if (page.metadata?.commsSavedReplyImport !== undefined && !id?.trim()) {
        throw new Error('Knowledge inventory contains an invalid imported sourceId')
      }
      if (id) {
        if (existing.has(id)) throw new Error('Duplicate imported sourceId in Knowledge space')
        existing.set(id, page)
      }
    }
  } while (cursor)

  const result: SavedReplyImportResult = { created: 0, updated: 0, unchanged: 0 }
  const plan: Array<{ row: SourceReply; metadata: Record<string, unknown>; current?: KnowledgePageRecord }> = []
  // Validate every selected existing record before even an earlier new source writes.
  for (const row of rows) {
    const listed = existing.get(row.sourceId)
    let current: KnowledgePageRecord | undefined
    if (listed) {
      if (listed.status === 'archived') throw new Error('Archived reply must be reviewed in Knowledge')
      current = await readSelectedReply(api, spaceId, listed)
      const previous = current.metadata?.commsSavedReplyImport
      const previousHash = typeof previous === 'object' && previous !== null && 'contentHash' in previous
        ? previous.contentHash : undefined
      if (typeof previousHash !== 'string' || typeof current.latestVersion?.body !== 'string'
        || await contentHash(current.latestVersion.body) !== previousHash) {
        throw new Error('Locally edited reply must be reviewed in Knowledge')
      }
      // Legacy import receipts do not retain the source title. A mismatch
      // cannot distinguish a source rename from a person's editorial rename.
      if (current.title !== row.title) throw new Error('Reply title must be reviewed in Knowledge')
    }
    const metadata = { ...current?.metadata, ...sourceMetadata(row, await contentHash(row.body)) }
    if (current) {
      const sameContent = current.latestVersion?.body === row.body
      const sameSource = sameImportReceipt(current.metadata?.commsSavedReplyImport, metadata.commsSavedReplyImport)
      if (sameContent && sameSource) {
        result.unchanged += 1
        continue
      }
      // Canonical human PATCH publishes changes to an already published page.
      // Import only updates drafts; publication stays with its owning editor.
      if (current.status === 'published') throw new Error('Published reply must be reviewed in Knowledge')
    }
    plan.push({ row, metadata, current })
  }

  const written: Array<{ id: string; sourceId: string; body: string; publishedVersionId: string | null }> = []
  for (const { row, metadata, current } of plan) {
    if (current) {
      const updated = await api.patch<KnowledgePageRecord>(`/api/knowledge-base/pages/${current.id}`, {
        title: row.title, body: row.body, metadata,
        labels: [...new Set([...current.labels, SAVED_REPLY_LABEL])],
        changeComment: 'Updated from selected saved reply export',
      }, current.revision === undefined ? undefined : { 'If-Match': String(current.revision) })
      written.push({ id: updated.id, sourceId: row.sourceId, body: row.body,
        publishedVersionId: current.publishedVersionId })
      result.updated += 1
    } else {
      const created = await api.post<KnowledgePageRecord>(`/api/knowledge-base/spaces/${spaceId}/pages`, {
        title: row.title, body: row.body, metadata, labels: [SAVED_REPLY_LABEL],
        changeComment: 'Imported from selected saved reply export',
      })
      written.push({ id: created.id, sourceId: row.sourceId, body: row.body, publishedVersionId: null })
      result.created += 1
    }
  }
  for (const expected of written) {
    const saved = await api.get<KnowledgePageRecord>(`/api/knowledge-base/pages/${expected.id}`)
    if (saved.spaceId !== spaceId || saved.status !== 'draft'
      || saved.publishedVersionId !== expected.publishedVersionId
      || saved.latestVersion?.body !== expected.body || importedId(saved) !== expected.sourceId) {
      throw new Error('Imported reply did not verify in Knowledge')
    }
  }
  return result
}
