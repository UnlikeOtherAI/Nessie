import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { KelpieCommandSchema, KelpieHelloSchema, KelpieNativeFrameSchema, KELPIE_MAX_OUTPUT_BYTES } from '../kelpie.js'
test('tab actions require an exact tab/document pair and bounded JSON output', () => {
  const command = { type: 'command', generation: randomUUID(), jobId: randomUUID(), attemptId: randomUUID(),
    seq: 1, deadline: new Date().toISOString(), operation: 'click', tabId: 'tab-1', tabVersion: 'version-1', input: {} }
  assert.equal(KelpieCommandSchema.safeParse(command).success, true)
  assert.equal(KelpieCommandSchema.safeParse({ ...command, tabVersion: null }).success, false)
  assert.equal(KelpieCommandSchema.safeParse({ ...command, tabId: null }).success, false)
  assert.equal(KelpieCommandSchema.safeParse({ ...command, operation: 'open', tabId: null, tabVersion: null }).success, true)
  const event = { type: 'event', generation: command.generation, jobId: command.jobId,
    attemptId: command.attemptId, seq: 2, state: 'completed', output: { text: 'é'.repeat(KELPIE_MAX_OUTPUT_BYTES) } }
  assert.equal(KelpieNativeFrameSchema.safeParse(event).success, false)
})
test('hello accepts supported native metadata only, never caller-owned account identity', () => {
  const hello = { type: 'hello', protocol: 1, ticket: 'ticket', installationId: randomUUID(), label: 'Browser',
    platform: 'ios', capabilities: ['browser.control'], lifecycle: 'ready', modelReady: false,
    modelInstalled: false, modelCapabilities: [], delegatedBrowsing: false }
  assert.equal(KelpieHelloSchema.safeParse(hello).success, true)
  assert.equal(KelpieHelloSchema.safeParse({ ...hello, ownerSubject: 'other-account' }).success, false)
})
