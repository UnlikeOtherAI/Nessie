import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { FinanceNativeSourceSelectionSchema } from '../finance-native-source.js'

const ledgerId = randomUUID()
test('native source selection distinguishes finite current/historical ledgers from immutable commercial evidence', () => {
  for (const mode of ['current', 'historical']) assert.equal(FinanceNativeSourceSelectionSchema.parse({
    kind: 'ledger_snapshot', ledgerId, mode, throughSequence: '0' }).kind, 'ledger_snapshot')
  for (const throughSequence of ['-1', '01', '9223372036854775808', '1.0', 'latest'])
    assert.equal(FinanceNativeSourceSelectionSchema.safeParse({ kind: 'ledger_snapshot', ledgerId,
      mode: 'current', throughSequence }).success, false)
  assert.equal(FinanceNativeSourceSelectionSchema.parse({ kind: 'document', ledgerId,
    documentId: randomUUID() }).kind, 'document')
  assert.equal(FinanceNativeSourceSelectionSchema.safeParse({ kind: 'document', ledgerId,
    documentId: randomUUID(), includeCurrentCrm: true }).success, false)
  assert.equal(FinanceNativeSourceSelectionSchema.safeParse({ kind: 'file', ledgerId,
    fileId: randomUUID() }).success, false)
})
