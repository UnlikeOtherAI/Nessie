import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { loadFinanceNativeSourceEvidence, financeNativeSourceRequirement } from '../src/finance-native-source-evidence.js'

const fixture = () => {
  const scope = { organizationId: randomUUID(), teamId: randomUUID() }, ledgerId = randomUUID(), key = randomUUID()
  const id = randomUUID(), resultId = randomUUID()
  const row = { id, ledgerId, key, action: 'allocation.reverse', contractVersion: 1, inputHash: 'a'.repeat(64),
    humanSubject: 'original-human', agentId: randomUUID(), resultId,
    event: { ledgerId, operationId: id, entityId: resultId, kind: 'allocation.reverse', sequence: 12n,
      knownAt: new Date('2026-11-08T12:00:00Z'), effectiveAt: new Date('2026-10-08T12:00:00Z') } }
  const state = { exists: true, ledgerExists: true }
  const db = { financeNativeLedger: { findFirst: async (query: unknown) => {
    assert.deepEqual(query, { where: { id: ledgerId, ...scope }, select: { id: true, lastSequence: true } })
    return state.ledgerExists ? { id: ledgerId, lastSequence: 99n } : null
  } }, financeNativeOperation: { findFirst: async (query: unknown) => {
    assert.deepEqual(query, { where: { ledgerId, key, action: 'allocation.reverse' }, include: { event: true } })
    return state.exists ? row : null
  } } } as unknown as PrismaClient
  return { db, scope, ledgerId, key, row, state }
}

test('source resolver pins exact committed receipt, original attribution and append-only event without view coupling', async () => {
  const f = fixture()
  const selected = { kind: 'operation_receipt' as const, ledgerId: f.ledgerId, key: f.key,
    action: 'allocation.reverse' as const, access: 'original_action' as const }
  const result = await loadFinanceNativeSourceEvidence(f.db, f.scope, selected)
  assert.equal(result.kind, 'operation_receipt')
  if (result.kind !== 'operation_receipt') return assert.fail('Expected committed receipt')
  assert.deepEqual(financeNativeSourceRequirement(result), { resourceType: 'finance_settlement', action: 'revoke' })
  assert.equal(result.receipt.id, f.row.id)
  assert.equal(result.receipt.sequence, '12')
  assert.deepEqual(result.receipt.actor, { humanSubject: f.row.humanSubject, agentId: f.row.agentId })
  assert.equal(result.receipt.inputHash, f.row.inputHash)
  const reopened = await loadFinanceNativeSourceEvidence(f.db, f.scope, { ...selected, access: 'view' })
  assert.deepEqual(financeNativeSourceRequirement(reopened), { resourceType: 'finance_settlement', action: 'view' })
  f.state.exists = false
  await assert.rejects(loadFinanceNativeSourceEvidence(f.db, f.scope, selected), { reason: 'source_changed' })
  f.state.exists = true; f.row.event.entityId = randomUUID()
  await assert.rejects(loadFinanceNativeSourceEvidence(f.db, f.scope, selected), { reason: 'source_changed' })
  f.state.ledgerExists = false
  await assert.rejects(loadFinanceNativeSourceEvidence(f.db, f.scope, selected), { reason: 'source_changed' })
})
