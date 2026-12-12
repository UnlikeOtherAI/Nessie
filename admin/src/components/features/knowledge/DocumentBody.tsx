import { lazyDoorway } from '../../../lib/lazy-doorway'
import { isKnowledgeHtml } from '../../../lib/knowledge-body'
import { isDeepWaterReport } from '../../../lib/research-report'
import type { KnowledgePageRecord } from '../../../facades/knowledge/hooks'
import { MessageMarkdown } from '../../shared/MessageMarkdown'
import { PageNotesLayer } from './notes/PageNotesLayer'
import type { ReactNode } from 'react'

const ResearchReportReader = lazyDoorway(
  () => import('../deep-water/ResearchReportReader').then((module) => ({ default: module.ResearchReportReader })),
)
const RichTextContent = lazyDoorway(
  () => import('./RichTextContent').then((module) => ({ default: module.RichTextContent })),
)

/** Each source format reaches its own parser; Markdown never enters an HTML parser. */
export const DocumentBody = ({ page, canWrite, renderLink }: {
  page: KnowledgePageRecord
  canWrite: boolean
  renderLink?: (link: { href?: string; children: ReactNode }) => ReactNode
}) => {
  const version = page.publishedReadOnly ? page.publishedVersion : page.latestVersion
  if (!version?.body) return null
  if (isDeepWaterReport(page.metadata)) {
    const markdown = page.researchReader?.versionId === version.id
      ? page.researchReader.markdown
      : !isKnowledgeHtml(version.body) ? version.body : null
    if (markdown !== null) return <ResearchReportReader key={version.id} markdown={markdown} />
  }
  if (!isKnowledgeHtml(version.body)) {
    return <MessageMarkdown allowRemoteImages={false} renderInlineText={(text) => text} renderLink={renderLink}>
      {version.body}
    </MessageMarkdown>
  }
  if (page.publishedReadOnly) return <RichTextContent canCreate={false} html={version.body} />
  return <PageNotesLayer body={version.body} canWrite={canWrite} pageId={page.id}
    projectId={page.projectId} versionId={version.id} />
}
