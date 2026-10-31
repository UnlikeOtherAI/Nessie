import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { ProviderMessage } from '@nessie/runtime'
import { createConsumedSourceSink } from './disclosure-basis.js'
import { sourceReceiptFromSink } from './context-source-receipt.js'
import { coverProviderInputComponent, finalizeProvenancedProviderInput, openProvenancedProviderInput,
  retainPersonalProviderInputAuthority } from './provenanced-provider-input.js'

const privateReceipt = () => {
  const sink = createConsumedSourceSink()
  const channelId = randomUUID()
  sink.add({ scopeType: 'channel', scopeId: channelId })
  sink.addPrivateConversationSource({ sourceAuthorUserId: randomUUID(), sourceChannelId: channelId })
  return sourceReceiptFromSink('private-source', sink)
}

test('personal-input authority overflow refuses the proof without dropping private source restrictions', () => {
  const receipt = privateReceipt()
  const message = coverProviderInputComponent({ role: 'user', content: 'Synthetic private source' } as ProviderMessage,
    'conversation', [receipt])
  const finalized = finalizeProvenancedProviderInput([message])
  if (finalized.kind !== 'ready') return assert.fail('Covered source must finalize')
  const before = structuredClone(openProvenancedProviderInput(finalized.providerInput))
  const contextReceipts = Array.from({ length: 3000 }, () => receipt)
  assert.ok(Buffer.byteLength(JSON.stringify(contextReceipts), 'utf8') > 512 * 1024)

  assert.throws(() => retainPersonalProviderInputAuthority(finalized.providerInput,
    'a'.repeat(64), [message], receipt, contextReceipts), /supported limit/)

  assert.deepEqual(openProvenancedProviderInput(finalized.providerInput), before)
  const bounded = retainPersonalProviderInputAuthority(finalized.providerInput, 'a'.repeat(64), [message], receipt)
  assert.deepEqual(bounded?.components[0]?.sourceReceipts, [receipt])
  assert.deepEqual(bounded?.consumedReceipt, receipt)
})

test('serialized handles and messages cannot recover process-local personal-input authority', () => {
  const receipt = privateReceipt()
  const message = coverProviderInputComponent({ role: 'user', content: 'Synthetic private source' } as ProviderMessage,
    'conversation', [receipt])
  const finalized = finalizeProvenancedProviderInput([message])
  if (finalized.kind !== 'ready') return assert.fail('Covered source must finalize')
  const serialized = JSON.stringify(finalized.providerInput)
  assert.equal(serialized, '{}')
  const restored = JSON.parse(serialized) as typeof finalized.providerInput
  assert.equal(openProvenancedProviderInput(restored), null)
  assert.equal(retainPersonalProviderInputAuthority(restored, 'b'.repeat(64), [message], receipt), null)
  assert.deepEqual(finalizeProvenancedProviderInput(JSON.parse(JSON.stringify([message]))),
    { kind: 'unclassified_input' })
})

test('personal catalogue_skill input retains exact metadata-release restrictions without document bodies', () => {
  const sink = createConsumedSourceSink()
  const source = { kind: 'platform_skill_release' as const, id: randomUUID(),
    version: randomUUID(), hash: 'c'.repeat(64) }
  sink.recordAdmittedVersion!(source)
  const receipt = sourceReceiptFromSink('skill-index', sink)
  const message = coverProviderInputComponent({ role: 'user', content: 'Published skill metadata: synthetic directory' },
    'catalogue_skill', [receipt])
  const finalized = finalizeProvenancedProviderInput([message])
  if (finalized.kind !== 'ready') return assert.fail('Covered catalogue metadata must finalize')
  const authority = retainPersonalProviderInputAuthority(finalized.providerInput, 'd'.repeat(64), [message], receipt)
  assert.equal(authority?.components[0]?.adapter, 'catalogue_skill')
  assert.deepEqual(authority?.components[0]?.sourceReceipts[0]?.versions, [source])
  assert.deepEqual(authority?.consumedReceipt.versions, [source])
  assert.equal(JSON.stringify(authority).includes('Published skill metadata: synthetic directory'), false)
})
