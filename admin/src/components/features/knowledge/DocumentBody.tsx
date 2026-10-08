import { isKnowledgeHtml } from '../../../lib/knowledge-body'
import { isDeepWaterReport } from '../../../lib/research-report'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { MessageMarkdown } from '../channels/MessageMarkdown'
import { ResearchReportReader } from '../deep-water/ResearchReportReader'
import { PageNotesLayer } from './notes/PageNotesLayer'

/** Each source format reaches its own parser; Markdown never enters an HTML parser. */
export const DocumentBody = ({ page, canWrite }: { page: KnowledgePageRecord; canWrite: boolean }) => {
  const version = page.latestVersion
  if (!version?.body) return null
  if (isDeepWaterReport(page.metadata) && !isKnowledgeHtml(version.body)) {
    return <ResearchReportReader key={version.id} markdown={version.body} />
  }
  if (!isKnowledgeHtml(version.body)) {
    return <MessageMarkdown allowRemoteImages={false} renderInlineText={(text) => text}>{version.body}</MessageMarkdown>
  }
  return <PageNotesLayer body={version.body} canWrite={canWrite} pageId={page.id} versionId={version.id} />
}
