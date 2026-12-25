import assert from 'node:assert/strict'
import test from 'node:test'
import { hasAllowedNativeQuery, isAndroidPage, isComposePage, nativeFinanceSection } from '../src/index'

const id = '3441514d-03fb-45cf-ab75-57957511db56'
const review = '/finance/live/cash/receipts?tab=review'
const employee = '/finance/live/me'

test('monthEnd checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/finance/live/month-end'), 'monthEnd')
  assert.equal(nativeFinanceSection('/finance/live/month-end?month=2024-02'), 'monthEnd')
  assert.equal(nativeFinanceSection('/finance/live/month-end?month=0000-01'), null)
  assert.equal(nativeFinanceSection('/finance/live/month-end?month=2025-13'), null)
  assert.equal(nativeFinanceSection('/finance/live/month-end?month=2025-12&month=2025-11'), null)
})

test('ledger checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/finance/live/general-ledger'), 'ledger')
  assert.equal(nativeFinanceSection('/finance/live/general-ledger/journals/new'), 'ledger')
  assert.equal(nativeFinanceSection('/finance/live/general-ledger/history?throughSequence=4'), 'ledger')
  assert.equal(nativeFinanceSection('/finance/live/general-ledger/sources?kind=native_document'), 'ledger')
  assert.equal(nativeFinanceSection('/admin/finance?section=ledger&add=account'), 'ledger')
  assert.equal(nativeFinanceSection('/finance/live/general-ledger/journals/other'), null)
  assert.equal(nativeFinanceSection('/finance/live/general-ledger/sources?kind=other'), null)
  assert.equal(nativeFinanceSection('/finance/live/general-ledger/history?before=01'), null)
  assert.equal(nativeFinanceSection('/admin/finance?section=ledger&add=other'), null)
})

test('movement checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/finance/live/cash/transactions/902e1ab8-8846-407e-88b6-548dfc982a82'), 'movement')
  assert.equal(nativeFinanceSection('/finance/live/cash/accounts?proposal=902e1ab8-8846-407e-88b6-548dfc982a82'), 'movement')
  assert.equal(nativeFinanceSection('/finance/live/cash/transactions?proposal=bad'), null)
  assert.equal(nativeFinanceSection('/finance/live/cash/transactions/other'), null)
})

test('labels checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/admin/finance?section=labels'), 'labels')
  assert.equal(nativeFinanceSection('/admin/finance?section=labels&add=other'), null)
})

test('reports checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/finance/live/cash/reports?flow=transfers&currency=KWD'), 'reports')
  assert.equal(nativeFinanceSection('/finance/live/cash/reports?view=accounting&statement=earnings'), 'reports')
  assert.equal(nativeFinanceSection('/finance/live/cash/reports?view=accounting&throughSequence=4'), null)
  assert.equal(nativeFinanceSection('/finance/live/cash/reports?since=2025-02-29'), null)
  assert.equal(nativeFinanceSection('/finance/live/cash/reports?flow=all'), null)
  assert.equal(nativeFinanceSection('/finance/live/cash/reports?view=accounting&activityPage=2'), null)
})

test('reporting checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/admin/finance?section=reporting&rateFrom=EUR&rateDate=2026-12-21'), 'reporting')
  assert.equal(nativeFinanceSection('/admin/finance?section=reporting&ratePage=0'), null)
  assert.equal(nativeFinanceSection('/admin/finance?section=reporting&rateFrom=XYZ'), null)
  // The retired preferences address redirects to the reporting settings, as the web page does.
  assert.equal(nativeFinanceSection('/finance/live/cash/preferences'), 'reporting')
  assert.equal(nativeFinanceSection('/finance/live/cash/preferences?rateFrom=EUR'), 'reporting')
  assert.equal(nativeFinanceSection('/finance/live/cash/preferences?section=reporting'), null)
})

test('bookReceipt checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/finance/live/cash/receipts/edit/receipt?status=posted'), 'bookReceipt')
  assert.equal(nativeFinanceSection('/finance/live/cash/receipts/4917d146-eda0-43bd-96f7-83f57ef98d94'), 'bookReceipt')
  assert.equal(nativeFinanceSection('/finance/live/cash/receipts/edit/receipt?tab=review'), null)
  assert.equal(nativeFinanceSection('/finance/live/cash/receipts/unknown'), null)
})

test('cashPlans checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/finance/live/cash/templates/' + id + '/edit/use'), 'cashPlans')
  assert.equal(nativeFinanceSection('/finance/live/cash/schedules/' + id + '/edit/skipSchedule'), 'cashPlans')
  assert.equal(nativeFinanceSection('/finance/live/cash/templates/' + id + '/edit/skipSchedule'), null)
  assert.equal(nativeFinanceSection('/finance/live/cash/templates/edit/createTemplate'), 'cashPlans')
  assert.equal(nativeFinanceSection('/finance/live/cash/schedules?search=pay&page=2'), 'cashPlans')
  assert.equal(nativeFinanceSection('/finance/live/cash/schedules/edit/schedule'), 'cashPlans')
  assert.equal(nativeFinanceSection('/finance/live/cash/schedules/edit/postScheduled'), null)
  assert.equal(nativeFinanceSection('/finance/live/cash/templates/edit/editTemplate'), null)
  assert.equal(nativeFinanceSection('/finance/live/cash/schedules?account=unknown'), null)
})

test('payables checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/finance/live/cash/suppliers/bills?since=2024-02-29'), 'payables')
  assert.equal(nativeFinanceSection('/finance/live/cash/suppliers/11111111-1111-4111-8111-111111111111'), 'payables')
  assert.equal(nativeFinanceSection('/finance/live/cash/suppliers/bills?since=2023-02-29'), null)
  assert.equal(nativeFinanceSection('/finance/live/cash/suppliers/11111111-1111-4111-8111-111111111111?bill=bad'), null)
  assert.equal(nativeFinanceSection('/finance/live/cash/suppliers/bills?until=2025-01-01&since=2025-01-02'), null)
})

test('bank checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/finance/live/cash/reconciliation'), 'bank')
  assert.equal(nativeFinanceSection('/finance/live/cash/reconciliation/import?tab=matched'), 'bank')
  assert.equal(nativeFinanceSection('/finance/live/cash/reconciliation?tab=statements&page=2'), 'bank')
  assert.equal(nativeFinanceSection('/finance/live/cash/reconciliation?tab=invalid'), null)
  assert.equal(nativeFinanceSection('/finance/live/cash/reconciliation?account=wrong'), null)
  assert.equal(nativeFinanceSection('/finance/live/cash/reconciliation/import?proposal=bad'), null)
})

test('banks checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/admin/finance'), 'banks')
  assert.equal(nativeFinanceSection('/admin/finance?section=banks'), 'banks')
  assert.equal(nativeFinanceSection('/admin/finance?bankReturn=unknown'), null)
  assert.equal(nativeFinanceSection('/admin/finance?section=unknown'), null)
})

test('Finance client records preserve opaque identifiers', () => {
  const id = '4c755bde-0aa8-4cc5-8bf1-8abed71edd91'
  const root = '/finance/live/clients/deepcrm/' + id + '/' + id + '/businesses/'
  assert.equal(nativeFinanceSection(root + 'a%2Fb%2Bc'), 'customers')
  for (const bad of ['.', '%2E%2E', 'a/b', '%2', 'a%00', 'x'.repeat(201)]) {
    assert.equal(nativeFinanceSection(root + bad), null)
  }
})

test('customers checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/finance/live/clients'), 'customers')
  assert.equal(nativeFinanceSection('/finance/live/clients?role=person'), 'customers')
  assert.equal(nativeFinanceSection('/finance/live/clients?role=broken'), null)
  assert.equal(nativeFinanceSection('/finance/live/clients/deepcrm/bad'), null)
})

test('drafts checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/finance/live/drafts'), 'drafts')
  assert.equal(nativeFinanceSection('/finance/live/invoices?tab=drafts'), 'drafts')
  assert.equal(nativeFinanceSection('/finance/live/drafts?limit=100'), 'drafts')
  assert.equal(nativeFinanceSection('/finance/live/drafts/' + id + '?proposal=' + id), 'drafts')
  assert.equal(nativeFinanceSection('/finance/live/drafts/' + id + '?proposal=bad'), null)
  assert.equal(nativeFinanceSection('/finance/live/drafts/new'), null)
  assert.equal(nativeFinanceSection('/finance/live/drafts?nativeObjectId=clients'), null)
  assert.equal(nativeFinanceSection('/finance/live/invoices?tab=drafts&client=x'), null)
  assert.equal(nativeFinanceSection('/finance/live/drafts?limit=0'), null)
  assert.equal(nativeFinanceSection('/finance/live/drafts?trail=abc'), null)
})

test('preparations checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/finance/live/invoices?tab=prepared'), 'preparations')
  assert.equal(nativeFinanceSection('/finance/live/invoices/preparations?draftId=3441514d-03fb-45cf-ab75-57957511db56'), 'preparations')
  assert.equal(nativeFinanceSection('/finance/live/credits/preparations?originalInvoiceId=3441514d-03fb-45cf-ab75-57957511db56'), 'preparations')
  assert.equal(nativeFinanceSection('/finance/live/invoices/preparations/3441514d-03fb-45cf-ab75-57957511db56?mailProposal=3441514d-03fb-45cf-ab75-57957511db56'), 'preparations')
  assert.equal(nativeFinanceSection('/finance/live/credits/preparations?cursor=a&page=3&trail=b&trail=c'), 'preparations')
  assert.equal(nativeFinanceSection('/finance/live/credits/preparations?draftId=3441514d-03fb-45cf-ab75-57957511db56'), null)
  assert.equal(nativeFinanceSection('/finance/live/invoices/preparations/not-an-id'), null)
  assert.equal(nativeFinanceSection('/finance/live/invoices/preparations?cursor=a&page=2'), null)
  assert.equal(nativeFinanceSection('/finance/live/invoices/preparations?client=bad'), null)
  assert.equal(nativeFinanceSection('/finance/live/invoices/preparations/3441514d-03fb-45cf-ab75-57957511db56?evidenceProposal=bad'), null)
})

test('documents checks paths and filters before mounting', () => {
  const document = '/finance/live/invoices/' + id
  assert.equal(nativeFinanceSection(document + '?knownThrough=2026-11-02T13:00:00.000Z'), 'documents')
  assert.equal(nativeFinanceSection(document + '?knownThrough=2026-02-30T13:00:00.000Z'), null)
  assert.equal(nativeFinanceSection(document + '?debtProposal=' + id), 'documents')
  assert.equal(nativeFinanceSection('/finance/live/invoices'), 'documents')
  assert.equal(nativeFinanceSection('/finance/live/invoices?tab=issued'), 'documents')
  assert.equal(nativeFinanceSection('/finance/live/credits'), 'documents')
  assert.equal(nativeFinanceSection('/finance/live/credits?page=1&cursor=older'), 'documents')
  assert.equal(nativeFinanceSection('/finance/live/invoices?throughSequence=0'), 'documents')
  assert.equal(nativeFinanceSection('/finance/live/credits?tab=issued'), null)
  assert.equal(nativeFinanceSection('/finance/live/invoices?client=bad'), null)
  assert.equal(nativeFinanceSection('/finance/live/invoices?knownThrough=now'), null)
  assert.equal(nativeFinanceSection('/finance/live/invoices?throughSequence=9223372036854775808'), null)
  assert.equal(nativeFinanceSection('/finance/live/invoices?limit=15'), null)
  assert.equal(nativeFinanceSection('/finance/live/invoices?limit=101'), null)
  assert.equal(nativeFinanceSection('/finance/live/credits?throughSequence=01'), null)
  assert.equal(nativeFinanceSection('/finance/live/credits/new'), null)
})

test('settlements checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/finance/live/settlements'), 'settlements')
  assert.equal(nativeFinanceSection('/finance/live/settlements/2a47285e-37ab-4452-9b99-82e8f60f2366'), 'settlements')
  assert.equal(nativeFinanceSection('/finance/live/settlements?applicationProposal=2a47285e-37ab-4452-9b99-82e8f60f2366'), 'settlements')
  assert.equal(nativeFinanceSection('/finance/live/settlements?proposal=2a47285e-37ab-4452-9b99-82e8f60f2366'), 'settlements')
  assert.equal(nativeFinanceSection('/finance/live/settlements?settlementTrail=%5B%22after_4%22%5D&settlementThrough=14&settlementKnown=2026-12-01T17:34:00.000Z&settlementEffective=2026-12-01T17:34:00.000Z'), 'settlements')
  assert.equal(nativeFinanceSection('/finance/live/settlements?settlementThrough=14'), null)
  assert.equal(nativeFinanceSection('/finance/live/settlements?settlementTrail=%5B%22abc%22%5D'), null)
  assert.equal(nativeFinanceSection('/finance/live/settlements?settlementTrail=%5B42%5D&settlementThrough=14&settlementKnown=2026-12-01T17:34:00.000Z&settlementEffective=2026-12-01T17:34:00.000Z'), null)
  assert.equal(nativeFinanceSection('/finance/live/settlements?settlementTrail=bad'), null)
  assert.equal(nativeFinanceSection('/finance/live/settlements?client=%7B%7D'), null)
  assert.equal(nativeFinanceSection('/finance/live/settlements/oops'), null)
  assert.equal(nativeFinanceSection('/finance/live/settlements/2a47285e-37ab-4452-9b99-82e8f60f2366?settlementThrough=2'), null)
  assert.equal(nativeFinanceSection('/finance/live/settlements?proposal=no'), null)
  assert.equal(nativeFinanceSection('/finance/live/settlements?applicationProposal=9'), null)
  assert.equal(nativeFinanceSection('/finance/live/settlements?settlementThrough=3&settlementThrough=14&settlementKnown=2026-12-01T17:34:00.000Z&settlementEffective=2026-12-01T17:34:00.000Z'), null)
})

test('compliance checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/finance/live/compliance'), 'compliance')
  assert.equal(nativeFinanceSection('/finance/live/compliance?tab=registers'), 'compliance')
  assert.equal(nativeFinanceSection('/finance/live/compliance?tab=catalogue'), 'compliance')
  assert.equal(nativeFinanceSection('/finance/live/compliance?tab=all'), null)
  assert.equal(nativeFinanceSection('/finance/live/compliance?year=2026'), null)
})

test('businesses checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/admin/finance?section=entities'), 'businesses')
  assert.equal(nativeFinanceSection('/admin/finance?section=entities&entityId=maple'), 'businesses')
  assert.equal(nativeFinanceSection('/admin/finance?section=entities&add=1'), null)
})

test('access checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/admin/finance?section=access'), 'access')
  assert.equal(nativeFinanceSection('/admin/finance?section=access&person=abc'), null)
})

test('payrollSetup checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/admin/finance?section=payroll'), 'payrollSetup')
  assert.equal(nativeFinanceSection('/admin/finance?section=employers&employer=new'), 'payrollSetup')
  assert.equal(nativeFinanceSection('/admin/finance?section=employers&employer=bad'), null)
  assert.equal(nativeFinanceSection('/admin/finance?section=payroll&employer=new'), null)
})

test('issuer checks paths and filters before mounting', () => {
  assert.equal(nativeFinanceSection('/finance/live/issuer'), 'issuer')
  assert.equal(nativeFinanceSection('/admin/finance?section=issuer&tab=series'), 'issuer')
  assert.equal(nativeFinanceSection('/admin/finance?section=issuer&tab=appearance'), 'issuer')
  assert.equal(nativeFinanceSection('/admin/finance?section=issuer&tab=other'), null)
  assert.equal(nativeFinanceSection('/finance/live/issuer?proposal=X'), null)
})

test('payroll checks paths and filters before mounting', () => {
  const root = '/finance/live/payroll'
  const record = '902e1ab8-8846-407e-88b6-548dfc982a82'
  for (const suffix of [
    '',
    '?tab=attention',
    '/runs/new',
    '/runs/new?from=' + record + '&person=' + record,
    '/runs/' + record + '?tab=payments',
    '/runs/' + record + '/correct',
    '/runs/' + record + '/people/' + record,
    '/runs/' + record + '/import?kind=hours&import=' + record,
    '/people/import?view=history',
    '/people/import?import=' + record,
    '/payslips/' + record,
  ]) assert.equal(nativeFinanceSection(root + suffix), 'payroll')
  for (const suffix of [
    '?tab=other',
    '/runs/not-an-id',
    '/runs/new?from=' + record,
    '/runs/' + record + '?tab=other',
    '/runs/' + record + '/people/missing',
    '/people/import?kind=hours',
    '/runs/' + record + '/import?import=X',
    '/payslips/' + record + '?tab=tax',
  ]) assert.equal(nativeFinanceSection(root + suffix), null)
  assert.equal(nativeFinanceSection('/finance/live/payroll/people'), 'payroll')
  assert.equal(nativeFinanceSection('/finance/live/payroll/people/new'), 'payroll')
  assert.equal(nativeFinanceSection('/finance/live/payroll/people/902e1ab8-8846-407e-88b6-548dfc982a82?tab=tax'), 'payroll')
  assert.equal(nativeFinanceSection('/finance/live/payroll/people/902e1ab8-8846-407e-88b6-548dfc982a82?change=terms'), 'payroll')
  assert.equal(nativeFinanceSection('/finance/live/payroll/people/other'), null)
  assert.equal(nativeFinanceSection('/finance/live/payroll/people/902e1ab8-8846-407e-88b6-548dfc982a82?change=other'), null)
  assert.equal(nativeFinanceSection('/finance/live/payroll/people/902e1ab8-8846-407e-88b6-548dfc982a82?reviewTerm=x'), null)
})

test('Finance submission routes stay distinct from the cash book', () => {
  for (const [path, name] of [
    ['/finance/live/cash/operations', 'cashLookup'], ['/finance/live/cash/operations?key=' + id, 'cashLookup'],
    ['/finance/live/cash/accounts/edit/account', 'cashEdit'],
    ['/finance/live/cash/transactions/edit/transfer', 'cashEdit'],
    ['/finance/live/cash/accounts/' + id + '/edit/renameAccount', 'cashEdit'],
    ['/finance/live/cash/suppliers/edit/supplier', 'cashEdit'],
    ['/finance/live/cash/accounts', 'cash'], ['/finance/live/cash/accounts/' + id + '?page=2', 'cash'],
    ['/finance/live/cash/receipts?status=unposted', 'cash'], ['/finance/live/cash/suppliers?search=A%26B', 'cash'],
    ['/finance/live/cash/transactions?schedule=' + id + '&categoryId=' + id, 'cash'],
    ['/finance', 'menu'], ['/finance?entityId=uk', 'menu'], ['/finance/live', 'home'], ['/finance/live?entityId=uk', 'home'],
    [employee + '?tab=time&period=' + id, 'time'], ['/finance/live/payroll/time?department=' + id, 'time'],
    [employee + '?tab=details', 'ownDetails'],
    [employee + '?tab=payslips', 'ownPayslips'], [employee + '/payslips/' + id, 'ownPayslips'],
    [employee, 'receipts'], [employee + '?tab=receipts&page=2', 'receipts'],
    [employee + '/receipts/new?draft=' + id, 'receipts'], [employee + '/receipts/' + id, 'receipts'],
    [review, 'expenseReview'], [review + '&page=2', 'expenseReview'],
    [review + '&submission=' + id, 'expenseReview'],
  ] as const) {
    assert.equal(nativeFinanceSection(path), name, path)
    const [address, search = ''] = path.split('?')
    assert.ok(address)
    assert.equal(hasAllowedNativeQuery(address, search, false), true, path)
    assert.equal(isComposePage(path), true, path)
    assert.equal(isComposePage(path, true), true, path)
    assert.equal(isAndroidPage(path), false, path)
  }
})

test('an ambiguous address never opens a different expense or a new submission', () => {
  for (const path of [
    '/finance/live/cash/operations?key=bad', '/finance/live/cash/operations?key=' + id + '&key=' + id,
    '/finance/live/cash/accounts/edit/archiveAccount', '/finance/live/cash/transactions/edit/account',
    '/finance/live/cash/accounts/other/edit/entry', '/finance/live/cash/suppliers/edit/supplier/edit/supplier',
    '/finance/live/cash/receipts?status=wrong', '/finance/live/cash/transactions?tagId=no',
    '/finance/live/cash/accounts/other', '/finance/live/cash/suppliers?categoryId=' + id,
    '/finance?teamId=other', '/finance/live?entityId=a&entityId=b', '/finance/live?tab=drafts',
    review + '&tab=review', review + '&submission=', review + '&submission=..', review + '&page=0',
    employee + '?tab=time&department=' + id, '/finance/live/payroll/time?person=x',
    employee + '/payslips/invalid', employee + '?tab=payslips&page=1', employee + '?page=1&page=2', employee + '?page=1000001', employee + '?organizationId=elsewhere',
    employee + '/receipts/new?draft=wrong', employee + '/receipts/new?draft=' + id + '&draft=' + id,
    employee + '/receipts/%2f', employee + '/receipts/../new', employee + '#top', employee + '/receipts//new',
  ]) {
    assert.equal(nativeFinanceSection(path), null, path)
    assert.equal(isComposePage(path), false, path)
  }
})
