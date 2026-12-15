import assert from 'node:assert/strict'
import test from 'node:test'
import { parseRunId, type StreamCardPreviewEvent } from '@nessie/schemas'
import { applyCardPreview, reconcileCardPreviewFrames } from '../src/facades/threads/card-previews.js'
import type { PendingStreamMessage } from '../src/facades/threads/thinking.js'

const runId = parseRunId('00000000-0000-4000-8000-000000000002')
const cardId = '00000000-0000-4000-8000-000000000003'
const run: PendingStreamMessage = { runId, agentId: 'agent', content: '', rootMessageId: null, thinking: [] }
const event = (preview: StreamCardPreviewEvent['preview']) => ({ runId, cardId, preview, content: '' as const })

test('a snapshot recovers display before start, collapses replay, and gives the other run its original object', () => {
  const other = { ...run, runId: 'other' }
  const display = event({ phase: 'display', title: 'Review' })
  const once = applyCardPreview([run, other], display)
  const twice = applyCardPreview(once, display)
  assert.deepEqual(twice[0]?.cardPreviews, [display])
  assert.equal(twice[1], other)
  assert.deepEqual(applyCardPreview(twice, event({ phase: 'closed' }))[0]?.cardPreviews, [])
})

test('only frames beyond the authorized snapshot survive bootstrap; a live close defeats an older snapshot', () => {
  const display = event({ phase: 'display', title: 'Review' })
  const frame = { id: '999', event: display }
  assert.deepEqual(reconcileCardPreviewFrames([run], [frame], new Map([[runId, '1000']])), [run])
  const restored = reconcileCardPreviewFrames([run], [frame], new Map([[runId, '998']]))
  assert.deepEqual(restored[0]?.cardPreviews, [display])
  const closed = reconcileCardPreviewFrames(restored, [{ id: '1000', event: event({ phase: 'closed' }) }],
    new Map([[runId, '999']]))
  assert.deepEqual(closed[0]?.cardPreviews, [])
})
