import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import type { ApiClient } from '@nessie/client-core'
import { createFinanceNativeDocumentsHttpReader } from '../src/facades/finance-native-summary/document-reader'
import { sumNativeBalances, nativeScheduleComplete, admitNativeSchedule } from '../src/facades/finance-native-summary/model'
import { loadFinanceNativeSummary, NativeSummaryLimitError, type NativeSummaryTransport } from '../src/facades/finance-native-summary/load'
import { financeSummaryModel } from '../src/facades/finance-native-summary/presentation'
import { financeNativePath, financeNativeRouteFilter } from '../src/facades/finance-native-summary/routes'
import { financeSurfaces } from '../src/navigation/finance-surfaces'
import { summaryClient, summaryPoint, summaryDocument, summaryBalance, summaryCoverage,
  summaryInventory, summarySchedule, nativeSummaryId, summaryBalanceRead, summaryRecordedDocument, summaryDisputePrefix } from './finance-native-summary-fixture'

const scope = { organizationId: summaryPoint.organizationId, teamId: summaryPoint.teamId,
  ledgerId: summaryPoint.ledgerId }
const transport = (): NativeSummaryTransport => ({
  listInvoices: async () => summaryInventory(),
  getInvoiceBalance: async () => summaryBalanceRead(),
  getSchedule: async () => ({ output: summarySchedule(), disputePrefix: null, coverage: summaryCoverage() }),
})

test('recorded balances conserve exact 18-digit amounts without mixing currencies or counting credit issue as payment', () => {
  const balances = [summaryBalance(nativeSummaryId(20), 'GBP', '999999999999999999.99', '0', '0', '999999999999999999.99'),
    summaryBalance(nativeSummaryId(21), 'GBP', '0.01', '0.02', '0.03', '0.06'),
    summaryBalance(nativeSummaryId(22), 'CZK', '900', '100', '0', '1000'),
    summaryBalance(nativeSummaryId(23), 'KWD', '0.001', '0', '0', '0.001')]
  assert.deepEqual(sumNativeBalances(balances), [
    { currency: 'CZK', gross: '1000.00', activePayments: '100.00', activeCredits: '0.00', outstanding: '900.00' },
    { currency: 'GBP', gross: '1000000000000000000.05', activePayments: '0.02', activeCredits: '0.03',
      outstanding: '1000000000000000000.00' },
    { currency: 'KWD', gross: '0.001', activePayments: '0.000', activeCredits: '0.000', outstanding: '0.001' },
  ])
  assert.throws(() => sumNativeBalances([balances[0]!, balances[0]!]), /Duplicate/)
})

test('native contractual dates require complete recorded dispute coverage independently of exact balances', () => {
  const partial = admitNativeSchedule(summarySchedule(), summaryPoint, null, [nativeSummaryId(10)])
  assert.equal(nativeScheduleComplete(partial), false)
  const complete = admitNativeSchedule(summarySchedule('complete'), summaryPoint, null, [nativeSummaryId(10)], summaryDisputePrefix())
  assert.equal(nativeScheduleComplete(complete), true)
  assert.throws(() => admitNativeSchedule(summarySchedule('complete'), summaryPoint, null,
    [nativeSummaryId(10)]), 'A complete flag without the actual dispute prefix must refuse')
  assert.throws(() => admitNativeSchedule(complete, { ...summaryPoint, throughSequence: '31' }, null,
    [nativeSummaryId(10)]), /mismatch/)
  assert.throws(() => admitNativeSchedule(complete, summaryPoint,
    { basis: 'reviewed_association', client: summaryClient }, [nativeSummaryId(10)]), /mismatch/)
})

test('a schedule week names its last included day because a due date on its end belongs to the next week', () => {
  const output = admitNativeSchedule(summarySchedule('complete'), summaryPoint, null, [nativeSummaryId(10)],
    summaryDisputePrefix())
  const model = financeSummaryModel({ point: summaryPoint, filter: null, invoiceIds: [nativeSummaryId(10)],
    balances: sumNativeBalances([summaryBalance()]), schedule: { state: 'read', output } }, 'en-GB',
  (key, options) => key === 'bucket' ? options!.start + ' to ' + options!.end : key)
  // The half-open bucket 9 November to 8 December ends on 7 December.
  assert.equal(model.groups[0]!.facts.at(-1)!.label, '9 Nov 2026 to 7 Dec 2026')
})

test('explicit native route filters survive encoding and reject malformed, duplicate, foreign-team or unknown-provider input', () => {
  const path = financeNativePath('invoices', summaryClient)
  const search = path.slice(path.indexOf('?'))
  assert.deepEqual(financeNativeRouteFilter(search, scope.organizationId, scope.teamId),
    { state: 'client', client: summaryClient })
  assert.deepEqual(financeNativeRouteFilter('', scope.organizationId, scope.teamId), { state: 'team', client: undefined })
  for (const invalid of ['?client=', '?client={}', '?client=null', search + '&client={}',
    '?' + new URLSearchParams({ client: JSON.stringify({ ...summaryClient, teamId: nativeSummaryId(99) }) }),
    '?' + new URLSearchParams({ client: JSON.stringify({ ...summaryClient, provider: 'other' }) })])
    assert.deepEqual(financeNativeRouteFilter(invalid, scope.organizationId, scope.teamId), { state: 'invalid' })
})

test('native live surfaces classify detail, inventory and malformed addresses without demo fallback', () => {
  for (const family of ['invoices', 'credits', 'settlements']) {
    const list = financeSurfaces.filter(row => row.pattern.test('/finance/live/' + family))
    assert.equal(list.length, 1); assert.equal(list[0]!.depth, 1)
    assert.ok(list[0]!.intent?.state?.includes('client'))
    const path = '/finance/live/' + family + '/' + nativeSummaryId(10)
    const detail = financeSurfaces.filter(row => row.pattern.test(path))
    assert.equal(detail.length, 1); assert.equal(detail[0]!.depth, 2)
    assert.equal(detail[0]!.parentOf!(path.match(detail[0]!.pattern)!).pathname, '/finance/live/' + family)
  }
  for (const path of ['/finance/live/issuer', '/finance/live/invoices/bad/extra', '/finance/live/unknown'])
    assert.equal(financeSurfaces.filter(row => row.pattern.test(path)).length, 1)
})

test('summary pins list, balances and schedule to one boundary, with a missing schedule preserved separately', async () => {
  const calls: unknown[] = []
  const source = transport()
  const actual = { ...source, getInvoiceBalance: async (input: Parameters<NativeSummaryTransport['getInvoiceBalance']>[0]) => {
    calls.push(input); return source.getInvoiceBalance(input)
  }, getSchedule: async () => { throw new Error('No dispute history') } }
  const result = await loadFinanceNativeSummary(actual, scope, null, () => true)
  assert.equal(result.balances[0]!.outstanding, '90.00')
  assert.deepEqual(result.schedule, { state: 'unavailable' })
  assert.deepEqual(calls, [{ invoiceId: nativeSummaryId(10), snapshot: { ledgerId: summaryPoint.ledgerId,
    throughSequence: '30', knownThrough: summaryPoint.knownThrough, effectiveThrough: summaryPoint.effectiveThrough } }])
})

test('summary accepts the complete recorded schedule only with matching transport coverage and dispute evidence', async () => {
  const source = transport()
  const response = { output: summarySchedule('complete'), coverage: { ...summaryCoverage(), disputes: 'complete' },
    disputePrefix: summaryDisputePrefix() }
  source.getSchedule = async () => response
  const result = await loadFinanceNativeSummary(source, scope, null, () => true)
  assert.equal(result.schedule.state, 'read')
  source.getSchedule = async () => ({ ...response, coverage: summaryCoverage() })
  const refused = await loadFinanceNativeSummary(source, scope, null, () => true)
  assert.deepEqual(refused.schedule, { state: 'unavailable' })
  assert.deepEqual(refused.balances, result.balances)
})

test('incomplete pages, repeated invoices, wrong filters and mixed boundaries never produce a subtotal', async () => {
  for (const variant of ['filter', 'boundary', 'duplicate', 'cursor'] as const) {
    const source = transport()
    const inventory = { ...summaryInventory(), filter: variant === 'filter'
      ? { basis: 'reviewed_association', client: summaryClient } : null }
    if (variant === 'boundary') inventory.coverage.point.throughSequence = '31'
    if (variant === 'duplicate') inventory.page.documents.push(summaryDocument())
    if (variant === 'cursor') inventory.page.coverage = 'page'
    source.listInvoices = async () => inventory
    await assert.rejects(loadFinanceNativeSummary(source, scope, null, () => true))
  }
  const source = transport()
  source.getInvoiceBalance = async () => ({ document: summaryRecordedDocument(),
    balance: summaryBalance(nativeSummaryId(99)), allocations: [], coverage: summaryCoverage() })
  await assert.rejects(loadFinanceNativeSummary(source, scope, null, () => true), /mismatch/)
})

test('the 1000-invoice bound refuses a paginated portfolio before returning any subtotal', async () => {
  const source = transport()
  let page = 0
  let balanceCalls = 0
  source.listInvoices = async () => {
    const documents = Array.from({ length: 100 }, (_, offset) =>
      summaryDocument(nativeSummaryId(1000 + page * 100 + offset)))
    const inventory = summaryInventory(documents)
    const after = documents.at(-1)!.id
    page++
    return { ...inventory, page: { ...inventory.page, coverage: 'page', nextAfterId: after }, nextCursor: 'page-' + page }
  }
  source.getInvoiceBalance = async () => { balanceCalls++; throw new Error('No subtotal') }
  await assert.rejects(loadFinanceNativeSummary(source, scope, null, () => true), NativeSummaryLimitError)
  assert.equal(page, 10); assert.equal(balanceCalls, 0)
})

test('a selected client uses its exact reviewed association and never transfers economic-debtor balances', async () => {
  const source = transport()
  source.listInvoices = async () => ({ ...summaryInventory(),
    filter: { basis: 'reviewed_association', client: summaryClient } })
  const result = await loadFinanceNativeSummary(source, scope,
    { basis: 'reviewed_association', client: summaryClient }, () => true)
  assert.equal(result.invoiceIds.length, 1)
  await assert.rejects(loadFinanceNativeSummary(source, scope,
    { basis: 'reviewed_association', client: { ...summaryClient, nativeRecordId: 'homonym-two' } }, () => true))
})

test('permission loss or team retirement during a held read aborts before another protected request', async () => {
  const source = transport()
  let current = true
  let balances = 0
  source.listInvoices = async () => { current = false; return summaryInventory() }
  source.getInvoiceBalance = async () => { balances++; throw new Error('Must not run') }
  await assert.rejects(loadFinanceNativeSummary(source, scope, null, () => current), { name: 'AbortError' })
  assert.equal(balances, 0)
})

test('complete empty native inventory carries no invented zero currency or complete schedule', async () => {
  const source = transport()
  source.listInvoices = async () => summaryInventory([])
  source.getInvoiceBalance = async () => { throw new Error('No invoice exists') }
  source.getSchedule = async () => { throw new Error('Schedule unavailable') }
  const result = await loadFinanceNativeSummary(source, scope, null, () => true)
  assert.deepEqual(result.invoiceIds, []); assert.deepEqual(result.balances, [])
  assert.deepEqual(result.schedule, { state: 'unavailable' })
})

test('all summary messages and placeholders exist in every supported language', () => {
  const catalog = (locale: string) => JSON.parse(readFileSync(new URL('../src/i18n/locales/' + locale
    + '/financeNativeSummary.json', import.meta.url), 'utf8')) as Record<string, unknown>
  const leaves = (value: Record<string, unknown>, prefix = ''): Record<string, string> => Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) => typeof item === 'string' ? [[prefix + key, item]]
      : Object.entries(leaves(item as Record<string, unknown>, prefix + key + '.'))))
  const base = leaves(catalog('en-GB'))
  for (const locale of ['en-US', 'cs', 'de', 'fr', 'it', 'es']) {
    const translated = leaves(catalog(locale))
    assert.deepEqual(Object.keys(translated).sort(), Object.keys(base).sort())
    for (const [key, text] of Object.entries(translated)) {
      assert.ok(text.trim(), locale + ' ' + key)
      assert.deepEqual(text.match(/{{[a-zA-Z]+}}/g)?.sort() ?? [], base[key]!.match(/{{[a-zA-Z]+}}/g)?.sort() ?? [])
    }
  }
})

test('document ports use actual strict POST queries and flat snapshots without inventing recovery or schedule routes', async () => {
  const calls: Array<{ method: string; path: string; body?: unknown }> = []
  const api = { get: async (path: string) => { calls.push({ method: 'GET', path }); return {} },
    post: async (path: string, body: unknown) => { calls.push({ method: 'POST', path, body }); return {} },
  } as unknown as ApiClient
  const reader = createFinanceNativeDocumentsHttpReader(api)
  const snapshot = { ledgerId: summaryPoint.ledgerId, throughSequence: summaryPoint.throughSequence,
    knownThrough: summaryPoint.knownThrough, effectiveThrough: summaryPoint.effectiveThrough }
  await reader.listDocuments({ snapshot, kind: 'invoice', filter: null, limit: 25 })
  await reader.listDocuments({ snapshot, kind: 'credit', filter: null, limit: 25 })
  await reader.getDocument({ snapshot, kind: 'invoice', documentId: nativeSummaryId(10) })
  await reader.getInvoiceBalance({ snapshot, invoiceId: nativeSummaryId(10) })
  await reader.getSourceCapacity({ snapshot, source: { kind: 'credit', creditId: nativeSummaryId(11) } })
  assert.equal(calls[0]!.path, '/api/finance/native/invoices/query')
  assert.equal(calls[1]!.path, '/api/finance/native/credits/query')
  assert.deepEqual(calls[0]!.body, { snapshot, filter: null, limit: 25 })
  assert.equal(calls[4]!.path, '/api/finance/native/allocations/query')
  const query = new URL(calls[3]!.path, 'http://localhost').searchParams
  assert.equal(query.get('ledgerId'), snapshot.ledgerId)
  assert.equal(query.get('throughSequence'), '30'); assert.equal(query.has('snapshot'), false)
  await reader.getOperation({ snapshot, operationId: nativeSummaryId(7) })
  const operation = new URL(calls[5]!.path, 'http://localhost')
  assert.equal(operation.pathname, '/api/finance/native/operation-ids/' + nativeSummaryId(7))
  assert.equal(operation.searchParams.get('ledgerId'), snapshot.ledgerId)
  assert.equal(operation.searchParams.get('throughSequence'), snapshot.throughSequence)
  assert.equal(calls.length, 6, 'Operation-id read never substitutes the attempt-key recovery URL')
})
