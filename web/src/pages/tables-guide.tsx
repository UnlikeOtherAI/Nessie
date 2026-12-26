// /docs/tables: Tables, a team's lists with typed columns kept in the team's
// own database. Words in the `tablesGuide` catalog; order, ids and pictures
// here (skills/product-docs/SKILL.md §3). The pictures are the real admin over
// the demo data of its Tables fixture (admin/e2e/tables).
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { GuideSections, type GuideFigure, type GuideSection } from './guide'

const desktop = (key: string, name: string): GuideFigure =>
  ({ height: 900, key, src: `/media/tables/${name}.webp`, width: 1280 })

const sections: GuideSection[] = [
  { id: 'where-to-find-it', key: 'find' },
  { id: 'table-or-spreadsheet', key: 'choose' },
  { figures: [desktop('create', 'new-table')], id: 'make-a-table', key: 'create' },
  { figures: [desktop('import', 'import-columns')], id: 'import', key: 'import' },
  { id: 'retry-skipped-rows', key: 'retryImport' },
  { id: 'edit-rows-and-columns', key: 'edit' },
  { id: 'set-up-a-column', key: 'column' },
  { figures: [desktop('filter', 'filter')], id: 'filter-sort-summarise', key: 'filter' },
  { id: 'ask-a-question', key: 'ask' },
  { id: 'edit-a-question-as-code', key: 'askCode' },
  { id: 'save-a-view', key: 'views' },
  { id: 'export', key: 'export' },
  { id: 'who-can-see-a-table', key: 'who' },
  { id: 'manage-a-table', key: 'manage' },
  { id: 'agents', key: 'agents' },
  { figures: [desktop('history', 'history')], id: 'undo-and-history', key: 'undo' },
  { id: 'good-to-know', key: 'good' },
]

const tags = linkTags({ agents: '/docs/agents', mcp: '/docs/mcp', spreadsheets: '/docs/spreadsheets' })

export const TablesGuidePage = () => {
  const copy = useCopy('tablesGuide')
  return (
    <>
      <p><Rich tags={tags} text={copy.intro} /></p>
      <GuideSections copy={copy} sections={sections} tags={tags} />
    </>
  )
}
