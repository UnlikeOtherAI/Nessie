import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { KelpieCommandSchema, KelpieHelloSchema, KelpieNativeFrameSchema,
  KelpieOperationInputSchema, KELPIE_MAX_OUTPUT_BYTES } from '../kelpie.js'
test('tab actions require an exact tab/document pair and bounded JSON output', () => {
  const command = { type: 'command', generation: randomUUID(), jobId: randomUUID(), attemptId: randomUUID(),
    seq: 1, deadline: new Date().toISOString(), operation: 'click', tabId: 'tab-1', tabVersion: 'version-1',
    input: { selector: '#submit' } }
  assert.equal(KelpieCommandSchema.safeParse(command).success, true)
  assert.equal(KelpieCommandSchema.safeParse({ ...command, tabVersion: null }).success, false)
  assert.equal(KelpieCommandSchema.safeParse({ ...command, tabId: null }).success, false)
  assert.equal(KelpieCommandSchema.safeParse({ ...command, operation: 'open', tabId: null, tabVersion: null,
    input: { url: 'https://example.test' } }).success, true)
  for (const operation of ['tabs', 'open']) {
    const input = operation === 'open' ? { url: 'https://example.test' } : {}
    assert.equal(KelpieCommandSchema.safeParse({ ...command, operation, input }).success, false)
    assert.equal(KelpieCommandSchema.safeParse({ ...command, operation, input, tabId: null }).success, false)
    assert.equal(KelpieCommandSchema.safeParse({ ...command, operation, input, tabVersion: null }).success, false)
    assert.equal(KelpieCommandSchema.safeParse({ ...command, operation, input,
      tabId: null, tabVersion: null }).success, true)
  }
  const event = { type: 'event', generation: command.generation, jobId: command.jobId,
    attemptId: command.attemptId, seq: 2, state: 'completed', output: { text: 'é'.repeat(KELPIE_MAX_OUTPUT_BYTES) } }
  assert.equal(KelpieNativeFrameSchema.safeParse(event).success, false)
})
test('native operations reject arbitrary execution, credential URLs and unsupported arguments', () => {
  const valid = [
    ['tabs', {}], ['open', { url: 'https://example.test/page' }], ['navigate', { url: 'http://example.test' }],
    ['snapshot', { includeScreenshot: false }], ['click', { selector: '#submit' }],
    ['type', { selector: 'input', text: 'Příští týden' }], ['scroll', { deltaY: 10000, deltaX: -10000 }],
    ['back', {}], ['forward', {}], ['reload', {}], ['extract', { question: 'Čím se liší?', maxOutputCharacters: 6000 }],
  ] as const
  for (const [operation, input] of valid) {
    assert.equal(KelpieOperationInputSchema.safeParse({ operation, input }).success, true)
  }
  const invalid = [
    ['open', { url: 'https://account:secret@example.test' }], ['navigate', { url: 'javascript:alert(1)' }],
    ['snapshot', { evaluate: 'document.cookie' }], ['click', { x: 10, y: 20 }],
    ['type', { selector: 'input', text: 'a'.repeat(12001) }], ['scroll', { deltaY: Infinity }],
    ['scroll', { deltaY: 10001 }], ['extract', { question: 'facts', maxOutputCharacters: 6001 }],
  ]
  for (const [operation, input] of invalid) {
    assert.equal(KelpieOperationInputSchema.safeParse({ operation, input }).success, false)
  }
})
test('hello accepts supported native metadata only, never caller-owned account identity', () => {
  const hello = { type: 'hello', protocol: 1, ticket: 'ticket', installationId: randomUUID(), label: 'Browser',
    platform: 'ios', capabilities: ['browser.control'], lifecycle: 'ready', modelReady: false,
    modelInstalled: false, modelCapabilities: [], delegatedBrowsing: false }
  assert.equal(KelpieHelloSchema.safeParse(hello).success, true)
  assert.equal(KelpieHelloSchema.safeParse({ ...hello, ownerSubject: 'other-account' }).success, false)
})
