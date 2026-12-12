import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { FinanceNativeSettlementRecordSchema } from '@nessie/schemas'
import { FinanceNativeSettlementCommitSchema, FinanceNativeSettlementReviewSchema,
  FinanceNativeSettlementInventoryQuerySchema, FinanceNativeSettlementDetailQuerySchema } from '../src/services/finance-native-settlement/contract.js'

const ref = { organizationId: randomUUID(), teamId: randomUUID(), provider: 'deepcrm' as const,
  authorityBindingId: randomUUID(), nativeObjectId: 'company', nativeRecordId: 'economic-debtor' }
const review = { reference: ref, role: 'business' as const, authorityVersion: '2026-11-08T00:00:00.000Z',
  catalogSchemaVersion: '1', schemaVersion: '2', recordVersion: '3' }
const base = { contractVersion: 1 as const, key: randomUUID(), ledgerId: randomUUID(), settlementId: randomUUID(),
  issuer: { organizationId: ref.organizationId, teamId: ref.teamId, issuerId: randomUUID(), configurationVersion: 1 },
  debtor: ref, payer: { reference: null, description: 'Observed payer with no CRM link' },
  money: { currency: 'GBP' as const, amount: '9007199254740993.01' }, receivedDate: '2026-11-07',
  evidence: { kind: 'manual' as const, sourceKey: randomUUID(), reference: 'Observed receipt', attachmentId: null } }
const input = () => ({ ...structuredClone(base),
  reviewed: { debtor: structuredClone(review), payer: null, attachment: null } })

test('settlement commitment preserves exact money and distinguishes independent attempt/source keys', () => {
  const command = FinanceNativeSettlementCommitSchema.parse(input())
  assert.equal(command.money.amount, '9007199254740993.01')
  assert.notEqual(command.key, command.evidence.sourceKey)
  assert.equal(command.payer.reference, null)
  assert.equal(FinanceNativeSettlementCommitSchema.safeParse(base).success, false)
  assert.equal(FinanceNativeSettlementRecordSchema.safeParse(base).success, true)
})

test('reviewed refs, payer and original file are exact comparisons; authority flags and bank requests refuse', () => {
  for (const change of [
    { ...input(), authorized: true }, { ...input(), bankExecution: true },
    { ...input(), reviewed: { ...input().reviewed, authority: true } },
    { ...input(), reviewed: { ...input().reviewed, debtor: { ...review, reference: { ...ref, nativeRecordId: 'other' } } } },
    { ...input(), payer: { reference: ref, description: 'Linked payer missing review' } },
    { ...input(), evidence: { ...base.evidence, attachmentId: randomUUID() } },
    { ...input(), debtor: { ...ref, teamId: randomUUID() } },
    { ...input(), money: { currency: 'GBP', amount: '1.001' } },
    { ...input(), money: { currency: 'GBP', amount: '0' } },
    { ...input(), receivedDate: '2026-02-30' },
  ]) assert.equal(FinanceNativeSettlementCommitSchema.safeParse(change).success, false)
  assert.equal(FinanceNativeSettlementReviewSchema.safeParse({ ...input().reviewed,
    debtor: { ...review, displayName: 'Forbidden mirrored profile' } }).success, false)
})

test('review comparison does not depend on reference property insertion order', () => {
  const source = input()
  source.reviewed.debtor.reference = { nativeRecordId: ref.nativeRecordId, nativeObjectId: ref.nativeObjectId,
    authorityBindingId: ref.authorityBindingId, provider: ref.provider, teamId: ref.teamId,
    organizationId: ref.organizationId }
  assert.equal(FinanceNativeSettlementCommitSchema.safeParse(source).success, true)
})

test('settlement inventory accepts only bounded explicit economic scope and canonical historical points', () => {
  const snapshot = { ledgerId: base.ledgerId, throughSequence: '0' }
  assert.equal(FinanceNativeSettlementInventoryQuerySchema.parse({ snapshot }).limit, 25)
  for (const invalid of [{ snapshot, limit: 101 }, { snapshot, afterId: randomUUID() },
    { snapshot, filter: { basis: 'reviewed_association', client: ref } },
    { snapshot: { ...snapshot, knownThrough: '2026-02-30T00:00:00.000Z' } },
    { snapshot: { ...snapshot, throughSequence: '9223372036854775808' } }])
    assert.equal(FinanceNativeSettlementInventoryQuerySchema.safeParse(invalid).success, false)
  assert.equal(FinanceNativeSettlementDetailQuerySchema.safeParse({ snapshot,
    settlementId: randomUUID() }).success, true)
  assert.equal(FinanceNativeSettlementDetailQuerySchema.safeParse({ snapshot, settlementId: randomUUID(),
    authority: true }).success, false)
})
