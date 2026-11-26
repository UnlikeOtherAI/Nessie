import { draftLinesPresentation } from '../src/facades/finance-drafts/editor-presentation'
import assert from 'node:assert/strict'
import test from 'node:test'
import { draftFieldIssues, draftFieldTab } from '../src/facades/finance-drafts/validation'
import { FinanceDraftWriteSchema } from '@nessie/schemas'
import { emptyBuffer, emptyContent, entered, buildDraftContent, lineBuffer, newLine,
  replaceParty, reviveBuffer, draftFilterPath, type DraftBuffer } from '../src/facades/finance-drafts/model'
const id = '11111111-1111-4111-8111-111111111111'
const other = '22222222-2222-4222-8222-222222222222'
const reference = { provider: 'deepcrm' as const, organizationId: id, teamId: other,
  authorityBindingId: id, nativeObjectId: 'company', nativeRecordId: 'client-a' }
const seed = (): DraftBuffer => ({ ...emptyBuffer(id, true), base: emptyContent({ role: 'business', reference, commercial: {} }) })

test('partial intent has no inferred currency, tax, issuer, contact or payer', () => {
  const value = buildDraftContent(seed())!
  assert.equal(value.currency, null); assert.deepEqual(value.lines, []); assert.deepEqual(value.issuerIntent, {})
  assert.deepEqual(value.billTo.commercial, {}); assert.equal(value.payer, null)
  assert.equal(value.deliveryContact, null)
  assert.ok(FinanceDraftWriteSchema.safeParse({ contractVersion: 1, draftId: id, key: other,
    expectedRevision: 0, content: value }).success)
})
test('an incomplete typed line blocks the entire content without dropping it or coercing zero', () => {
  const buffer = seed(); const line = { ...newLine(), description: 'práce za říjen, pls', quantity: '1', unitPrice: '0.',
    discountPercent: '', mode: '' as const }
  buffer.lines = [line]
  assert.equal(buildDraftContent(buffer), null)
  assert.equal(buffer.lines[0]?.unitPrice, '0.'); assert.equal(buffer.lines[0]?.discountPercent, '')
  buffer.lines[0] = { ...line, unitPrice: '123456789012345678.12345678', discountPercent: '0', mode: 'none' }
  assert.equal(buildDraftContent(buffer)?.lines[0]?.unitPrice.value, '123456789012345678.12345678')
})
test('decimal syntax, precision, invalid dates and incomplete addresses remain local', () => {
  for (const value of ['1,25', '1e2', '-0', '01', '1.123456789']) {
    const buffer = seed(); buffer.lines = [{ ...newLine(), description: 'Service', quantity: '1', unitPrice: value,
      discountPercent: '0', mode: 'none' }]
    assert.equal(buildDraftContent(buffer), null, value)
    assert.equal(reviveBuffer(buffer, id, id, other)?.lines?.[0]?.unitPrice, value)
  }
  const buffer = seed(); buffer.edits = { issueDate: '2026-02-30' }
  assert.equal(buildDraftContent(buffer), null)
  buffer.edits = { 'serviceLocation.address.line1': 'At the old pier' }
  assert.equal(buildDraftContent(buffer), null)
})
test('retained provenance stays exact until explicit edits; no current rename overwrites it', () => {
  const buffer = seed()
  const historical = { value: 'Historic debtor', source: { kind: 'crm' as const, reference, fieldKey: 'displayName',
    authorityVersion: '1', schemaVersion: '2', recordVersion: '3', observedAt: '2026-11-01T00:00:00Z' } }
  buffer.base!.billTo.commercial.legalName = historical
  assert.deepEqual(buildDraftContent(buffer)?.billTo.commercial.legalName, historical)
  buffer.edits['billTo.commercial.legalName'] = 'Corrected invoice name'
  assert.deepEqual(buildDraftContent(buffer)?.billTo.commercial.legalName, entered('Corrected invoice name'))
})
test('changing a party retires its copied fields and edits without choosing payer or delivery', () => {
  const buffer = seed(); buffer.base!.billTo.commercial.legalName = entered('Old legal name')
  buffer.edits = { 'billTo.commercial.taxIdentifier': 'old tax', terms: 'Keep these terms' }
  const next = replaceParty(buffer, 'billTo', { role: 'person', reference: { ...reference, nativeObjectId: 'person',
    nativeRecordId: 'person-b' }, commercial: {} })
  assert.deepEqual(next.base?.billTo.commercial, {}); assert.equal(next.edits['billTo.commercial.taxIdentifier'], undefined)
  assert.equal(next.edits.terms, 'Keep these terms'); assert.equal(next.base?.payer, null)
  assert.equal(next.base?.deliveryContact, null)
})
test('payer and delivery person are independently chosen and removable', () => {
  let buffer = seed()
  buffer = replaceParty(buffer, 'payer', { role: 'business', reference: { ...reference, nativeRecordId: 'payer' }, commercial: {} })
  buffer = replaceParty(buffer, 'deliveryContact', { role: 'person', reference: { ...reference,
    nativeObjectId: 'person', nativeRecordId: 'contact' }, commercial: {} })
  assert.equal(buffer.base?.billTo.reference.nativeRecordId, 'client-a')
  assert.equal(buffer.base?.payer?.reference.nativeRecordId, 'payer')
  assert.equal(buffer.base?.deliveryContact?.reference.nativeRecordId, 'contact')
  buffer = replaceParty(buffer, 'payer', null)
  assert.equal(buffer.base?.payer, null); assert.ok(buffer.base?.deliveryContact)
})
test('unresolved attempt keeps its exact body while new words stay separate', () => {
  const buffer = seed(); const body = FinanceDraftWriteSchema.parse({ contractVersion: 1, key: other,
    draftId: id, expectedRevision: 0, content: buildDraftContent(buffer) })
  buffer.attempt = { method: 'put', body }; buffer.edits.terms = 'New separate words'
  const restored = reviveBuffer(JSON.parse(JSON.stringify(buffer)), id, id, other)!
  assert.deepEqual(restored.attempt?.body, body)
  assert.equal(buildDraftContent(restored)?.terms?.value, 'New separate words')
  assert.equal(restored.attempt?.method === 'put' && restored.attempt.body.content.terms, null)
})
test('restore refuses foreign scope, a mismatched document and path injection', () => {
  const buffer = seed()
  assert.equal(reviveBuffer(buffer, other, id, other), null)
  assert.equal(reviveBuffer(buffer, id, other, other), null)
  buffer.edits['__proto__.polluted'] = 'bad'
  assert.equal(reviveBuffer(buffer, id, id, other), null)
  assert.equal(buildDraftContent(buffer), null)
  assert.equal(({} as Record<string, unknown>).polluted, undefined)
})
test('line roundtrip preserves exact entered strings and accepted file provenance', () => {
  const buffer = seed(); buffer.base!.lines = [{ lineId: id,
    description: { value: 'Accepted source', source: { kind: 'file', attachmentId: other, locator: 'page 1' } },
    quantity: entered('3'), unitPrice: entered('0.03'), discountPercent: entered('0'), tax: entered({ mode: 'exclusive',
      components: [{ componentId: 'tax', ratePercent: '20' }] }) }]
  // Server component IDs need not be UUIDs; the editable buffer must preserve accepted IDs exactly.
  const line = lineBuffer(buffer.base!.lines[0]!)
  assert.equal(line.unitPrice, '0.03'); assert.equal(line.components[0]?.id, 'tax')
  buffer.lines = [line]
  assert.deepEqual(buildDraftContent(buffer)?.lines[0]?.description.source, buffer.base!.lines[0]?.description.source)
})
test('client filter includes the full native identity without labels or partial binding', () => {
  const url = new URL(draftFilterPath(reference), 'https://example.invalid')
  assert.deepEqual(Object.fromEntries(url.searchParams), { authorityBindingId: id,
    nativeObjectId: 'company', nativeRecordId: 'client-a' })
})

test('canonical field errors identify every rejected line control without repairing raw input', () => {
  const buffer = seed()
  buffer.lines = [{ ...newLine(), description: 'Service', quantity: '1', unitPrice: '12,50' }]
  assert.deepEqual(draftFieldIssues(buffer), [
    { path: 'lines.0.unitPrice', kind: 'unitPrice' },
    { path: 'lines.0.discountPercent', kind: 'discountPercent' },
    { path: 'lines.0.mode', kind: 'tax' },
  ])
  assert.equal(buffer.lines[0]!.unitPrice, '12,50'); assert.equal(buildDraftContent(buffer), null)
  buffer.lines[0] = { ...buffer.lines[0]!, unitPrice: '12.50', discountPercent: '0', mode: 'none' }
  assert.deepEqual(draftFieldIssues(buffer), [])
  assert.equal(buildDraftContent(buffer)?.lines[0]?.unitPrice.value, '12.50')
})
test('canonical errors route dates, incomplete addresses and tax components to their actual controls', () => {
  const buffer = seed()
  buffer.edits = { issueDate: '2026-02-30', 'serviceLocation.address.locality': 'Praha' }
  assert.deepEqual(draftFieldIssues(buffer), [
    { path: 'serviceLocation.address.line1', kind: 'addressLines' },
    { path: 'serviceLocation.address.countryCode', kind: 'countryCode' },
    { path: 'issueDate', kind: 'date' },
  ])
  buffer.edits = {}; buffer.lines = [{ ...newLine(), description: 'Service', quantity: '1', unitPrice: '10',
    discountPercent: '0', mode: 'inclusive', components: [] }]
  assert.deepEqual(draftFieldIssues(buffer), [{ path: 'lines.0.mode', kind: 'taxComponents' }])
  buffer.lines[0]!.components = [{ id: 'vat', rate: '101' }]
  assert.deepEqual(draftFieldIssues(buffer), [{ path: 'lines.0.components.0.rate', kind: 'rate' }])
  assert.equal(draftFieldTab('lines.0.mode'), 'lines')
  assert.equal(draftFieldTab('serviceLocation.address.countryCode'), 'parties')
  assert.equal(draftFieldTab('issueDate'), 'document')
})

test('a rejected second address line is associated with its actual input even when the first is empty', () => {
  const buffer = seed()
  buffer.edits = { 'serviceLocation.address.line1': '', 'serviceLocation.address.line2': 'x'.repeat(501),
    'serviceLocation.address.countryCode': 'CZ' }
  assert.deepEqual(draftFieldIssues(buffer), [{ path: 'serviceLocation.address.line2', kind: 'text' }])
})

test('draft line presentation preserves invalid text and error paths across platforms', () => {
  const buffer = seed()
  buffer.lines = [{ ...newLine(), mode: 'inclusive', unitPrice: '123456789012345678.12345678',
    components: [{ id: 'component', rate: '1.' }] }]
  const model = draftLinesPresentation({
    buffer, disabled: false, errors: { 'lines.0.components.0.rate': 'Invalid rate' },
  }, key => key)
  const line = model.rows[0]
  assert.ok(line)
  assert.equal(line.fields.find(field => field.id === 'unitPrice')?.value, '123456789012345678.12345678')
  assert.equal(line.tax?.components[0]?.field.error, 'Invalid rate')
  assert.equal(line.tax?.add, null)
  assert.ok(model.add)
  assert.equal(JSON.stringify(model).includes(reference.nativeRecordId), false)
})
