import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { siteAgentCapabilitiesFit } from '@nessie/site-agent-browser'
import type { SiteAgentPage } from '@nessie/schemas'
import { cashAreas } from '../src/facades/finance-cash/presentation'
import { financeAssistantGuideText, financeGuideCall, readFinanceAssistantGuide }
  from '../src/facades/finance-help/assistant-reply'
import { financeHelpContent, financeHelpGuide, financeHelpModel, type FinanceHelpText }
  from '../src/facades/finance-help/model'
import { financePageHelp } from '../src/facades/finance-help/page-help'
import { FINANCE_HELP_PAGES, financeHelpPage, type FinanceHelpPageId } from '../src/facades/finance-help/pages'
import { FINANCE_PAGE_GUIDE_DESCRIPTION, financePageGuide }
  from '../src/components/features/finance/help/useFinancePageGuide'
import i18n from '../src/i18n/i18n'
import { LANGUAGES } from '../src/i18n/languages'
import { siteAgentObservationRoots, siteAgentOffersRoute } from '../src/navigation/site-agent-route'

const record = '6f1c2f0a-7a5b-4c7e-9d3e-1b2a3c4d5e6f'
const locales = LANGUAGES.map(language => language.code)
const text = (locale: string) => i18n.getFixedT(locale) as unknown as FinanceHelpText

/** Every live address a person can stand on, with the page whose help it must show. */
const addresses: [path: string, search: string, page: FinanceHelpPageId][] = [
  ['/finance', '', 'home'], ['/finance/live', '', 'home'],
  ['/admin/finance', '', 'bankConnections'], ['/admin/finance', '?section=banks', 'bankConnections'],
  ['/admin/finance', '?section=reporting', 'preferences'], ['/admin/finance', '?section=labels', 'preferences'],
  ['/admin/finance', '?section=issuer', 'issuer'], ['/admin/finance', '?section=ledger', 'ledgerAccount'],
  ['/finance/live/cash/accounts', '', 'accounts'],
  [`/finance/live/cash/accounts/${record}`, '', 'accountLedger'],
  ['/finance/live/cash/transactions', '?categoryId=' + record, 'transactions'],
  [`/finance/live/cash/transactions/${record}`, '', 'transaction'],
  ['/finance/live/cash/receipts', '', 'receipts'], [`/finance/live/cash/receipts/${record}`, '', 'receipt'],
  ['/finance/live/cash/suppliers', '', 'suppliers'], [`/finance/live/cash/suppliers/${record}`, '', 'supplier'],
  ['/finance/live/cash/suppliers/bills', '?since=2026-01-02', 'unpaidBills'],
  [`/finance/live/cash/suppliers/${record}`, '?bill=' + record, 'supplierBill'],
  ['/finance/live/cash/reconciliation', '', 'reconciliation'],
  ['/finance/live/cash/reconciliation', '?tab=statements', 'reconciliation'],
  ['/finance/live/cash/reconciliation/import', '?tab=statements', 'statementImport'],
  [`/finance/live/cash/reconciliation/${record}`, '?tab=unmatched', 'statementLine'],
  [`/finance/live/cash/reconciliation/${record}`, '?tab=matched', 'statementLine'],
  [`/finance/live/cash/reconciliation/${record}`, '?tab=statements', 'statement'],
  ['/finance/live/cash/schedules', '', 'schedules'], [`/finance/live/cash/schedules/${record}`, '', 'schedule'],
  ['/finance/live/cash/templates', '', 'templates'], [`/finance/live/cash/templates/${record}`, '', 'template'],
  ['/finance/live/cash/reports', '', 'reports'], ['/finance/live/cash/preferences', '', 'preferences'],
  ['/finance/live/cash/reports', '?view=cash', 'reports'],
  ['/finance/live/cash/reports', '?view=accounting&from=2026-02-01&until=2026-02-28', 'ledgerStatements'],
  ['/finance/live/cash/reports', '?view=accounting&statement=balance_sheet', 'ledgerStatements'],
  ['/finance/live/cash/reports', '?view=accounting&statement=earnings&throughSequence=15', 'ledgerStatements'],
  ...['closing', 'period', 'prior'].map((mode): [string, string, FinanceHelpPageId] =>
    ['/finance/live/cash/reports', '?view=accounting&account=' + record + '&mode=' + mode, 'ledgerStatementActivity']),
  ['/finance/live/cash/reports', '?view=accounting&account=' + record, 'ledgerStatements'],
  ['/finance/live/general-ledger', '', 'ledger'],
  ['/finance/live/general-ledger', '?proposal=' + record, 'ledgerProposal'],
  ['/finance/live/general-ledger/accounts', '', 'ledger'],
  ['/finance/live/general-ledger/accounts/new', '', 'ledgerAccount'],
  ['/finance/live/general-ledger/history', '?accountId=' + record, 'ledgerHistory'],
  ['/finance/live/general-ledger/sources', '?from=2026-02-01&until=2026-02-28&throughSequence=15', 'ledgerSources'],
  ['/finance/live/general-ledger/close', '', 'ledgerClose'],
  ['/finance/live/general-ledger/journals/new', '', 'ledgerNewJournal'],
  ['/finance/live/general-ledger/journals/' + record, '?throughSequence=15', 'ledgerJournal'],
  ['/finance/live/clients', '?role=person', 'clients'],
  [`/finance/live/clients/deepcrm/${record}/${record}/${record}/record-1`, '', 'client'],
  ['/finance/live/drafts', '', 'drafts'], [`/finance/live/drafts/${record}`, '?tab=lines', 'draft'],
  ['/finance/live/issuer', '?tab=series', 'issuer'],
  ['/finance/live/invoices', '', 'invoices'], [`/finance/live/invoices/${record}`, '', 'invoice'],
  ['/finance/live/invoices/preparations', '', 'invoicePreparations'],
  [`/finance/live/invoices/preparations/${record}`, '', 'invoicePreparation'],
  ['/finance/live/credits', '', 'credits'], [`/finance/live/credits/${record}`, '', 'credit'],
  ['/finance/live/credits/preparations', '', 'creditPreparations'],
  [`/finance/live/credits/preparations/${record}`, '', 'creditPreparation'],
  ['/finance/live/settlements', '', 'settlements'], [`/finance/live/settlements/${record}`, '', 'settlement'],
  ['/finance/live/me', '', 'employee'],
  ['/finance/live/me/payslips/sample-record', '', 'ownPayslip'],
  ['/finance/live/me/receipts/new', '', 'employeeReceipt'],
  ['/finance/live/me/receipts/sample-record', '', 'employeeReceipt'],
  ['/finance/live/payroll', '', 'payroll'],
  ['/finance/live/payroll/runs/new', '', 'payRunStart'],
  ['/finance/live/payroll/runs/sample-record', '', 'payRun'],
  ['/finance/live/payroll/runs/sample-record/correct', '', 'payRunCorrection'],
  ['/finance/live/payroll/runs/sample-record/people/sample-record', '', 'payEntry'],
  ['/finance/live/payroll/runs/sample-record/import', '', 'payAmountsImport'],
  ['/finance/live/payroll/people', '', 'payPeople'],
  ['/finance/live/payroll/people/new', '', 'payPerson'],
  ['/finance/live/payroll/people/import', '', 'payPeopleImport'],
  ['/finance/live/payroll/people/sample-record', '', 'payPerson'],
  ['/finance/live/payroll/payslips/sample-record', '', 'staffPayslip'],
  ['/finance/live/payroll/time', '', 'payTime'],
  ['/finance/live/month-end', '', 'monthEnd'],
  ['/finance/live/compliance', '', 'compliance'],
  ['/finance/live/nonsense', '', 'unknown'], ['/finance/live/cash/nonsense', '', 'unknown'],
]

test('source check: every Finance route and tab variant written in the router has its own help page', () => {
  for (const [path, search, page] of addresses) {
    assert.equal(financeHelpPage(path, search), page, path + search)
    assert.equal(siteAgentOffersRoute(path), true, path)
  }
  assert.deepEqual([...new Set(addresses.map(([, , page]) => page))].sort(), [...FINANCE_HELP_PAGES].sort())

  const router = readFileSync(new URL('../src/router-finance-routes.tsx', import.meta.url), 'utf8')
  const routes = [...router.matchAll(/path: '(\/finance[^']*)'/g)].map(match => match[1]!)
    .filter(path => path !== '/finance/live/*')
  assert.ok(routes.length >= 18, 'The router still declares the live Finance routes')
  for (const route of routes) {
    const areas = route.includes(':cashArea') ? cashAreas
      : route.includes(':ledgerArea') ? ['accounts', 'history', 'sources', 'close'] : ['']
    for (const area of areas) {
      const path = route.replace(':cashArea', area).replace(':ledgerArea', area)
        .replace(':provider', 'deepcrm').replace(/:\w+/g, record)
      if (path.includes(`/reports/${record}`) || path.includes(`/preferences/${record}`)) continue
      assert.notEqual(financeHelpPage(path), 'unknown', path)
    }
  }
})

test('every help page is complete in every language and quotes real control names', () => {
  const referenced = new Set<string>()
  for (const content of Object.values(financeHelpContent)) {
    for (const item of [content.title, content.summary]) referenced.add(item)
    for (const group of content.groups) {
      referenced.add(group.title)
      for (const entry of group.entries) {
        for (const key of [entry.term, entry.text, ...Object.values(entry.labels)]) referenced.add(key)
      }
    }
  }
  for (const locale of locales) {
    for (const key of referenced) assert.ok(i18n.exists(key, { lng: locale }), `${locale} is missing ${key}`)
    for (const page of FINANCE_HELP_PAGES) {
      const model = financeHelpModel(page, text(locale))
      assert.ok(model.groups.length >= 1 && model.summary.length > 20, `${locale} ${page} is empty`)
      const words = JSON.stringify(model)
      assert.equal(words.includes('{{'), false, `${locale} ${page} has an unfilled control name`)
      for (const group of model.groups) {
        assert.ok(group.facts.length, `${locale} ${page}/${group.id} is empty`)
        assert.equal(new Set(group.facts.map(fact => fact.label)).size, group.facts.length,
          `${locale} ${page}/${group.id} repeats a term`)
      }
    }
  }
})

test('source check: the guide link is a page the website’s list writes, not one it only redirects', () => {
  const pages = readFileSync(new URL('../../web/src/pages/docs-pages.ts', import.meta.url), 'utf8')
  const { guide } = financePageHelp('home', text('en-GB'))
  assert.ok(guide)
  assert.match(pages, new RegExp(`docsGuide\\('${new URL(guide).pathname}'`))
  assert.equal(new URL(guide).hash, '')
})

test('the help names the control a person sees for the common tasks', () => {
  const t = text('en-GB')
  const guide = (page: FinanceHelpPageId) => JSON.stringify(financeHelpGuide(page, page, t))
  assert.match(guide('statementImport'), /Review import/)
  assert.match(guide('statementImport'), /Import statement/)
  assert.match(guide('statementImport'), /Eligible transactions.{0,220}Match transaction.{0,650}Close statement/)
  assert.match(guide('statement'), /Close statement/)
  assert.match(guide('reconciliation'), /Eligible transactions.{0,100}same signed amount.{0,45}Match transaction/)
  assert.match(guide('reconciliation'), /Match transaction.{0,140}Open Transactions/)
  assert.match(guide('reconciliation'), /Difference.{0,25}zero.{0,100}last closed statement.{0,60}Close statement/)
  assert.match(guide('reports'), /Freeze export/)
  assert.match(guide('receipt'), /Price on receipt.{0,120}Including VAT.{0,100}Before VAT/)
  assert.match(guide('receipt'), /Expense category.{0,100}“Use”.{0,120}Choose a category.{0,100}Save category/)
  assert.match(guide('receipt'), /Suggest category.{0,100}reads the saved original.{0,100}Choose a category/)
  assert.match(guide('receipt'), /cannot read the image.{0,100}Choose a category.{0,100}Save category/)
  assert.match(guide('receipt'), /Change category.{0,150}Save category.{0,150}Edit categories and tags/)
  assert.match(guide('receipt'), /Suggest again.{0,260}Add categories/)
  assert.match(guide('receipt'), /create one in “Finance settings”/)
  assert.match(guide('reports'), /no saved exchange rate.{0,30}“Finance settings”/)
  assert.match(guide('settlements'), /Record received money/)
  assert.match(guide('settlement'), /Allocate to an invoice/)
  assert.match(guide('home'), /Bank reconciliation.{0,20}Import statement/)
  assert.match(guide('home'), /Open the saved receipt.{0,120}Suggest category.{0,100}Save category/)
  assert.match(guide('credit'), /issued credit note.{0,35}Allocate to an invoice.{0,60}Record an observed refund/)
  const czech = JSON.stringify(financeHelpGuide('statementImport', 'statementImport', text('cs')))
  assert.match(czech, new RegExp(i18n.getFixedT('cs')('finance:bank.saveImport')))
})

test('the owning page guide covers optional suggestions, existing debits and bank periods without activity', () => {
  const instructions = (page: FinanceHelpPageId, t: FinanceHelpText) =>
    financeHelpGuide(page, page, t).help.sections.flatMap(section => section.items).join('\n')
  for (const locale of locales) {
    const t = text(locale)
    const controls: [FinanceHelpPageId, string[]][] = [
      ['receipts', ['finance:cash.receiptCategory.skipOnUpload', 'finance:cash.receiptCategory.suggest']],
      ['supplierBill', ['finance:payables.paymentSource', 'finance:payables.linkDebit', 'finance:payables.newDebit',
        'finance:payables.detachDebit']],
      ['statementLine', ['finance:bank.combine', 'finance:bank.matchSelected', 'finance:bankHistory.before',
        'finance:bankHistory.after', 'emailTriggerReplies:decline']],
    ]
    for (const [page, keys] of controls) {
      const rendered = instructions(page, t)
      for (const key of keys) assert.ok(rendered.includes(t(key)), `${locale} ${page} must name ${key}`)
    }
  }
  const t = text('en-GB')
  assert.match(instructions('receipts', t), /after the receipt is saved.{0,70}confirm the category/)
  assert.match(instructions('supplierBill', t), /Link a recorded debit.{0,40}existing cash entry/)
  assert.match(instructions('statementImport', t), /only the header row/)
  assert.match(instructions('statementImport', t), /new end date.{0,55}previous statement’s closing balance.{0,40}opening balance/)
  assert.match(instructions('statementLine', t), /at least two unmatched entries.{0,45}same account and currency/)
})

test('an observed Finance Help extract is bounded to the guide and cannot dispatch any other capability', async () => {
  const definition = financePageGuide('reports', text('en-GB'))
  const origin = 'https://app.nessie.works'
  const page: SiteAgentPage = {
    instanceId: record, epoch: record, routeTemplate: '/finance/live/cash/:cashArea', title: 'Finance',
    text: 'private sentinel', capabilityFingerprint: 'f'.repeat(64), capabilityStatus: 'ready',
    tools: [{ name: 'page_tool_execute', description: 'Execute a page capability', inputSchema: {} }],
    capabilities: [{ ref: 'guide', scope: { ref: 'help', name: '' }, name: definition.name, description: definition.description,
      annotations: definition.annotations, inputSchema: definition.inputSchema }],
  }
  const call = financeGuideCall(page, origin, origin)
  assert.ok(call)
  assert.deepEqual(call.arguments.arguments, {})
  assert.equal(financeGuideCall(page, 'https://unrelated.test', origin), undefined)
  assert.equal(financeGuideCall({ ...page, routeTemplate: '/admin' }, origin, origin), undefined)
  assert.equal(financeGuideCall({ ...page, capabilities: [{ ...page.capabilities[0]!, scope: undefined }] },
    origin, origin), undefined)
  assert.equal(financeGuideCall(page, origin, origin, { name: 'page_click', arguments: { ref: 'guide' } }), undefined)
  assert.equal(financeGuideCall(page, origin, origin, { ...call, arguments: { ...call.arguments, ref: 'write' } }), undefined)
  assert.equal(financeGuideCall(page, origin, origin, { ...call, arguments: { ...call.arguments,
    arguments: { page: 'unknown' } } }), undefined)
  assert.equal(financeGuideCall(page, origin, origin,
    { ...call, arguments: { ...call.arguments, capabilityFingerprint: 'e'.repeat(64) } }), undefined)

  const value = await definition.execute({}, { signal: new AbortController().signal })
  assert.equal(readFinanceAssistantGuide(call, { status: 'failed', value }), undefined)
  assert.equal(readFinanceAssistantGuide({ ...call, arguments: { ...call.arguments, arguments: { page: 'receipt' } } },
    { status: 'dispatched', value }), undefined)
  const guide = readFinanceAssistantGuide(call, { status: 'dispatched', value })
  assert.ok(guide)
  const reply = financeAssistantGuideText(guide)
  assert.match(reply, /From.{0,40}Through.{0,90}Apply period/)
  assert.match(reply, /Freeze export.{0,155}CSV/)
  assert.doesNotMatch(reply, /private sentinel|Choose a real client|Where things are/)
  assert.ok(reply.length < 4_000)
  const bank = financeHelpGuide('reconciliation', 'reconciliation', text('en-GB'))
  const imported = financeHelpGuide('reconciliation', 'statementImport', text('en-GB'))
  const bankGuide = readFinanceAssistantGuide(call, { status: 'dispatched', value: bank })
  const importCall = { ...call, arguments: { ...call.arguments, arguments: { page: 'statementImport' as const } } }
  const importGuide = readFinanceAssistantGuide(importCall, { status: 'dispatched', value: imported })
  assert.ok(bankGuide && importGuide)
  const fullWorkflow = financeAssistantGuideText(bankGuide, importGuide, bankGuide)
  for (const control of ['Eligible transactions', 'Match transaction', 'Difference', 'Close statement', 'Review import']) {
    assert.ok(fullWorkflow.includes(control), control)
  }
  assert.equal(fullWorkflow.split('**Bank reconciliation**').length, 2)
})

test('ledger and statement help name posting, export and recovery controls without sharing the report selection', async () => {
  const t = text('en-GB')
  const onPage = (page: FinanceHelpPageId) => JSON.stringify(financeHelpGuide(page, page, t).help)
  assert.match(onPage('ledger'), /Set up books.{0,100}Book currency.{0,40}First accounting date/)
  assert.match(onPage('ledgerSources'), /Posted after this report.{0,160}saved position/)
  assert.match(onPage('ledgerSources'), /Reason for the adjustment.{0,200}original source date and its recorded rate/)
  assert.match(onPage('ledgerNewJournal'), /Debit and credit totals must match.{0,80}open period/)
  assert.match(onPage('ledgerClose'), /Close period.{0,45}Close through \(inclusive\).{0,40}Reason/)
  assert.match(onPage('ledgerClose'), /reviewed the unposted source records.{0,140}all source types/)
  const approval = financeHelpPage('/finance/live/general-ledger', '?proposal=' + record)
  assert.match(onPage(approval), /Approve.{0,180}Decline.{0,120}View saved record/)
  assert.equal(onPage(approval).includes(record), false)
  assert.match(onPage('ledgerJournal'), /View original journal.{0,80}View reversal/)
  const statement = onPage('ledgerStatements')
  assert.match(statement, /Apply period.{0,45}From.{0,25}Through/)
  assert.match(statement, /Balance sheet.{0,150}Prior earnings.{0,45}Period earnings/)
  assert.match(statement, /Keep this version in the link.{0,200}CSV.{0,100}JSON/)
  assert.doesNotMatch(statement, /Freeze export/)
  const current = financeHelpPage('/finance/live/cash/reports', '?view=accounting&account=' + record
    + '&mode=period&bookId=' + record + '&throughSequence=818241&from=2021-08-17&until=2021-08-31')
  const result = await financePageGuide(current, t).execute({}, { signal: new AbortController().signal })
  const guide = JSON.stringify(result)
  assert.match(guide, /ledgerStatementActivity/)
  assert.match(guide, /posting row.{0,130}Back to statements.{0,170}Try again/)
  for (const privateValue of [record, '818241', '2021-08-17', '2021-08-31']) {
    assert.equal(guide.includes(privateValue), false, 'Help must not contain the selected record or report values')
  }
})

test('the assistant page function is small, read-only and free of record values', async () => {
  for (const locale of locales) {
    const definition = financePageGuide('reconciliation', text(locale))
    assert.equal(siteAgentCapabilitiesFit([definition]), 'ready')
    for (const page of FINANCE_HELP_PAGES) {
      const result = await definition.execute({ page }, { signal: new AbortController().signal })
      const bytes = new TextEncoder().encode(JSON.stringify(result)).byteLength
      assert.ok(bytes <= 24_000, `${locale} ${page} guide is ${bytes} bytes`)
    }
  }
  assert.ok(FINANCE_PAGE_GUIDE_DESCRIPTION.length <= 500)
  const page = financeHelpPage(`/finance/live/cash/suppliers/${record}`, '?bill=' + record)
  const definition = financePageGuide(page, text('en-GB'))
  assert.deepEqual(definition.annotations,
    { readOnlyHint: true, consequentialHint: false, untrustedContentHint: true })
  assert.equal(definition.pageIndependent, true, 'A live page redraw must not cancel reading written help')
  const signal = new AbortController().signal
  const current = await definition.execute({}, { signal }) as ReturnType<typeof financeHelpGuide>
  assert.equal(current.pageOnScreen, 'supplierBill')
  assert.equal(current.help.pageId, 'supplierBill')
  assert.ok('elsewhere' in current, 'A task on another page is still findable')
  assert.equal(JSON.stringify(current).includes(record), false)
  const other = await definition.execute({ page: 'reports' }, { signal }) as ReturnType<typeof financeHelpGuide>
  assert.equal(other.pageOnScreen, 'supplierBill')
  assert.equal(other.help.pageId, 'reports')
  const payroll = await definition.execute({ page: 'payroll' }, { signal }) as ReturnType<typeof financeHelpGuide>
  assert.equal(payroll.help.pageId, 'payroll')
  assert.equal(payroll.pageOnScreen, 'supplierBill')
  for (const page of ['private-payroll-record', 'unknown']) {
    assert.deepEqual(await definition.execute({ page }, { signal }),
      { status: 'failed', error: 'finance_page_unknown' })
  }
  const topics = (definition.inputSchema.properties as { page: { enum: string[] } }).page.enum
  assert.equal(topics.includes('unknown'), false)
  assert.equal(topics.length, FINANCE_HELP_PAGES.length - 1)
  const unmatched = financePageGuide('unknown', text('en-GB'))
  const shown = await unmatched.execute({}, { signal }) as ReturnType<typeof financeHelpGuide>
  assert.equal(shown.help.pageId, 'unknown')
  assert.match(JSON.stringify(shown),
    /Bank reconciliation.{0,60}Matched lines.{0,200}Statements.{0,80}Reopen statement/)
})

test('private Finance roots admit the help owner and navigation, never private content', () => {
  let asked = ''
  const allowed = { closest: () => null }
  const withheld = { closest: () => ({}) }
  const root = { querySelectorAll: (selector: string) => { asked = selector; return [allowed, withheld] } }
  const roots = siteAgentObservationRoots('/finance/live/cash/accounts', [root as unknown as Element])
  assert.deepEqual(roots, [allowed])
  assert.equal(asked, '[data-nessie-finance-navigation], [data-nessie-finance-help]')
})
