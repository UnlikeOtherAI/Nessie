import { htmlToPlainText } from '@nessie/schemas'
import type { KnowledgePageRecord } from './types.js'

/** Plain-text preview for page bodies, shared by published projections and search results. */
export const knowledgeBodyPreview = (body: string | null): string =>
  htmlToPlainText(body ?? '').split('\n').find(line => line.trim())?.trim().slice(0, 120) ?? ''

export const knowledgeVersionCaption = knowledgeBodyPreview

/** Only published bytes may caption a view that cannot read newer page metadata. */
export const publishedPageProjection = <T extends KnowledgePageRecord>(page: T, textFiles = false): T | null => {
  const version = page.publishedVersion
  if ((page.kind !== 'document' && !(textFiles && page.kind === 'file'))
    || !version || version.body === null || version.id !== page.publishedVersionId) return null
  const caption = knowledgeVersionCaption(version.body)
  return { ...page,
    title: caption, summary: null, metadata: null, labels: [], parentPageId: null, position: 0,
    status: 'published', latestVersion: version, publishedVersion: version,
    revision: 0, updatedAt: version.createdAt, taskId: null,
    mime: undefined, sizeBytes: undefined, shareCount: undefined, indexing: undefined, transfer: undefined,
    ...('childPageIds' in page ? { childPageIds: [] } : {}),
    publishedReadOnly: true,
  }
}
