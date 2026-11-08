import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { initialFinanceRecords, type FinanceSession } from '../src/components/features/finance/finance-records'
import { applyFinanceCommand, resolveFinanceDestination } from '../src/components/features/finance/finance-transition'
import { presentFinanceList, setFinanceSearch } from '../src/components/features/finance/finance-search'
import { financeMovement, commitLedgerMovement } from '../src/components/features/finance/ledger-model'
import { projectFinanceRecords } from '../src/components/features/finance/finance-record-presentation'
import { financeRecordNodes } from '../src/components/features/finance/finance-collections'
import { emptyMovementFilter, movementMatchesFilter, updateCollections } from '../src/components/features/finance/collection-model'
import { getReceipt, putReceipt } from '../src/components/features/finance/receipt-model'
import type { MockNode, MockScreen } from '../src/components/features/finance/mock-types'

const screens = JSON.parse(readFileSync(new URL('../src/components/features/finance/data/desktop.json', import.meta.url),
  'utf8')) as Record<string, MockScreen>
const initial = (): FinanceSession => ({ state: {}, records: initialFinanceRecords(), fields: {}, savedFields: {},
  epoch: 0, menuScreen: 'overview' })

test('same-supplier receipts retain separate list identities and exact-reference search', () => {
  let session = initial()
  const original = getReceipt(session, 'office')!
  session = putReceipt(session, { ...original, id: 'another-office',
    values: { ...original.values, reference: 'DISTINCT-SECOND' } })
  const all = present(session, 'receipts', 0, 100)
  assert.ok(financeRecordNodes(all.screen, session.state).some(node => node.id === 'receipt-open:office'))
  assert.ok(financeRecordNodes(all.screen, session.state).some(node => node.id === 'receipt-open:another-office'))
  session = setFinanceSearch(session, 'receipts', 'input_2', 'DISTINCT-SECOND')
  const found = present(session, 'receipts')
  assert.equal(found.pagination!.total, 1)
  assert.equal(financeRecordNodes(found.screen, session.state)[0]!.id, 'receipt-open:another-office')
  session = setFinanceSearch(session, 'receipts', 'input_2', 'NO-SUCH-REFERENCE')
  const empty = nodes(present(session, 'receipts').screen.content).find(node => node.id === 'finance-search-empty')!
  assert.equal(empty.component, 'empty_state')
  assert.equal(empty.children?.[0]?.id, 'finance-clear-search')
  assert.equal(run(session, 'receipts', 'finance-clear-search', 'receipts').session.records.collections.receipts.query, '')
})
const nodes = (items: MockNode[]): MockNode[] => items.flatMap(node => [node, ...nodes(node.children ?? [])])
const run = (session: FinanceSession, screen: string, id: string, destination?: string) => applyFinanceCommand(session,
  { screen, nodeId: id, actions: nodes(screens[screen]?.content ?? []).find(node => node.id === id)?.interaction
    ?? (destination ? [{ type: 'navigation', targetRoute: destination }] : []) })
const edit = (session: FinanceSession, screen: string, values: Record<string, string>) => {
  for (const [id, value] of Object.entries(values)) session = setFinanceSearch(session, screen, id, value)
  return session
}
const select = (session: FinanceSession, home: 'receipts' | 'transactions', ids: string[]) => edit(session,
  home, Object.fromEntries(ids.map(id => [`collection-select:${home}:${id}`, 'true'])))
const present = (session: FinanceSession, id = 'transactions', page = 0, size = 8) => presentFinanceList(
  projectFinanceRecords(screens[id]!, id, session), id, session, screens,
  { empty: 'No matches', clear: 'Clear search', count: count => `${count} matches` }, page, size)
const ids = (session: FinanceSession, id = 'transactions') => financeRecordNodes(present(session, id).screen, session.state)
  .map(node => node.id)
const draft = (session = initial()) => updateCollections(session, { transactions: {
  query: '', draft: emptyMovementFilter(), errors: {},
} })

test('C10-001: authored defaults filter canonical cash before counts/paging; direct filtered route invents no record', () => {
  const session = run(initial(), 'transaction_filters', 'button_600').session
  assert.deepEqual(ids(session, 'transactions_filtered'), ['movement-office'])
  assert.equal(present(session, 'transactions_filtered').pagination?.total, 1)
  const deleted = commitLedgerMovement(initial(), { ...financeMovement(initial(), 'office')!, deleted: true })
  assert.ok(!ids(deleted, 'transactions_filtered').includes('movement-office'))
})

test('all offered movement predicates read committed records, categories, tags, receipts and statements', () => {
  let session = draft()
  session = edit(session, 'transaction_filters', { select_591: 'Euro account', select_592: 'Expense',
    select_593: 'Software', input_594: 'November', input_595: '2026-11-02', input_596: '2026-11-02',
    input_3312: '29', input_3313: '29.00', select_3314: 'EUR', checkbox_598: 'true', checkbox_599: 'true' })
  session = setFinanceSearch(session, 'transactions', 'input_559', 'CLOUD')
  session = run(session, 'transaction_filters', 'button_600').session
  assert.deepEqual(ids(session), ['movement-eur-cloud'])
  const changed = commitLedgerMovement(session, { ...financeMovement(session, 'eur-cloud')!, amount: '-31.00' })
  assert.equal(present(changed).pagination?.total, 0)
  for (const field of ['checkbox_598', 'checkbox_599']) {
    let filtered = edit(draft(), 'transaction_filters', { [field]: 'true' })
    filtered = run(filtered, 'transaction_filters', 'button_600').session
    assert.ok(movementMatchesFilter(financeMovement(filtered, 'eur-cloud')!, filtered))
    assert.equal(movementMatchesFilter(financeMovement(filtered, field === 'checkbox_598' ? 'office' : 'travel-train')!,
      filtered), false)
  }
})

test('account/currency filters keep the matching transfer leg and separate fees remain searchable', () => {
  let session = edit(draft(), 'transaction_filters', { select_591: 'Euro account', select_592: 'Transfer', select_3314: 'EUR' })
  session = run(session, 'transaction_filters', 'button_600').session
  assert.deepEqual(ids(session), ['movement-transfer-october-in'])
  assert.match(JSON.stringify(present(session).screen), /€115.00/)
  session = setFinanceSearch(initial(), 'transactions', 'input_559', 'Transfer fee')
  assert.deepEqual(ids(session), ['movement-transfer-october-fee'])
})

test('invalid amounts, precision, dates, range order and unknown options cannot replace applied filters', () => {
  for (const values of [{ input_3312: 'NaN' }, { input_3312: '1e2' }, { input_3312: '-1' },
    { input_3312: '1.001', select_3314: 'GBP' }, { input_595: '2026-02-30' },
    { input_595: '2027-01-01', input_596: '2026-12-31' }, { input_3312: '40', input_3313: '30' },
    { select_591: 'missing' }, { select_593: 'missing' }] as Record<string, string>[]) {
    const applied = run(initial(), 'transaction_filters', 'button_600').session
    const result = run(edit(applied, 'transaction_filters', values), 'transaction_filters', 'button_600')
    assert.equal(result.destination, 'transaction_filters', JSON.stringify(values))
    assert.deepEqual(result.session.records.collections.transactions.applied,
      applied.records.collections.transactions.applied)
  }
})

test('C10-002: no-match field edits the same query; clear preserves unrelated saved values and drafts', () => {
  let session = initial()
  session.fields['invoice_new:notes'] = 'draft'
  session.savedFields['invoice_new:notes'] = 'saved'
  session = setFinanceSearch(session, 'transactions', 'input_559', 'unknown')
  assert.equal(present(session).pagination?.total, 0)
  assert.equal(nodes(present(session, 'transactions_no_matches').screen.content)
    .filter(node => node.component === 'checkbox').length, 0)
  session = setFinanceSearch(session, 'transactions_no_matches', 'input_2272', 'OfficeLab')
  const recovered = present(session, 'transactions_no_matches')
  assert.equal(recovered.pagination?.total, 2)
  assert.equal(financeRecordNodes(recovered.screen, session.state).length, 2)
  session = run(session, 'transactions_no_matches', 'button_2274').session
  assert.equal(session.records.collections.transactions.query, '')
  assert.equal(session.fields['invoice_new:notes'], 'draft')
  assert.equal(session.savedFields['invoice_new:notes'], 'saved')
})

test('search filters before pagination and reset page clamps without losing the selected IDs', () => {
  let session = select(initial(), 'transactions', ['office', 'eur-cloud'])
  session = setFinanceSearch(session, 'transactions_page_2', 'input_559', 'OfficeLab')
  const page = present(session, 'transactions', 8, 1)
  assert.equal(page.pagination?.total, 2)
  assert.equal(page.pagination?.page, 1)
  assert.equal(financeRecordNodes(page.screen, session.state).length, 1)
  assert.deepEqual(session.records.collections.selected.transactions, ['office', 'eur-cloud'])
})

test('Back discards only filter draft; reopening restores applied values; Clear retains business records', () => {
  let session = run(initial(), 'transaction_filters', 'button_600').session
  const applied = session.records.collections.transactions.applied
  session = edit(session, 'transaction_filters', { input_3312: '999' })
  session = run(session, 'transaction_filters', 'button_6193').session
  assert.deepEqual(session.records.collections.transactions.draft, applied)
  const business = session.records.business
  session = run(session, 'transactions_filtered', 'button_3323').session
  assert.equal(session.records.collections.transactions.applied, undefined)
  assert.equal(session.records.collections.transactions.draft?.minimum, '')
  assert.equal(session.records.business, business)
})

test('existing search reads committed notes and tags instead of only visible row text', () => {
  let session = setFinanceSearch(initial(), 'transactions', 'input_559', 'Paper for studio')
  assert.deepEqual(ids(session), ['movement-office'])
  session = commitLedgerMovement(session, { ...financeMovement(session, 'rent')!, tags: 'Fresh tag' })
  session = setFinanceSearch(session, 'transactions', 'input_559', 'Fresh tag')
  assert.deepEqual(ids(session), ['movement-rent'])
  session = setFinanceSearch(session, 'receipts', 'input_2', 'Client visit')
  assert.deepEqual(ids(session, 'receipts'), ['receipt-open:eurotrain'])
})

test('C10-003: review snapshots selected identities/category; later selection/draft cannot alter that review', () => {
  let session = select(initial(), 'transactions', ['rent', 'eur-cloud'])
  session = edit(session, 'transaction_bulk', { select_1937: 'Other expenses' })
  session = run(session, 'transaction_bulk', 'button_1939').session
  const snapshot = session.records.collections.bulk!
  assert.deepEqual(snapshot.targets.map(item => item.id), ['rent', 'eur-cloud'])
  assert.equal(snapshot.categoryId, 'other-expenses')
  const table = nodes(projectFinanceRecords(screens.transaction_bulk_confirm!, 'transaction_bulk_confirm', session).content)
    .find(node => node.id === 'table_3260')!
  assert.deepEqual((table.props!.rows as { c1: string }[]).map(row => row.c1), ['2026-11-01', '2026-11-02'])
  assert.equal(nodes(projectFinanceRecords(screens.transaction_bulk_confirm!, 'transaction_bulk_confirm', session).content)
    .find(node => node.id === 'button_1943')?.props?.labelKey, 'collections.apply')
  const before = financeMovement(session, 'office')
  session = run(session, 'transaction_bulk_confirm', 'button_1943').session
  assert.equal(financeMovement(session, 'rent')!.category, 'Other expenses')
  assert.equal(financeMovement(session, 'eur-cloud')!.category, 'Other expenses')
  assert.deepEqual(financeMovement(session, 'office'), before)
  const saved = session.records.movements
  session = run(session, 'transaction_bulk_confirm', 'button_1943').session
  assert.equal(session.records.movements, saved)
  assert.equal(session.records.collections.bulk?.status, 'applied')
})

test('bulk refuses revised, deleted, allocated, reconciled, split and archived targets without bypass', () => {
  for (const [id, mutate, reason] of [
    ['rent', (s: FinanceSession) => commitLedgerMovement(s, { ...financeMovement(s, 'rent')!, note: 'newer' }), 'changed'],
    ['rent', (s: FinanceSession) => commitLedgerMovement(s, { ...financeMovement(s, 'rent')!, deleted: true }), 'deleted'],
    ['oak014', (s: FinanceSession) => s, 'allocated'],
    ['office', (s: FinanceSession) => s, 'conflict'],
    ['travel-train', (s: FinanceSession) => s, 'locked'],
    ['eur-cloud', (s: FinanceSession) => ({ ...s, records: { ...s.records, ledger: { ...s.records.ledger,
      accounts: { ...s.records.ledger.accounts, eur: { ...s.records.ledger.accounts.eur!, archived: true } } } } }), 'archived'],
  ] as const) {
    let session = select(initial(), 'transactions', [id, 'harbour'])
    session = edit(session, 'transaction_bulk', { select_1937: 'Other expenses' })
    session = run(session, 'transaction_bulk', 'button_1939').session
    session = mutate(session)
    const before = financeMovement(session, id, true)
    session = run(session, 'transaction_bulk_confirm', 'button_1943').session
    assert.deepEqual(financeMovement(session, id, true), before)
    assert.ok(session.records.collections.bulk?.unchanged.some(item => item.id === id && item.reason === reason), id)
    assert.equal(financeMovement(session, 'harbour')!.category, 'Other expenses')
  }
  let split = commitLedgerMovement(initial(), { ...financeMovement(initial(), 'rent')!,
    splits: [{ amount: '800.00', category: 'Rent' }] })
  split = select(split, 'transactions', ['rent'])
  split = run(split, 'transaction_bulk', 'button_1939').session
  split = run(split, 'transaction_bulk_confirm', 'button_1943').session
  assert.equal(split.records.collections.bulk?.unchanged[0]?.reason, 'split')
})

test('empty selection, archived/invalid categories, stale team epochs and Cancel cannot commit', () => {
  assert.equal(run(initial(), 'transaction_bulk', 'button_1939').destination, 'transaction_bulk')
  let session = select(initial(), 'transactions', ['rent'])
  session = edit(session, 'transaction_bulk', { select_1937: 'Other expenses' })
  session = run(session, 'transaction_bulk', 'button_1939').session
  session.records.categories = session.records.categories.map(item => item.id === 'other-expenses' ? { ...item, archived: true } : item)
  const before = session.records.movements
  session = run(session, 'transaction_bulk_confirm', 'button_1943').session
  assert.equal(session.records.movements, before)
  assert.equal(session.records.collections.bulkError, 'category')
  session = select(initial(), 'transactions', ['rent'])
  session = run(session, 'transaction_bulk', 'button_1939').session
  const stale = run({ ...session, epoch: session.epoch + 1 }, 'transaction_bulk_confirm', 'button_1943')
  assert.equal(stale.session.records.movements, session.records.movements)
  session = run(session, 'transaction_bulk_confirm', 'button_1944').session
  assert.equal(session.records.collections.bulk, undefined)
  assert.deepEqual(session.records.collections.selected.transactions, [])
  assert.equal(resolveFinanceDestination('transaction_bulk_confirm', session), 'transaction_bulk')
  assert.equal(resolveFinanceDestination('transaction_bulk_done', session), 'transaction_bulk')
  assert.equal(resolveFinanceDestination('bulk_result', session), 'receipt_bulk')
  const invalid = edit(select(initial(), 'transactions', ['rent']), 'transaction_bulk', { select_1937: 'missing' })
  assert.equal(run(invalid, 'transaction_bulk', 'button_1939').session.records.collections.bulkError, 'category')
})

test('C02-003 join: receipt bulk uses immutable selections, current categories and live lock gates', () => {
  const picker = nodes(projectFinanceRecords(screens.receipt_bulk!, 'receipt_bulk', initial()).content)
    .filter(node => node.component === 'checkbox')
  assert.ok(picker.some(node => String(node.props?.labelSuffix).includes('OfficeLab.pdf')))
  assert.ok(!picker.some(node => node.id === 'collection-select:receipts:office-email'))
  const separated = initial()
  separated.records.receipts.duplicate.kind = 'separate'
  const separatePicker = nodes(projectFinanceRecords(screens.receipt_bulk!, 'receipt_bulk', separated).content)
    .filter(node => node.component === 'checkbox')
  assert.ok(separatePicker.some(node => String(node.props?.labelSuffix).includes('OfficeLab-email.pdf')))
  let session = select(initial(), 'receipts', ['harbour', 'eurotrain'])
  session = run(session, 'receipt_bulk', 'button_547').session
  session = edit(session, 'bulk_category', { select_551: 'Other expenses' })
  const office = getReceipt(session, 'office')
  session = run(session, 'bulk_category', 'button_552').session
  assert.equal(getReceipt(session, 'harbour')!.values.category, 'Other expenses')
  assert.equal(getReceipt(session, 'eurotrain')!.values.category, 'Travel')
  assert.deepEqual(session.records.receipts.bulkResult?.unchanged, ['eurotrain'])
  assert.equal(getReceipt(session, 'office'), office)
  const records = session.records.receipts.byId
  assert.equal(run(session, 'bulk_category', 'button_552').session.records.receipts.byId, records)
})

test('receipt review refuses changed/deleted targets and never updates linked locked cash indirectly', () => {
  let session = select(initial(), 'receipts', ['harbour'])
  session = run(session, 'receipt_bulk', 'button_547').session
  session = edit(session, 'bulk_category', { select_551: 'Travel' })
  session = putReceipt(session, { ...getReceipt(session, 'harbour')!, status: 'Deleted' })
  session = run(session, 'bulk_category', 'button_552').session
  assert.equal(session.records.collections.bulk?.unchanged[0]?.reason, 'deleted')
  assert.equal(getReceipt(session, 'harbour')!.values.category, 'Meals')
})

test('choosing the already committed category reports unchanged and adds no revision or history', () => {
  let session = select(initial(), 'receipts', ['harbour'])
  session = run(session, 'receipt_bulk', 'button_547').session
  session = edit(session, 'bulk_category', { select_551: 'Meals' })
  const before = getReceipt(session, 'harbour')
  session = run(session, 'bulk_category', 'button_552').session
  assert.equal(getReceipt(session, 'harbour'), before)
  assert.deepEqual(session.records.collections.bulk?.updated, [])
  assert.equal(session.records.collections.bulk?.unchanged[0]?.reason, 'same')
})

test('C02-004 join: receipt filters use current records, valid date/source/type/currency/category before paging', () => {
  let session = edit(initial(), 'receipt_filters', { input_65: 'Eurotrain', input_66: '2026-11-01', input_67: '2026-11-30',
    select_69: 'Receipt', select_70: 'Email', select_71: 'EUR', select_72: 'Travel' })
  session = run(session, 'receipt_filters', 'button_73').session
  assert.deepEqual(ids(session, 'receipt_filtered'), ['receipt-open:eurotrain'])
  session = edit(session, 'receipt_filters', { input_65: 'missing' })
  session = run(session, 'receipt_filters', 'button_73').session
  assert.equal(present(session, 'receipt_filtered').pagination?.total, 0)
  session = run(session, 'receipt_filtered', 'button_78').session
  assert.equal(session.records.receipts.filter, undefined)
})

test('receipt Source uses canonical origin metadata rather than identity/filename heuristics', () => {
  let session = edit(initial(), 'receipt_filters', { input_65: '', select_70: 'Email' })
  session = run(session, 'receipt_filters', 'button_73').session
  assert.deepEqual(ids(session, 'receipt_filtered').sort(), ['receipt-open:eurotrain', 'receipt-open:harbour'])
  const office = getReceipt(session, 'office')!
  session = putReceipt(session, { ...office,
    sources: office.sources.map(source => ({ ...source, origin: 'capture' as const })) })
  session = edit(session, 'receipt_filters', { select_70: 'Scan' })
  session = run(session, 'receipt_filters', 'button_73').session
  assert.deepEqual(ids(session, 'receipt_filtered'), ['receipt-open:office'])
  session = putReceipt(session, { ...office,
    sources: office.sources.map(source => ({ ...source, origin: undefined })) })
  session = edit(session, 'receipt_filters', { input_65: 'OfficeLab', select_70: 'Upload' })
  session = run(session, 'receipt_filters', 'button_73').session
  assert.deepEqual(ids(session, 'receipt_filtered'), [])
})

test('C10-006: latest tags come from Eurotrain, resolve once, survive Ready and never touch OfficeLab', () => {
  for (const [button, expected] of [['button_3491', 'Travel'], ['button_3492', 'Travel, Client visit']] as const) {
    let session = initial()
    const office = getReceipt(session, 'office')
    session = run(session, 'eurotrain_conflict', button).session
    assert.equal(getReceipt(session, 'eurotrain')!.values.tags, expected)
    assert.equal(session.records.receipts.conflicts.eurotrain?.status, 'resolved')
    assert.equal(getReceipt(session, 'office'), office)
    const euro = getReceipt(session, 'eurotrain')
    session = run(session, 'eurotrain_conflict', button).session
    assert.equal(getReceipt(session, 'eurotrain'), euro)
    session = run(session, 'receipt_fx', 'button_1995').session
    assert.equal(getReceipt(session, 'eurotrain')!.status, 'Ready')
    assert.equal(getReceipt(session, 'eurotrain')!.values.tags, expected)
    assert.equal(resolveFinanceDestination('eurotrain_conflict', session), 'receipt_fx_ready')
  }
})

test('latest tag comparison follows a newer canonical value and preserves the other receipt drafts', () => {
  let session = initial()
  session = putReceipt(session, { ...getReceipt(session, 'eurotrain')!,
    values: { ...getReceipt(session, 'eurotrain')!.values, tags: 'Travel, Latest retained' }, revision: 7 })
  session.records.receipts.drafts.office = { values: { ...getReceipt(session, 'office')!.values, tags: 'private draft' }, errors: {} }
  const screen = projectFinanceRecords(screens.eurotrain_conflict!, 'eurotrain_conflict', session)
  assert.match(JSON.stringify(screen), /Travel, Latest retained/)
  session = run(session, 'eurotrain_conflict', 'button_3492').session
  assert.equal(getReceipt(session, 'eurotrain')!.values.tags, 'Travel, Latest retained')
  assert.equal(session.records.collections.tagDecision?.revision, 8)
  assert.equal(session.records.receipts.drafts.office!.values.tags, 'private draft')
})

test('receipt filter cancellation, invalid date recovery and Clear preserve unrelated drafts and saved classification', () => {
  let session = edit(initial(), 'receipt_filters', { input_65: 'Harbour', input_66: '2026-02-30' })
  session.records.receipts.errors.select_437 = 'choice'
  assert.equal(run(session, 'receipt_filters', 'button_73').destination, 'receipt_filters')
  session = edit(session, 'receipt_filters', { input_66: '2026-11-01' })
  session = run(session, 'receipt_filters', 'button_73').session
  const applied = session.records.receipts.filter
  session = edit(session, 'receipt_filters', { input_65: 'another draft' })
  session.fields['transaction_new:input_618'] = 'Keep this payee'
  session = run(session, 'receipt_filters', 'button_5183').session
  assert.deepEqual(session.records.collections.receipts.draft, applied)
  session = run(session, 'receipt_filtered', 'button_78').session
  assert.equal(session.fields['transaction_new:input_618'], 'Keep this payee')
  assert.equal(session.records.receipts.errors.select_437, 'choice')
})
