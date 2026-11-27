import assert from 'node:assert/strict'
import test from 'node:test'
import { FinanceBooksConfigureSchema, FinanceBooksPreparationSchema, FinanceBooksSetupSchema } from '../finance-books.js'

const id = '11111111-1111-4111-8111-111111111111'
const input = { contractVersion: 1, key: id, preparationId: id, expectedGenerationId: null,
  exclusiveSalesOwnership: true }
test('an ownership declaration must be explicit and cannot submit provider, actor, team or books claims', () => {
  assert.deepEqual(FinanceBooksConfigureSchema.parse(input), input)
  for (const changed of [{ ...input, exclusiveSalesOwnership: false }, { ...input, exclusiveSalesOwnership: undefined },
    { ...input, nativeBooksId: id }, { ...input, connectionId: id }, { ...input, teamId: id },
    { ...input, actorId: id }, { ...input, verified: true }, { ...input, invoiceRead: true },
    { ...input, contractVersion: 2 }]) assert.equal(FinanceBooksConfigureSchema.safeParse(changed).success, false)
})
test('configuration responses cannot be presented as financial read admission or carry a ledger', () => {
  const setup = { organizationId: id, teamId: id, connection: { id, label: 'Synthetic Xero', version: id },
    books: { id, name: 'Synthetic books' }, binding: null, canAdmin: true, financialReadEnabled: false }
  assert.deepEqual(FinanceBooksSetupSchema.parse(setup), setup)
  for (const changed of [{ ...setup, financialReadEnabled: true }, { ...setup, records: [] },
    { ...setup, amount: '0' }, { ...setup, forecast: [] }, { ...setup, credentialRef: 'secret_fixture' }])
    assert.equal(FinanceBooksSetupSchema.safeParse(changed).success, false)
  assert.equal(FinanceBooksPreparationSchema.safeParse({ preparationId: id,
    expiresAt: '2026-11-08T00:00:00Z', setup }).success, true)
})
