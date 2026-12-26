// /docs/spreadsheets: creating, importing, editing, versioning and exporting
// a spreadsheet in Documents. Words in the `spreadsheets` catalog; order, ids
// and screenshots here (skills/product-docs/SKILL.md §3).
import { useCopy } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { Rich } from '../i18n/rich'
import { GuideSections, type GuideSection } from './guide'

const sections: GuideSection[] = [
  { id: 'where-to-find-it', key: 'find' },
  { id: 'create-a-spreadsheet', key: 'create' },
  { id: 'import', key: 'import' },
  { id: 'open-as-spreadsheet', key: 'openFile' },
  { figures: [{ height: 800, key: 'grid', src: '/media/documents/spreadsheet.webp', width: 1280 }],
    id: 'work-in-the-grid', key: 'edit' },
  { id: 'formulas-and-sheets', key: 'formulas' },
  { figures: [{ height: 844, key: 'phone', phone: true, src: '/media/documents/spreadsheet-phone.webp', width: 390 }],
    id: 'together', key: 'together' },
  { id: 'versions', key: 'versions' },
  { id: 'export', key: 'export' },
  { id: 'agents', key: 'agents' },
  { id: 'good-to-know', key: 'good' },
]

const tags = linkTags({
  documents: '/docs/documents#who-can-see-what',
  tables: '/docs/tables#import',
  downloads: '/docs/documents#download-a-file',
})

export const SpreadsheetsPage = () => {
  const copy = useCopy('spreadsheets')
  return (
    <>
      <p><Rich tags={tags} text={copy.intro} /></p>
      <GuideSections copy={copy} sections={sections} tags={tags} />
    </>
  )
}
