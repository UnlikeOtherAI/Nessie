import { htmlToPlainText } from '@nessie/schemas'
import type { KnowledgePageRecord } from './types.js'

const knowledgeBodyText = (body: string | null | undefined): string => htmlToPlainText(body ?? '')

export const knowledgeVersionCaption = (body: string | null): string =>
  knowledgeBodyText(body).split('\n').find(line => line.trim())?.trim().slice(0, 120) ?? ''

/** A search result may quote only the version a published-only reader can open. */
export const publishedKnowledgeText = (page: { publishedVersion: { body: string | null } | null }): string =>
  knowledgeBodyText(page.publishedVersion?.body)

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
