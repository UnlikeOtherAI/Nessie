import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { decodeExecutorT3Request, T3_SOURCE_COMMIT } from '@nessie/schemas/t3-session'
import { t3InitiatedCommandIdentity } from '../src/t3-session/broker/command-identity.js'
import { t3LaunchReceiptEvidence } from '../src/t3-session/broker/launch-receipt-evidence.js'

test('reconciliation receipt metadata never turns observation into an original terminal reply', () => {
  const base = { sourceSequence: null, providerObservationRef: null, rejectionCode: null }
  assert.deepEqual(t3LaunchReceiptEvidence({ ...base, state: 'prepared' }), { state: 'prepared' })
  assert.deepEqual(t3LaunchReceiptEvidence({ ...base, state: 'unknown' }), { state: 'unknown' })
  const observed = t3LaunchReceiptEvidence({ ...base, state: 'provider_observed',
    sourceSequence: 42n, providerObservationRef: 'actual:observation' })
  assert.deepEqual(observed, { state: 'provider_observed', sourceSequence: '42',
    providerObservationRef: 'actual:observation' })
  assert.equal('reply' in observed, false)
  assert.equal('outcome' in observed, false)
  assert.deepEqual(t3LaunchReceiptEvidence({ ...base, state: 'rejected', rejectionCode: 'denied' }),
    { state: 'rejected', rejectionCode: 'denied' })
  for (const invalid of [
    { ...base, state: 'complete' }, { ...base, state: 'admitted' },
    { ...base, state: 'admitted', sourceSequence: -1n },
    { ...base, state: 'admitted', sourceSequence: BigInt(Number.MAX_SAFE_INTEGER) + 1n },
    { ...base, state: 'provider_observed', sourceSequence: 42n },
    { ...base, state: 'rejected', sourceSequence: 42n, rejectionCode: 'conflict' },
  ]) assert.throws(() => t3LaunchReceiptEvidence(invalid), { code: 'T3_RECEIPT_EVIDENCE_INVALID' })
})

test('first intake and reconciliation share the exact actor/input/initiated-command fingerprint', () => {
  // Codec/fingerprint fixture only; this actor is never an admission or a grant.
  const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: randomUUID() },
    tenant: { organizationId: randomUUID(), teamId: randomUUID() }, actionContext: { requestId: 'fixture' } })
  const raw = { transportVersion: 1, protocolVersion: 2, sourceRevision: T3_SOURCE_COMMIT,
    executorId: randomUUID(), environmentId: 'env:original', runtimeGeneration: 'runtime:held',
    connectionEpoch: '7', correlationId: 'attempt:original', relayOrdinal: 0, kind: 'request', commandId: 'command:one',
    method: 'orchestration.dispatchCommand', input: { type: 'thread.metadata.update', threadId: 'thread:one',
      commandId: 'command:one', title: 'Původní název 原文' } }
  const request = decodeExecutorT3Request(raw)
  const initiation = { version: 1, entrypoint: 'mcp', actorType: 'user', actorId: actor.actor.actorId }
  const key = 'synthetic-reconciliation-key'
  const first = t3InitiatedCommandIdentity(key, actor, request, initiation)
  const saved = { actorReference: first.captured, fingerprint: first.fingerprint,
    fingerprintKeyVersion: first.fingerprintKeyVersion }
  assert.equal(t3InitiatedCommandIdentity(key, actor, request, initiation, saved).fingerprint, first.fingerprint)
  assert.throws(() => t3InitiatedCommandIdentity(key, actor,
    decodeExecutorT3Request({ ...raw, input: { ...raw.input, title: 'changed' } }), initiation, saved))
  assert.throws(() => t3InitiatedCommandIdentity(key, actor, request,
    { ...initiation, entrypoint: 'gateway' }, saved))
  assert.throws(() => t3InitiatedCommandIdentity(key,
    { ...actor, actor: { ...actor.actor, actorId: randomUUID() } }, request, initiation, saved))
})
