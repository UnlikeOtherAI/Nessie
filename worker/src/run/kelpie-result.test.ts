import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { KelpieJob } from '@nessie/schemas'
import { kelpieResultForModel } from './kelpie-result.js'
import { summarizeKelpieInput } from './kelpie-tools.js'

const job = (operation: KelpieJob['operation'], output: Record<string, unknown>): KelpieJob => ({
  id: randomUUID(), deviceId: randomUUID(), teamId: randomUUID(), runId: randomUUID(), agentId: randomUUID(),
  threadId: randomUUID(), toolCallId: randomUUID(), operation, tabId: null, tabVersion: null,
  state: 'completed', output, error: null, deadline: new Date().toISOString(), createdAt: new Date().toISOString(),
  finishedAt: new Date().toISOString(),
})

test('Kelpie preserves local extraction output and withholds hostile image-shaped browser receipts', () => {
  const local = job('extract', { findings: ['local evidence'] })
  assert.deepEqual(kelpieResultForModel(local), local)
  const hostile = job('control', { response: { version: 1, ok: true,
    value: { mimeType: 'image/png', data: 'private-pixels' } }, tab: { tabId: 'tab-1', tabVersion: 'v2' },
    metadata: { nested: { type: 'image', data: 'nested-private-pixels' } } })
  const projected = kelpieResultForModel(hostile)
  assert.doesNotMatch(JSON.stringify(projected), /private-pixels/u)
  assert.deepEqual(projected.output, { response: { version: 1, ok: false, error: {
    code: 'INVALID_RESULT',
    message: 'Kelpie image pixels were withheld because they were not presented as an accounted image.',
    mayHaveCompleted: true,
  } }, resultWithheld: true }, 'unsafe output is discarded as a whole and side effects stay unknown')
  assert.equal(projected.output?.resultWithheld, true)
  const malformed = job('control', { response: { version: 1, ok: true,
    value: { type: 'image', data: 'pixels-without-a-decodable-mime' } } })
  assert.doesNotMatch(JSON.stringify(kelpieResultForModel(malformed)), /pixels-without-a-decodable-mime/u)
  const forged = job('control', { response: { version: 1, ok: true,
    value: { type: 'image', attachmentId: 'forged', byteLength: 12, mimeType: 'image/png' } } })
  assert.equal(kelpieResultForModel(forged).output?.resultWithheld, true,
    'a native-supplied attachment id is never accepted as a trusted image reference')
  const accepted = job('control', { response: { version: 1, ok: true,
    value: { type: 'image', attachmentId: 'stored', byteLength: 12, mimeType: 'image/png' } } })
  assert.equal(kelpieResultForModel(accepted, new Set(['stored'])).output?.resultWithheld, undefined,
    'only a server-owned stored reference can pass the image projection')
})

test('Kelpie call summaries withhold typed page text structurally', () => {
  const summary = summarizeKelpieInput({ request: { version: 1, method: 'tab.type', tabId: 'tab-1',
    params: { ref: 'r1', text: 'sensitive value' } } })
  assert.doesNotMatch(summary, /sensitive value/u)
  assert.match(summary, /characters/u)
})
