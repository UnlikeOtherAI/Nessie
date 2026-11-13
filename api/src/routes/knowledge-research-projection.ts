import { htmlToMarkdown, type KnowledgePageRecord } from '@nessie/knowledge'

export type ResearchReaderProjection = { versionId: string; markdown: string }

/** Only call with the authorized page, after any published-body-only projection.
 * This is a read-only rendering of that version, never the original report artifact.
 * Published-only disclosures strip metadata deliberately; do not recover their
 * provenance from the unreadable page or fetch the run's immutable attachment.
 */
export const projectResearchReader = (
  page: Pick<KnowledgePageRecord, 'kind' | 'metadata' | 'latestVersion' | 'publishedVersion' | 'publishedReadOnly'>,
): ResearchReaderProjection | null => {
  if (page.kind !== 'document') return null
  const marked = [page.metadata?.deepWaterReport, page.metadata?.deepWaterSummary].some(marker =>
    typeof marker === 'object' && marker !== null && !Array.isArray(marker)
    && 'runId' in marker && typeof marker.runId === 'string' && marker.runId.trim().length > 0
    && 'reportFileId' in marker && typeof marker.reportFileId === 'string' && marker.reportFileId.trim().length > 0)
  if (!marked) return null
  const version = page.publishedReadOnly ? page.publishedVersion : page.latestVersion
  if (!version?.body) return null
  const html = /^\s*<(?:p|div|h[1-6]|ul|ol|blockquote|pre|table|section|hr|br|img)(?:\s|\/?>)/i.test(version.body)
  return { versionId: version.id, markdown: html ? htmlToMarkdown(version.body) : version.body }
}
