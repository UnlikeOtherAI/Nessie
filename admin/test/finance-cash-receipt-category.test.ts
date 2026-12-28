import assert from 'node:assert/strict'
import test from 'node:test'
import type { FinanceCashReceiptDetail } from '@nessie/schemas/finance-cash'
import type { FinanceCashReceiptCategory } from '@nessie/schemas/finance-cash-receipt-category'
import { cashReceiptCategoryModel,
  cashReceiptSuggestionDue } from '../src/facades/finance-cash/receipt-category-model'
import { cashCommand } from '../src/facades/finance-cash/commands'
import { cashErrorKey } from '../src/facades/finance-cash/api'
import { receiptScanUpdates } from '../src/facades/finance-cash/receipt-scan'

test('receipt scans never attach a different currency’s amounts to a manual entry', () => {
  const scanned = { merchant: 'Station', currency: 'EUR', amount: '24.00', vatAmount: '4.00' }
  const preferred = { currency: 'GBP' }
  assert.deepEqual(receiptScanUpdates(preferred, new Set(), scanned), scanned)
  for (const field of ['amount', 'currency', 'vatAmount']) {
    assert.deepEqual(receiptScanUpdates(preferred, new Set([field]), scanned), { merchant: 'Station' })
  }
  assert.deepEqual(receiptScanUpdates({ currency: 'EUR' }, new Set(['currency', 'merchant']), scanned),
    { amount: '24.00', vatAmount: '4.00' })
  assert.deepEqual(receiptScanUpdates(preferred, new Set(), { currency: '', merchant: 'Station' }),
    { merchant: 'Station' })
})

const id = (end: string) => '00000000-0000-4000-8000-0000000000' + end
const travel = { id: id('01'), name: 'Travel' }
const meals = { id: id('02'), name: 'Meals' }
const text = (key: string, values?: Record<string, string>) =>
  values ? key + ' ' + Object.values(values).join(' | ') : key
const receipt = { date: '2024-01-15', money: { currency: 'GBP', amount: '12.50' } } as FinanceCashReceiptDetail
const view: FinanceCashReceiptCategory = { organizationId: id('10'), teamId: id('11'), receiptId: id('12'),
  revision: 1, write: true, applied: null, entryId: null, split: false, editable: true,
  categories: [meals, travel], blocked: null, suggestion: null }
const suggested = (changes: Partial<NonNullable<FinanceCashReceiptCategory['suggestion']>> = {}) => ({
  state: 'suggested' as const, category: travel, reason: 'A taxi fare.', requestedAt: '2024-01-15T10:00:00.000Z',
  current: true, read: { supplier: null, date: '2024-01-15', money: { currency: 'GBP' as const, amount: '12.50' } },
  ...changes })
const model = (changes: Partial<FinanceCashReceiptCategory>) =>
  cashReceiptCategoryModel({ ...view, ...changes }, receipt, 'en-GB', text)

test('only an editable uncategorised receipt without a current reading asks for one', () => {
  assert.equal(cashReceiptSuggestionDue(view), true)
  assert.equal(cashReceiptSuggestionDue({ ...view, suggestion: suggested({ current: false }) }), true)
  for (const settled of [{ suggestion: suggested() }, { suggestion: suggested({ state: 'failed', category: null }) },
    { applied: { ...travel, archived: false } }, { editable: false }, { blocked: 'no_model' as const }]) {
    assert.equal(cashReceiptSuggestionDue({ ...view, ...settled }), false)
  }
})

test('a proposal offers one press to accept and a prompted choice to correct', () => {
  const proposal = model({ suggestion: suggested() })!
  assert.deepEqual(proposal.suggestion?.category, { id: travel.id, label: 'Travel' })
  assert.equal(proposal.suggestion?.reason, 'A taxi fare.')
  assert.deepEqual(proposal.facts, [])
  assert.deepEqual(proposal.warnings, [])
  assert.equal(proposal.picker?.field.value, '')
  assert.equal(proposal.picker?.field.options[0]?.label, 'cash.choose')
  assert.equal(proposal.picker?.openLabel, 'cash.receiptCategory.chooseAnother')
  assert.equal(model({ suggestion: suggested({ current: false }) })!.suggestion, undefined,
    'a reading of an earlier input is not offered')
})

test('entered facts that disagree with the original are named, never replaced', () => {
  const read = { supplier: null, date: '2024-01-14', money: { currency: 'GBP' as const, amount: '15.00' } }
  const [amount, date, ...rest] = model({ suggestion: suggested({ read }) })!.warnings
  assert.match(amount!, /^cash\.receiptCategory\.amountDiffers .*15.* GBP \| .*12\.5.* GBP$/)
  assert.equal(date, 'cash.receiptCategory.dateDiffers 14 Jan 2024 | 15 Jan 2024')
  assert.deepEqual(rest, [])
  assert.deepEqual(model({ suggestion: suggested({ read, current: false }) })!.warnings, [],
    'a reading of an earlier input is not compared')
})

test('each unavailable state says why and leaves the next step', () => {
  for (const [state, key] of [['no_match', 'noMatch'], ['unreadable', 'unreadable'], ['failed', 'failed']] as const) {
    const result = model({ suggestion: suggested({ state, category: null, read: null }) })!
    assert.deepEqual(result.messages, ['cash.receiptCategory.' + key])
    assert.equal(result.retry, state === 'failed')
    assert.ok(result.picker)
  }
  assert.equal(model({ suggestion: suggested({ state: 'running', category: null, read: null }) })!.reading, true)
  const empty = model({ blocked: 'no_categories', categories: [] })!
  assert.deepEqual([empty.addCategories, empty.picker], [true, undefined])
  assert.deepEqual(model({ blocked: 'model_cannot_read_images' })!.messages, ['cash.receiptCategory.noPictures'])
  assert.ok(model({ blocked: 'no_model' })!.picker)
})

test('a category in force can be changed or removed only by someone who may', () => {
  const applied = model({ applied: { ...travel, archived: false } })!
  assert.deepEqual(applied.facts.map(fact => fact.value), ['Travel'])
  assert.deepEqual(applied.messages, ['cash.receiptCategory.carried'])
  assert.equal(applied.picker?.field.value, travel.id)
  assert.equal(applied.picker?.field.options[0]?.label, 'cashLabels.uncategorized')
  const reader = model({ editable: false, write: false, categories: [], applied: { ...travel, archived: true } })!
  assert.equal(reader.picker, undefined)
  assert.deepEqual(reader.facts.map(fact => fact.value), ['Travel · cashLabels.archived'])
  assert.deepEqual(model({ editable: false, split: true })!.messages, ['cash.receiptCategory.split'])
  assert.equal(model({ editable: false }), null)
})

test('an unsupported receipt file is named before anything is sent', async () => {
  const values = { description: 'Taxi', currency: 'GBP', amount: '1.00', date: '2024-01-15' }
  for (const file of [new File(['x'], 'photo.heic', { type: 'image/heic' }), new File([], 'empty.png',
    { type: 'image/png' }), new File([new Uint8Array(10 * 1024 * 1024 + 1)], 'large.pdf',
    { type: 'application/pdf' })]) {
    const error = await cashCommand('receipt', values, undefined, file).then(() => null, (e: unknown) => e)
    assert.equal(cashErrorKey(error), 'receiptFile', file.name)
  }
})
