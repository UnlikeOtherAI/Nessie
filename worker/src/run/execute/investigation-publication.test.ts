import assert from 'node:assert/strict'
import test from 'node:test'
import type { LoopResumeState } from '../loop-resume.js'
import { investigationReceipts, restoreInvestigations } from './investigation-receipts.js'
import { investigationFollowup } from './investigation-followup.js'
import { handleRunLoopOutcome } from './run-outcome.js'
import { investigationFixture, snippet } from './investigation-publication.fixture.js'

test('a trigger and a claimed steer seal their receipts with the turns and the watermark, and regain both citations on restart', async () => {
  const h = investigationFixture()
  await h.admitTrigger()
  const turns = await h.arrivals.deliver(messages => ({ messages } as LoopResumeState))
  assert.ok(turns.some(m => m.content?.includes(snippet)))
  const state = h.writes[0]!
  assert.ok(state.conversationWatermark?.read.some(r => r.id === h.steer))
  assert.deepEqual(state.investigationReceipts?.map(r => r.questionId), [h.original, h.steer])
  assert.ok(!JSON.stringify(state.investigationReceipts).includes('Registry'))
  await h.callbacks.onCheckpoint!(state)
  assert.deepEqual(h.writes[1]!.investigationReceipts, state.investigationReceipts)
  h.context.investigationCitations = []
  await restoreInvestigations(h.deps, h.payload, h.context, state)
  assert.deepEqual(h.context.investigationCitations.map(c => c.url), [h.result.url, h.result.url])
  for (const gap of [undefined, { investigationReceipts: [] }, { ...state, conversationWatermark: null },
    { ...state, conversationWatermark: { ...state.conversationWatermark!, read: [] } },
    { ...state, investigationReceipts: state.investigationReceipts!.slice(0, 1) }]) {
    await assert.rejects(restoreInvestigations(h.deps, h.payload, h.context, gap), /could not be verified/)
  }
  h.result.snippet = 'updated after the checkpoint'
  await assert.rejects(restoreInvestigations(h.deps, h.payload, h.context, state), /changed/)
})

test('revoking room access after admission withholds fallback text, activity bytes and completion', async () => {
  const h = investigationFixture()
  await h.admitTrigger()
  h.access.readable = false
  await h.callbacks.onTextDelta(snippet)
  await h.callbacks.onToolCallStart(snippet, { query: snippet }, 'call')
  await h.callbacks.onToolCallEnd(snippet, { query: snippet }, snippet, 10, true, snippet, new Date(), undefined, undefined, 'call')
  assert.ok(JSON.stringify(h.activity).includes('agent.tool.start'))
  assert.ok(!JSON.stringify(h.activity).includes(snippet))
  await assert.rejects(handleRunLoopOutcome(h.deps, h.payload, h.context, {
    loopResult: { finalText: snippet },
  } as Parameters<typeof handleRunLoopOutcome>[3]), /could not be verified/)
  assert.ok(!JSON.stringify(h.activity).includes('stream.done'))
})

test('completion replay emits a refetch marker and withholds a summary if the source changes between effects', async () => {
  const h = investigationFixture()
  await h.admitTrigger()
  const job = { source: h.payload, responseText: snippet,
    investigationReceipts: investigationReceipts(h.context.investigationCitations),
    delivery: { kind: 'message', content: snippet, restricted: false },
  } as Parameters<typeof investigationFollowup>[1]
  const followup = await investigationFollowup(h.deps, job, h.context)
  assert.equal(followup.delivery.kind === 'message' && followup.delivery.content, '')
  assert.equal(await followup.currentAnswer(), snippet)
  h.result.snippet = 'changed after completion'
  assert.equal(await followup.currentAnswer(), '')
  const legacy = await investigationFollowup(h.deps, { ...job, investigationReceipts: undefined }, h.context)
  assert.equal(await legacy.currentAnswer(), '')
  assert.ok(legacy.delivery.kind === 'message' && legacy.delivery.restricted && !legacy.delivery.content)
})
