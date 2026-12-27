import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { ApiClient } from '@nessie/client-core'
import type { FinanceCashCommand } from '@nessie/schemas/finance-cash'
import { submitCash } from '../src/facades/finance-cash/api'
import { uncertainCashOperations } from '../src/facades/finance-cash/uncertain-operations'
import { financeBookClient, financeBookOf, financeBookPath, isFinanceRecordAddress }
  from '../src/facades/finance-entities/book-scope'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { installDeviceWindow } from './support/device-window'

const branch = '7c1d0a52-6f3e-4b57-9a86-0b6d1d3b2f11'

test('every request for a business\'s books names the business, and nothing else does', () => {
  const named = (path: string) => financeBookPath(path, branch)
  assert.equal(named('/api/v1/finance/cash'), '/api/v1/finance/cash?entityId=' + branch)
  assert.equal(named('/api/v1/finance/cash?area=accounts&page=1'),
    '/api/v1/finance/cash?area=accounts&page=1&entityId=' + branch)
  for (const path of ['cash/receipts/1/original', 'cash/payables', 'general-ledger', 'general-ledger/reports',
    'bank-connections', 'expense-review/count', 'payroll', 'payroll/access', 'payroll/setup', 'payroll/commands',
    'payroll/periods/1', 'payroll/periods/1/working-paper.csv', 'payroll/months/2026-11/working-papers',
    'payroll/payslips/1/download'])
    assert.match(named('/api/v1/finance/' + path), new RegExp('entityId=' + branch + '$'))
  for (const path of ['/api/v1/finance/entities', '/api/v1/finance/native/series?ledgerId=1',
    '/api/v1/finance/me/receipts', '/api/v1/finance/cashier', '/api/v1/channels', '/api/v1/finance/access/payroll',
    // These payroll routes take no business, and several refuse a request that names one.
    '/api/v1/finance/payroll/time?page=1', '/api/v1/finance/payroll/imports/people',
    '/api/v1/finance/payroll/runs/1/people/2/calculation/preview', '/api/v1/finance/payroll/detail-requests',
    '/api/v1/finance/payroll/people/1/country-facts'])
    assert.equal(named(path), path)
  // A request that already names a business, such as a receipt's own, keeps it.
  assert.equal(named('/api/v1/finance/expense-review/1?entityId=other'),
    '/api/v1/finance/expense-review/1?entityId=other')
  assert.equal(financeBookPath('/api/v1/finance/cash', null), '/api/v1/finance/cash')
  // An address that asks for a business without naming one is refused by the server, not answered for another.
  assert.equal(financeBookPath('/api/v1/finance/cash', ''), '/api/v1/finance/cash?entityId=')
})

test('the client for a business keeps the rest of each request as it was', async () => {
  const calls: unknown[][] = []
  const record = (...args: unknown[]) => { calls.push(args); return Promise.resolve(undefined) }
  const api = {
    delete: record, get: record, getPage: record, postPage: record, patch: record, post: record, put: record,
  } as unknown as ApiClient
  assert.equal(financeBookClient(api, null), api)
  const client = financeBookClient(api, branch)
  const body = { key: 'k' }
  await client.post('/api/v1/finance/cash', body, { 'x-test': '1' })
  await client.get('/api/v1/finance/entities')
  assert.deepEqual(calls, [
    ['/api/v1/finance/cash?entityId=' + branch, body, { 'x-test': '1' }], ['/api/v1/finance/entities'],
  ])
  assert.equal(financeBookOf(client, '/api/v1/finance/cash'), branch)
  assert.equal(financeBookOf(client, '/api/v1/finance/payroll/commands'), branch)
  assert.equal(financeBookOf(client, '/api/v1/finance/payroll/time'), null)
  assert.equal(financeBookOf(api, '/api/v1/finance/cash'), null)
})

test('the address of one record needs its business, and a list or the home does not', () => {
  const record = '8d4130bc-d699-4cd2-942d-8d65791f3e7d'
  for (const [path, search] of [
    ['/finance/live/cash/accounts/' + record, ''],
    ['/finance/live/payroll/runs/' + record + '/import', ''],
    ['/finance/live/cash/receipts', '?tab=review&submission=' + record],
    ['/admin/finance', '?section=employers&employer=' + record],
  ] as const) assert.equal(isFinanceRecordAddress(path, search), true, path + search)
  for (const [path, search] of [
    ['/finance', ''],
    ['/finance/live/cash/accounts', '?page=2'],
    ['/finance/live/cash/accounts', '?entityId=' + branch],
    ['/finance/live/clients/' + record, ''],
    ['/finance/live/me/receipts/' + record, ''],
    ['/finance/live/compliance', '?deadline=' + record],
    ['/finance/live/cash/accounts/' + record, '?entityId=' + branch],
    ['/admin/finance', '?bankReturn=' + record],
    ['/admin/finance', '?section=banks'],
    ['/channels/' + record, ''],
  ] as const) assert.equal(isFinanceRecordAddress(path, search), false, path + search)
})

const command: FinanceCashCommand = { action: 'postScheduled', scheduleId: '8d4130bc-d699-4cd2-942d-8d65791f3e7d',
  expectedDate: '2026-11-27', expectedRevision: 3 }

const admittedDevice = (t: TestContext) => {
  activateTeamContent({ apiOrigin: '', userId: 'synthetic', organizationId: 'org', teamId: crypto.randomUUID() })
  const values = new Map<string, string>()
  installDeviceWindow(t, { localStorage: {
    get length() { return values.size },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) },
  } })
  t.after(retireTeamContent)
}

test('a retry stays with the business it was sent for after another one becomes the default', async t => {
  admittedDevice(t)
  const sent: string[] = []
  const api = { post: async (_path: string, body: { key: string }) => {
    sent.push(body.key)
    throw new TypeError('Load failed')
  } } as unknown as ApiClient
  // The default business names itself like any other, so its saved key never passes to the next default.
  const first = financeBookClient(api, branch)
  await assert.rejects(submitCash(first, command, () => true), TypeError)
  assert.deepEqual(uncertainCashOperations(), [{ key: sent[0], entityId: branch }])
  await assert.rejects(submitCash(financeBookClient(api, 'another-default'), command, () => true), TypeError)
  await assert.rejects(submitCash(first, command, () => true), TypeError)
  assert.notEqual(sent[1], sent[0])
  assert.equal(sent[2], sent[0])
})

test('the same command for two businesses is two operations, and a retry stays with its own', async t => {
  admittedDevice(t)
  const sent: Array<{ path: string; key: string }> = []
  let answering = false
  const api = { post: async (path: string, body: { key: string }) => {
    sent.push({ path, key: body.key })
    if (!answering) throw new TypeError('Load failed')
    return { key: body.key, resultId: '28b2d9cd-8cbe-415d-96ad-d375cddbbf94' }
  } } as unknown as ApiClient
  const branchApi = financeBookClient(api, branch)
  await assert.rejects(submitCash(api, command, () => true), TypeError)
  await assert.rejects(submitCash(branchApi, command, () => true), TypeError)
  assert.notEqual(sent[0]!.key, sent[1]!.key)
  assert.deepEqual(new Map(uncertainCashOperations().map(item => [item.key, item.entityId])),
    new Map([[sent[0]!.key, null], [sent[1]!.key, branch]]))
  answering = true
  await submitCash(branchApi, command, () => true)
  assert.deepEqual(sent[2], { path: '/api/v1/finance/cash?entityId=' + branch, key: sent[1]!.key })
  assert.deepEqual(uncertainCashOperations(), [{ key: sent[0]!.key, entityId: null }])
})
