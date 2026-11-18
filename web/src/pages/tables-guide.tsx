// /docs/tables: Tables, a team's lists with typed columns kept in the team's
// own database. Words in the `tablesGuide` catalog; order and ids here
// (skills/product-docs/SKILL.md §3).
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { GuideSections, type GuideSection } from './guide'

const sections: GuideSection[] = [
  { id: 'where-to-find-it', key: 'find' },
  { id: 'table-or-spreadsheet', key: 'choose' },
  { id: 'make-a-table', key: 'create' },
  { id: 'import', key: 'import' },
  { id: 'edit-rows-and-columns', key: 'edit' },
  { id: 'filter-sort-summarise', key: 'filter' },
  { id: 'ask-a-question', key: 'ask' },
  { id: 'save-a-view', key: 'views' },
  { id: 'export', key: 'export' },
  { id: 'who-can-see-a-table', key: 'who' },
  { id: 'agents', key: 'agents' },
  { id: 'undo-and-history', key: 'undo' },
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
