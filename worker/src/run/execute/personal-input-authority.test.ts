import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { hashJsonValue, type ProviderMessage } from '@nessie/runtime'
import { createConsumedSourceSink } from './disclosure-basis.js'
import { sourceReceiptFromSink } from './context-source-receipt.js'
import { coverCompactedProviderInput, coverProviderInputComponent, finalizeProvenancedProviderInput,
  retainPersonalProviderInputAuthority } from './provenanced-provider-input.js'

const fixture = () => {
  const sink = createConsumedSourceSink()
  const owner = randomUUID(), channel = randomUUID()
  sink.add({ scopeType: 'channel', scopeId: channel })
  sink.addPrivateConversationSource({ sourceAuthorUserId: owner, sourceChannelId: channel })
  return { receipt: sourceReceiptFromSink('retained-source', sink), owner, channel }
}

test('sealed personal input retains exact component lineage without private text', () => {
  const { receipt, owner } = fixture()
  const message = coverProviderInputComponent({ role: 'user', content: 'PRIVATE ORIGINAL TEXT' } as ProviderMessage,
    'conversation', [receipt])
  const finalized = finalizeProvenancedProviderInput([message])
  if (finalized.kind !== 'ready') return assert.fail('Covered source must finalize')
  const proof = retainPersonalProviderInputAuthority(finalized.providerInput, 'a'.repeat(64), [message], receipt)
  assert.equal(proof?.requestDigest, 'a'.repeat(64))
  assert.equal(proof?.components[0]?.digest, hashJsonValue(message))
  assert.equal(proof?.components[0]?.sourceReceipts[0]?.privateSources[0]?.sourceAuthorUserId, owner)
  assert.equal(JSON.stringify(proof).includes('PRIVATE ORIGINAL TEXT'), false)
  assert.equal(Object.isFrozen(proof), true)
})

test('compaction preserves inherited source restrictions and cannot turn a fake handle into authority', () => {
  const { receipt, owner } = fixture()
  const original = coverProviderInputComponent({ role: 'user', content: 'Original' } as ProviderMessage,
    'conversation', [receipt])
  const compacted = coverCompactedProviderInput([original], [{ role: 'user', content: 'Summary' }])
  const finalized = finalizeProvenancedProviderInput(compacted)
  if (finalized.kind !== 'ready') return assert.fail('Covered compaction must finalize')
  const proof = retainPersonalProviderInputAuthority(finalized.providerInput, 'b'.repeat(64), compacted, receipt)
  assert.equal(proof?.components[0]?.sourceReceipts[0]?.privateSources[0]?.sourceAuthorUserId, owner)
  assert.equal(retainPersonalProviderInputAuthority({} as typeof finalized.providerInput,
    'b'.repeat(64), compacted, receipt), null)
  assert.equal(retainPersonalProviderInputAuthority(finalized.providerInput, 'b'.repeat(64), [], receipt), null)
})


test('sealed input retains the exact document body disclosure grant without widening source scopes', () => {
  const sink = createConsumedSourceSink()
  const projectId = randomUUID(), versionId = randomUUID(), grantId = randomUUID()
  sink.add({ scopeType: 'project', scopeId: projectId })
  sink.recordAdmittedVersion?.({ kind: 'knowledge_version', id: versionId, version: '4',
    hash: 'a'.repeat(64), disclosureGrantId: grantId })
  const receipt = sourceReceiptFromSink('published-body', sink)
  const message = coverProviderInputComponent({ role: 'tool', content: 'Reviewed derived body' } as ProviderMessage,
    'tool_result', [receipt])
  const finalized = finalizeProvenancedProviderInput([message])
  if (finalized.kind !== 'ready') return assert.fail('Covered body must finalize')
  const proof = retainPersonalProviderInputAuthority(finalized.providerInput, 'b'.repeat(64), [message], receipt)
  assert.equal(proof?.consumedReceipt.versions[0]?.disclosureGrantId, grantId)
  assert.deepEqual(proof?.consumedReceipt.basis, [{ scopeType: 'project', scopeId: projectId }])
  assert.deepEqual(proof?.consumedReceipt.privateSources, [])
})
