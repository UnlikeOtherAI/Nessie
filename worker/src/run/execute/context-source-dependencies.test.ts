import assert from 'node:assert/strict'
import test from 'node:test'
import { admitContextBlock, createContextManifest } from '@deep/agent'
import { receiptsForContextBlocks } from './context-source-dependencies.js'
import { sourceReceiptFromSink } from './context-source-receipt.js'
import { createConsumedSourceSink } from './disclosure-basis.js'
import { coverProviderInputComponent, deriveProviderInputComponent,
  providerInputSourceReceiptsOf, retainProviderInputComponent } from './provenanced-provider-input.js'
import type { StoredContextView } from './context-state-store.js'

test('carried blocks resolve only their exact transitive source versions', () => {
  const turnSink = createConsumedSourceSink()
  turnSink.recordAdmittedVersion!({ kind: 'message', id: 'task', hash: 'task-hash', version: '1' })
  const task = sourceReceiptFromSink('turn', turnSink)
  const coreSink = createConsumedSourceSink()
  coreSink.recordAdmittedVersion!({ kind: 'knowledge_version', id: 'private-core', hash: 'core-hash', version: '1' })
  const core = sourceReceiptFromSink('instructions', coreSink)
  const scope = { principal: 'user:one', team: 'team', work: 'parent' }
  const span = { id: 'span', version: '1', hash: 'span-hash' }
  const block = admitContextBlock({ id: 'task', kind: 'request', retention: 'protected', trust: 'user', scope,
    sources: [span], messages: [{ role: 'user', content: '原文 task' }] })
  const state: StoredContextView = { version: 1, sourceReceipts: [task, core],
    spanSources: [{ source: span, dependencies: [task.source], length: 9, evidenceRef: 'archive' },
      { source: { ...span, version: '2' }, dependencies: [core.source], length: 9, evidenceRef: 'later' }],
    manifest: createContextManifest({ revision: 1, strategy: 'standard', policyRevision: 'standard:1',
      scope, blocks: [block] }) }
  assert.deepEqual(receiptsForContextBlocks(state, [block]), [task])
  const generated = admitContextBlock({ ...block, id: 'derived', kind: 'working', trust: 'derived',
    retention: 'editable', sources: [task.source, core.source] })
  assert.deepEqual(receiptsForContextBlocks(state, [generated]), [task, core],
    'derived work still requires every source it used')
  const unresolved = admitContextBlock({ ...block, sources: [{ ...task.source, version: 'unknown' }] })
  assert.throws(() => receiptsForContextBlocks(state, [unresolved]), /no admitted receipt/)
  const cycle = { ...state, spanSources: [{ source: span, dependencies: [span], length: 9, evidenceRef: 'cycle' }] }
  assert.throws(() => receiptsForContextBlocks(cycle, [block]), /cycle/)
})

test('source adapter metadata survives transformations without entering serialized model input', () => {
  const receipt = sourceReceiptFromSink('turn', createConsumedSourceSink())
  const original = coverProviderInputComponent({ role: 'user' as const, content: 'Exact task' },
    'conversation', [receipt])
  const redacted = retainProviderInputComponent(original, { role: 'user' as const, content: 'Safe task' })
  const derived = deriveProviderInputComponent(redacted, { role: 'user' as const, content: 'Same lineage' },
    'secret_redaction')
  assert.deepEqual(providerInputSourceReceiptsOf(derived), [receipt])
  assert.deepEqual(JSON.parse(JSON.stringify(derived)), { role: 'user', content: 'Same lineage' })
  assert.equal(providerInputSourceReceiptsOf(deriveProviderInputComponent(
    { role: 'user', content: 'Uncovered' }, { role: 'user', content: 'Cannot self-attest' }, 'secret_redaction')),
  undefined)
})
