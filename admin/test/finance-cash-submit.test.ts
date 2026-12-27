import { uncertainCashOperations } from '../src/facades/finance-cash/uncertain-operations'
import assert from 'node:assert/strict'
import { installDeviceWindow } from './support/device-window'
import { test, type TestContext } from 'node:test'
import type { ApiClient } from '@nessie/client-core'
import { cashReceiptLineForm, changeCashReceiptLine } from '../src/facades/finance-cash/receipt-line-model'
import type {
  FinanceCashCommand, FinanceCashReceiptDetail, FinanceCashReceiptLineInput,
} from '@nessie/schemas/finance-cash'
import { submitCash } from '../src/facades/finance-cash/api'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'

test('versioned receipts preserve VAT-inclusive unit prices on standard-rate lines', () => {
  const item: FinanceCashReceiptLineInput = {
    description: 'Stationery', quantity: '1', unitPrice: '10.05', treatment: 'standard', rate: '20',
  }
  const fields = (line: FinanceCashReceiptLineInput, version: FinanceCashReceiptDetail['contractVersion']) =>
    cashReceiptLineForm(line, key => key, 'Save', version).fields
  assert.equal(fields(item, undefined).some(field => field.id === 'priceBasis'), false)
  for (const version of [2, 3] as const) {
    const choice = fields(item, version).find(field => field.id === 'priceBasis')
    assert.equal(choice?.value, 'exclusive')
    assert.deepEqual(choice?.options.map(option => option.id), ['exclusive', 'inclusive'])
    const included = changeCashReceiptLine(item, 'priceBasis', 'inclusive')
    assert.equal(fields(included, version).find(field => field.id === 'priceBasis')?.value, 'inclusive')
    const exempt = changeCashReceiptLine(included, 'treatment', 'exempt')
    assert.equal(exempt.priceBasis, undefined)
    assert.equal(fields(exempt, version).some(field => field.id === 'priceBasis'), false)
  }
})

const confirm: FinanceCashCommand = { action: 'postScheduled', scheduleId: '8d4130bc-d699-4cd2-942d-8d65791f3e7d',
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
  return values
}

test('a confirmed schedule entry is reported as saved when the page read lapsed while it saved', async t => {
  const stored = admittedDevice(t)
  let reading = true
  const api = { post: async (_path: string, body: { key: string }) => {
    // The page re-reads periodically and when the tab goes to the background; either can happen mid-save.
    reading = false
    return { key: body.key, resultId: '28b2d9cd-8cbe-415d-96ad-d375cddbbf94' }
  } } as unknown as ApiClient
  const result = await submitCash(api, confirm, () => reading)
  assert.equal(result.resultId, '28b2d9cd-8cbe-415d-96ad-d375cddbbf94')
  assert.equal(stored.size, 0)
})

test('a lost confirmation is retried with the same key so the schedule posts once', async t => {
  const stored = admittedDevice(t)
  const keys: string[] = []
  const api = { post: async (_path: string, body: { key: string }) => {
    keys.push(body.key)
    if (keys.length === 1) throw new TypeError('Load failed')
    return { key: body.key, resultId: '28b2d9cd-8cbe-415d-96ad-d375cddbbf94' }
  } } as unknown as ApiClient
  await assert.rejects(submitCash(api, confirm, () => true), TypeError)
  assert.deepEqual(uncertainCashOperations(), [{ key: keys[0], entityId: null }])
  await submitCash(api, confirm, () => true)
  assert.equal(keys[1], keys[0])
  assert.deepEqual(uncertainCashOperations(), [])
  assert.equal(stored.size, 0)
})

test('nothing is sent for a page that can no longer be read', async t => {
  admittedDevice(t)
  let posts = 0
  const api = { post: async () => { posts++; return {} } } as unknown as ApiClient
  await assert.rejects(submitCash(api, confirm, () => false), /unavailable/)
  assert.equal(posts, 0)
})
