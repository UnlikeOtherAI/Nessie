// /docs/documents: the guide to Documents — folders, spaces, documents, files,
// versions, sharing, linked tickets and agents (skills/product-docs/SKILL.md §3). The words
// are the `documents` catalog; the order, the heading ids and the screenshots
// are here. Spreadsheets and folder sync are separate jobs with pages of their own.
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { GuideSections, type GuideFigure, type GuideSection } from './guide'

const media = (name: string) => `/media/documents/${name}.webp`
const desktop = (key: string, name: string, width = 1280, height = 800): GuideFigure =>
  ({ height, key, src: media(name), width })
const narrow = (key: string, name: string, width: number, height: number): GuideFigure =>
  ({ height, key, narrow: true, src: media(name), width })
const phone = (key: string, name: string): GuideFigure =>
  ({ height: 844, key, phone: true, src: media(name), width: 390 })

const sections: GuideSection[] = [
  { id: 'where-to-find-it', key: 'find' },
  { id: 'before-you-start', key: 'before' },
  { figures: [desktop('columns', 'columns'), desktop('tree', 'tree'), desktop('list', 'list', 1280, 450)],
    id: 'browse', key: 'browse' },
  { id: 'find-a-document', key: 'search' },
  { id: 'places', key: 'places' },
  { figures: [narrow('newSpace', 'new-space', 896, 1448)], id: 'create-a-space', key: 'spaces',
    subsections: [{ id: 'space-settings', key: 'spaceSettings' }] },
  { figures: [desktop('newMenu', 'new-menu', 1800, 640)], id: 'create', key: 'create' },
  { id: 'write-and-publish', key: 'write' },
  { figures: [desktop('archive', 'archive', 1312, 612)], id: 'files', key: 'files' },
  { id: 'save-a-file-from-a-conversation', key: 'saveAttachment' },
  { figures: [desktop('website', 'website', 1920, 1200)], id: 'design-a-website', key: 'website',
    subsections: [{ id: 'html-mockups', key: 'websiteCode' }] },
  { id: 'wireframes', key: 'wireframes',
    subsections: [{ id: 'import-a-wireframe-package', key: 'wireframeImport' }] },
  { figures: [desktop('versions', 'version-history', 2064, 1568)], id: 'version-history', key: 'versions' },
  { id: 'comments-and-notes', key: 'comments' },
  { id: 'who-can-see-what', key: 'sharing',
    subsections: [
      { figures: [narrow('share', 'share', 912, 1048)], id: 'share-a-document', key: 'share' },
      { id: 'send-a-link', key: 'links' },
      { id: 'share-a-document-by-link', key: 'publicLinks' },
    ] },
  { figures: [desktop('menu', 'context-menu', 1292, 1076)], id: 'rename-move-delete', key: 'organise' },
  { figures: [narrow('select', 'select', 1312, 1568)], id: 'select-several', key: 'bulk' },
  { figures: [phone('phoneFolder', 'phone-folder'), phone('phoneDocument', 'phone-document')], id: 'on-your-phone', key: 'phone' },
  { id: 'download-a-file', key: 'download' },
  { figures: [desktop('project', 'project-docs')], id: 'project-docs', key: 'project' },
  { id: 'linked-tickets', key: 'linkedTickets' },
  { id: 'activity', key: 'activity' },
  { id: 'deep-research', key: 'research' },
  { id: 'agents', key: 'agents',
    subsections: [
      { id: 'ask-an-agent', key: 'agentsRead' },
      { id: 'review-agent-changes', key: 'agentsReview' },
      { id: 'who-is-here', key: 'agentsLive' },
    ] },
  { id: 'document-triggers', key: 'triggers' },
  { id: 'folder-sync', key: 'sync' },
  { id: 'words', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

const tags = linkTags({
  boards: '/docs/boards',
  connect: '/docs/connect',
  folderSync: '/docs/folder-sync',
  spreadsheets: '/docs/spreadsheets',
  tables: '/docs/tables',
})

export const DocumentsPage = () => {
  const copy = useCopy('documents')
  return (
    <>
      <p><Rich tags={tags} text={copy.intro} /></p>
      <GuideSections copy={copy} sections={sections} tags={tags} />
    </>
  )
}
