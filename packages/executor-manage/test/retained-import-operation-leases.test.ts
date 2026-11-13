import assert from 'node:assert/strict'
import test from 'node:test'
import type { ExecutorT3ImportGrant, ExecutorT3ImportReadLease, Prisma } from '@prisma/client'
import type { RetainedImportOperationBinding } from '@nessie/schemas'
import type { T3OperationAdmission } from '../src/t3-session/authorization/operation-admission.js'
import { consumeT3OperationCatalogLeases } from '../src/t3-session/ownership/import-operation-leases.js'
import { requireImportOperationBinding } from '../src/t3-session/ownership/import-operation-binding.js'

const binding: RetainedImportOperationBinding = { requestDigest: 'a'.repeat(64),
  relayRequestDigest: `hmac-sha256:${'b'.repeat(64)}`, correlationId: 'read:one',
  scope: { kind: 'thread', threadId: 'original:thread' } }

test('catalog lease issuer rejects an unregistered operation object before consulting source rows', async () => {
  const admission = { actor: {}, reference: {}, deadline: new Date(Date.now() + 60_000).toISOString(),
    requestDigest: binding.requestDigest, request: {}, targets: [], purpose: 'read' } as unknown as T3OperationAdmission
  await assert.rejects(consumeT3OperationCatalogLeases({} as Prisma.TransactionClient, admission),
    { code: 'T3_ENVIRONMENT_AUTHORITY_CHANGED' })
})

test('operation digest, keyed digest, correlation and narrowed thread cannot be substituted', async () => {
  const lease = { purpose: 'catalog', operationBinding: binding } as unknown as ExecutorT3ImportReadLease
  for (const supplied of [undefined, { ...binding, requestDigest: 'c'.repeat(64) },
    { ...binding, relayRequestDigest: `hmac-sha256:${'c'.repeat(64)}` },
    { ...binding, correlationId: 'read:other' }, { ...binding, scope: { kind: 'environment' as const } },
    { ...binding, scope: { kind: 'thread' as const, threadId: 'original:other' } }]) {
    await assert.rejects(requireImportOperationBinding({} as Prisma.TransactionClient,
      {} as ExecutorT3ImportGrant, lease, supplied), { code: 'SCOPE_ENTITLEMENT_DENIED' })
  }
})

test('retired, expired and replaced-epoch relays cannot authorize native verification', async () => {
  const lease = { purpose: 'catalog', operationBinding: binding, connectionEpoch: 1n } as unknown as ExecutorT3ImportReadLease
  const grant = { executorId: 'executor', environmentId: 'environment' } as ExecutorT3ImportGrant
  for (const patch of [{ state: 'cancelled' }, { state: 'complete' }, { connectionEpoch: 2n },
    { expiresAt: new Date(0) }, { requestDigest: `hmac-sha256:${'c'.repeat(64)}` }, { requestCiphertext: null }]) {
    const tx = { executorT3Relay: { findUnique: async () => ({ state: 'offered', connectionEpoch: 1n,
      requestDigest: binding.relayRequestDigest, requestCiphertext: 'protected-spool',
      expiresAt: new Date(Date.now() + 30_000), ...patch }) } } as unknown as Prisma.TransactionClient
    await assert.rejects(requireImportOperationBinding(tx, grant, lease, binding), { code: 'SCOPE_ENTITLEMENT_DENIED' })
  }
})

test('bootstrap cannot gain an operation binding on its recheck', async () => {
  await assert.rejects(requireImportOperationBinding({} as Prisma.TransactionClient, {} as ExecutorT3ImportGrant,
    { operationBinding: null } as ExecutorT3ImportReadLease, binding), { code: 'SCOPE_ENTITLEMENT_DENIED' })
})
