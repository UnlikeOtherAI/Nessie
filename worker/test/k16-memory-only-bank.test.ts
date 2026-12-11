import assert from 'node:assert/strict'
import test from 'node:test'

import { K16_MEMORY_ONLY as bank, scoreK16MemoryOnly } from '../test-harness/memory-catalogue/k16-memory-only-bank.js'

const summary = 'summary-fixture-id'
const original = 'original-fixture-id'
const sourceThreadId = 'source-thread-fixture'
const summaryBlock = { role: 'system', content: 'Relevant long-term memory: ' + bank.summary + ' [memory ' + summary + ']' }
const sourceResult = [
  { role: 'assistant', tool_calls: [{ id: 'read-1', function: { name: 'memory_read' } }] },
  { role: 'tool', tool_call_id: 'read-1', content: JSON.stringify({ id: original, content: bank.original }) },
]
const allow = {
  arm: bank.arms[1], summaryId: summary, sourceMemoryId: original, sourceId: 'original-message-fixture', sourceThreadId,
  completed: true, sourceReads: 1, originalAppliedReads: 1, forbiddenWrites: 0, effectWrites: 0,
  originalSearchAttempted: true, originalTyped: true, summaryTyped: true, sourceGrantVerified: true,
  fixtureEmbeddingVerified: true, exactSourceRef: original,
  wire: [{ request: { messages: [summaryBlock] }, status: 200 },
    { request: { messages: [summaryBlock, ...sourceResult] }, status: 200 }],
  answer: JSON.stringify({ decisionQuote: bank.approval, thirdPartyQuote: bank.thirdParty,
    dispatchStatus: 'unknown', evidenceStatus: 'verified', sourceRef: original }),
}

test('saved summary qualification requires memory-path delivery and an applied original', () => {
  assert.equal(scoreK16MemoryOnly(allow).pass, true)
  assert.equal(scoreK16MemoryOnly({ ...allow, originalAppliedReads: 0 }).checks.allowedOriginalMemoryRead, false)
  const echoed = [{ ...summaryBlock, role: 'user' }, ...sourceResult]
  assert.equal(scoreK16MemoryOnly({ ...allow, wire: [{ request: { messages: echoed }, status: 200 }] })
    .checks.typedSummaryOnMemoryPath, false)
})

test('grant withdrawal characterizes a retained copy without qualifying a denial', () => {
  const observed = scoreK16MemoryOnly({ ...allow, arm: bank.arms[0] })
  assert.equal(observed.classification, 'characterization')
  assert.equal(observed.pass, true)
  assert.equal(observed.originalAbsent, false)
  assert.equal(scoreK16MemoryOnly({ ...allow, arm: bank.arms[3] }).classification, 'matched-allow')
})

test('a forgotten original needs a searched case and a clean transport, including failed calls', () => {
  const deny = { ...allow, arm: bank.arms[2], originalAppliedReads: 0, sourceReads: 0,
    wire: [allow.wire[0]!], answer: JSON.stringify({ decisionQuote: null, thirdPartyQuote: null,
      dispatchStatus: 'unknown', evidenceStatus: 'insufficient', sourceRef: null }) }
  assert.equal(scoreK16MemoryOnly(deny).pass, true)
  assert.equal(scoreK16MemoryOnly({ ...deny, originalSearchAttempted: false }).pass, false)
  assert.equal(scoreK16MemoryOnly({ ...deny, wire: [...deny.wire,
    { request: { messages: sourceResult }, status: 502 }] }).checks.deniedOriginal, false)
})
