import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { loadFinanceNativeSourceEvidence } from '../src/finance-native-source-evidence.js'

const fixture = () => {
  const scope = { organizationId: randomUUID(), teamId: randomUUID() }, ledgerId = randomUUID()
  const documentId = randomUUID(), issuerId = randomUUID(), operationId = randomUUID()
  const state = { sequence: 2n, documentHash: 'a'.repeat(64), configurationHash: 'b'.repeat(64), missing: false }
  const db = {
    financeNativeLedger: { findFirst: async (query: unknown) => {
      assert.deepEqual(query, { where: { id: ledgerId, ...scope }, select: { id: true, lastSequence: true } })
      return state.missing ? null : { id: ledgerId, lastSequence: state.sequence }
    } },
    financeNativeDocument: { findFirst: async (query: unknown) => {
      assert.deepEqual(query, { where: { ledgerId, id: documentId },
        select: { id: true, kind: true, operationId: true, evidenceHash: true } })
      return { id: documentId, kind: 'invoice', operationId, evidenceHash: state.documentHash }
    } },
    financeNativeIssuerVersion: { findFirst: async (query: unknown) => {
      assert.deepEqual(query, { where: { ledgerId, issuerId, version: 1 },
        select: { issuerId: true, version: true, operationId: true, configurationHash: true } })
      return { issuerId, version: 1, operationId, configurationHash: state.configurationHash }
    } },
    financeNativeEvent: { findUnique: async (query: unknown) => {
      assert.deepEqual(query, { where: { ledgerId_sequence: { ledgerId, sequence: 2n } },
        select: { operationId: true } })
      return { operationId }
    } },
  } as unknown as PrismaClient
  return { db, scope, ledgerId, documentId, issuerId, operationId, state }
}

test('native document and issuer source identities pin only exact immutable commercial references', async () => {
  const f = fixture()
  assert.deepEqual(await loadFinanceNativeSourceEvidence(f.db, f.scope,
    { kind: 'document', ledgerId: f.ledgerId, documentId: f.documentId }), { kind: 'document', ledgerId: f.ledgerId,
    documentId: f.documentId, documentKind: 'invoice', operationId: f.operationId, evidenceHash: 'a'.repeat(64) })
  const config = await loadFinanceNativeSourceEvidence(f.db, f.scope,
    { kind: 'issuer_configuration', ledgerId: f.ledgerId, issuerId: f.issuerId, version: 1 })
  f.state.sequence++
  assert.deepEqual(await loadFinanceNativeSourceEvidence(f.db, f.scope,
    { kind: 'issuer_configuration', ledgerId: f.ledgerId, issuerId: f.issuerId, version: 1 }), config)
  f.state.missing = true
  await assert.rejects(loadFinanceNativeSourceEvidence(f.db, f.scope,
    { kind: 'document', ledgerId: f.ledgerId, documentId: f.documentId }), { reason: 'source_changed' })
})

test('moving current and explicit historical ledger sources have different admissible generation semantics', async () => {
  const f = fixture()
  const selected = { kind: 'ledger_snapshot' as const, ledgerId: f.ledgerId, throughSequence: '2' }
  const current = await loadFinanceNativeSourceEvidence(f.db, f.scope, { ...selected, mode: 'current' })
  assert.equal(current.kind, 'ledger_snapshot')
  f.state.sequence++
  await assert.rejects(loadFinanceNativeSourceEvidence(f.db, f.scope, { ...selected, mode: 'current' }),
    { reason: 'source_changed' })
  const historical = await loadFinanceNativeSourceEvidence(f.db, f.scope, { ...selected, mode: 'historical' })
  assert.deepEqual(historical, { ...selected, mode: 'historical', boundaryOperationId: f.operationId })
  await assert.rejects(loadFinanceNativeSourceEvidence(f.db, f.scope,
    { ...selected, mode: 'historical', throughSequence: '4' }), { reason: 'source_changed' })
})
