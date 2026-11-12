import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { decodeExecutorT3Request } from '@nessie/executor-protocol/t3-session'
import { AuthorizedActionContextSchema } from '@nessie/executor-protocol/access-context'
import { fingerprintT3Command, requireSameT3Command, requireT3ReceiptTransition } from '../t3-session/receipts.js'

const key = new Uint8Array(32).fill(7)
const actor = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: randomUUID() },
  tenant: { organizationId: randomUUID(), teamId: randomUUID() }, actionContext: { requestId: 'synthetic' } })
const route = { transportVersion: 1, protocolVersion: 2, sourceRevision: '25bf84ab07f53f141c20239c63e383823a9d5ea0',
  executorId: randomUUID(), environmentId: 'opaque:environment', runtimeGeneration: 'runtime:one',
  connectionEpoch: '7', correlationId: 'request:one', relayOrdinal: 9, kind: 'request', commandId: 'command:one',
  method: 'orchestration.dispatchCommand', input: { type: 'thread.metadata.update', threadId: 'thread:one',
    commandId: 'command:one', title: 'Uprav tohle, pls — neztratit historii' } }

test('canonical keyed command fingerprints survive delivery retries and detect actor/body/source changes', () => {
  const fingerprint = (request: object) => fingerprintT3Command({ key, actor,
    request: decodeExecutorT3Request(request) })
  const original = fingerprint(route)
  assert.match(original, /^hmac-sha256:[a-f0-9]{64}$/)
  assert.equal(original.includes('historii'), false)
  assert.equal(original, fingerprint({ ...route, correlationId: 'retry', connectionEpoch: '8',
    runtimeGeneration: 'runtime:two', relayOrdinal: 0 }))
  assert.equal(original, fingerprint({ ...route, input: { title: route.input.title,
    commandId: 'command:one', threadId: 'thread:one', type: 'thread.metadata.update' } }))
  for (const candidate of [fingerprint({ ...route, environmentId: 'other' }),
    fingerprint({ ...route, input: { ...route.input, title: 'změněno' } }),
    fingerprintT3Command({ key, actor: { ...actor, actor: { ...actor.actor, actorId: randomUUID() } },
      request: decodeExecutorT3Request(route) })]) {
    assert.throws(() => requireSameT3Command(original, candidate), /CONFLICT/)
  }
  requireSameT3Command(original, original)
})

test('provider observation, admission and uncertainty require their own evidence', () => {
  requireT3ReceiptTransition('prepared', { state: 'unknown' })
  requireT3ReceiptTransition('unknown', { state: 'admitted', sourceSequence: 42n })
  requireT3ReceiptTransition('admitted', { state: 'provider_observed', sourceSequence: 42n, providerObservationRef: 'native:turn' })
  assert.throws(() => requireT3ReceiptTransition('provider_observed', { state: 'prepared' }), /TRANSITION/)
  assert.throws(() => requireT3ReceiptTransition('prepared', { state: 'provider_observed',
    sourceSequence: 42n, providerObservationRef: 'native:turn' }), /TRANSITION/)
  assert.throws(() => requireT3ReceiptTransition('unknown', { state: 'admitted', sourceSequence: -1n }), /SEQUENCE/)
})
