import { useCopy, type Catalogs } from '../i18n/catalog'
import { linkTags } from '../i18n/link-tags'
import { GuideSections, type GuideSectionSpec } from './guide-section'

// The bank guide: read-only bank connections, statement import, matching,
// closing, reopening and match history. Checked against the admin's Finance
// screens and their en-GB labels.

/** The links a sentence on this page may carry, by tag. */
const tags = linkTags({
  financeAgents: '/docs/finance-agents',
  financeCash: '/docs/finance-cash',
})

const sections: GuideSectionSpec<keyof Catalogs['financeBank'] & string>[] = [
  { id: 'what-it-is-for', key: 'purpose' },
  { id: 'where-to-find-it', key: 'where' },
  { id: 'before-you-start', key: 'before' },
  { id: 'connect-bank', key: 'connect' },
  { id: 'import-statement', key: 'import' },
  { id: 'match-lines', key: 'match' },
  { id: 'close-statement', key: 'close' },
  { id: 'reopen-statement', key: 'reopen' },
  { id: 'match-history', key: 'history' },
  { id: 'what-the-words-mean', key: 'words' },
  { id: 'good-to-know', key: 'good' },
]

export const FinanceBankGuidePage = () => (
  <GuideSections copy={useCopy('financeBank')} sections={sections} tags={tags} />
)
