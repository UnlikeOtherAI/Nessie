import type { FinanceFactGroup } from '../../lib/interface/catalogue.generated'
import { entry, fin, group, own, type FinanceHelpGroup, type FinanceHelpKey, type FinanceHelpPageContent } from './content'
import { bankHelp } from './content-bank'
import { cashHelp } from './content-cash'
import { documentHelp } from './content-documents'
import { financeTaskMap, homeHelp } from './content-home'
import { payrollHelp } from './content-payroll'
import { ledgerHelp } from './content-ledger'
import { FINANCE_HELP_PAGES, type FinanceHelpPageId } from './pages'

/** A translator over {@link FinanceHelpKey}s. Web passes i18next; a native client passes its own. */
export type FinanceHelpText = (key: string, values?: Record<string, string>) => string

/**
 * One page's help as plain catalogue values: the web rail, a native renderer
 * and the page assistant all draw this same model.
 */
export type FinanceHelpModel = {
  pageId: FinanceHelpPageId
  title: string
  summary: string
  groups: FinanceFactGroup[]
}

export const financeHelpContent: Record<FinanceHelpPageId, FinanceHelpPageContent> = {
  ...homeHelp, ...cashHelp, ...bankHelp, ...documentHelp, ...ledgerHelp, ...payrollHelp,
}

const statusGlossary = group('words', [
  entry(fin('cash.unposted'), 'receipts.unposted'),
  entry(fin('cash.receiptHistory.posted'), 'receipts.posted'),
  entry(fin('cash.voided'), 'receipts.voided'),
  entry(fin('bank.matched'), 'common.bankMatch'),
  entry(fin('ledger.posted'), 'common.ledgerPosting'),
])
const glossaryPages = new Set<FinanceHelpPageId>(['accounts', 'accountLedger', 'transactions', 'receipts', 'reconciliation',
  'reports', 'ledgerStatements', 'ledger', 'ledgerHistory', 'ledgerSources', 'ledgerClose'])

const accessGroup = group('access', [
  entry(own('terms.access'), 'common.access'),
  entry(own('terms.assistant'), 'common.assistant'),
])

const translate = (t: FinanceHelpText, key: FinanceHelpKey, labels: Readonly<Record<string, FinanceHelpKey>>) =>
  t(key, Object.fromEntries(Object.entries(labels).map(([name, label]) => [name, t(label)])))

const factGroup = (t: FinanceHelpText, source: FinanceHelpGroup): FinanceFactGroup => ({
  id: source.id, title: t(source.title),
  facts: source.entries.map(item => ({ label: t(item.term), value: translate(t, item.text, item.labels) })),
})

export const financeHelpModel = (pageId: FinanceHelpPageId, t: FinanceHelpText): FinanceHelpModel => {
  const content = financeHelpContent[pageId]
  return {
    pageId, title: t(content.title), summary: t(content.summary),
    groups: [...content.groups, ...(glossaryPages.has(pageId) ? [statusGlossary] : []),
      accessGroup].map(source => factGroup(t, source)),
  }
}

/** Pages a program may ask about by name; `unknown` is only ever what an unmatched address shows. */
export const FINANCE_HELP_TOPICS = FINANCE_HELP_PAGES.filter(page => page !== 'unknown')
export const FINANCE_PAGE_GUIDE_NAME = 'finance_page_help'

/** What the assistant's page function accepts: nothing for the page on screen, or another page's id. */
export const FINANCE_HELP_GUIDE_SCHEMA = {
  type: 'object', additionalProperties: false,
  properties: { page: { type: 'string', enum: [...FINANCE_HELP_TOPICS] } },
}

const lines = (model: FinanceFactGroup) => ({
  title: model.title, items: model.facts.map(fact => fact.label + ': ' + fact.value),
})

/**
 * The same help, as the page assistant reads it. Written words only: it is
 * built from translations and a page kind, never from the team's records.
 */
export const financeHelpGuide = (current: FinanceHelpPageId, requested: FinanceHelpPageId, t: FinanceHelpText) => {
  const model = financeHelpModel(requested, t)
  const hasMap = model.groups.some(item => item.id === financeTaskMap.id)
  return {
    status: 'observed' as const,
    note: 'Written Nessie Finance help. It contains no financial records. Quote control names exactly as written.',
    pageOnScreen: current,
    help: { pageId: requested, title: model.title, summary: model.summary, sections: model.groups.map(lines) },
    ...(hasMap ? {} : { elsewhere: lines(factGroup(t, financeTaskMap)) }),
  }
}
