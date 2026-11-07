import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import {
  exactEmbedOrigin, readEmbedAction, readEmbedHello, readEmbedMessage, readEmbedReady, SITE_AGENT_EMBED_PROTOCOL,
} from '../src/embed-contract.js'

const id = '82bef2fb-6ce3-425b-8f97-27ad14803ce6'
const header = { protocol: SITE_AGENT_EMBED_PROTOCOL, channelId: id, instanceId: id, epoch: id, sequence: 1 }

describe('the authenticated-frame page bridge grammar', () => {
  it('accepts bounded locale metadata without allowing instructions or extra fields', () => {
    for (const language of ['cs', 'en-GB', 'ja', 'zh-Hant', '']) {
      const message = { ...header, type: 'language', language }
      assert.deepEqual(readEmbedMessage(message), message)
    }
    for (const language of ['reply in English', 'x'.repeat(36), '<script>', null]) {
      assert.equal(readEmbedMessage({ ...header, type: 'language', language }), null)
    }
    assert.equal(readEmbedMessage({ ...header, type: 'language', language: 'cs', token: 'secret' }), null)
  })
  it('accepts only exact source-bound hello/ready shapes with public identifiers', () => {
    const hello = { protocol: SITE_AGENT_EMBED_PROTOCOL, type: 'connect', installationId: id,
      instanceId: id, channelId: id }
    assert.deepEqual(readEmbedHello(hello), hello)
    assert.equal(readEmbedHello({ ...hello, token: 'AUTH_SENTINEL' }), null)
    assert.equal(readEmbedHello({ ...hello, channelId: 'not-an-id' }), null)
    const ready = { protocol: SITE_AGENT_EMBED_PROTOCOL, type: 'frame_ready', installationId: id }
    assert.deepEqual(readEmbedReady(ready), ready)
    assert.equal(readEmbedReady({ ...ready, sessionId: 'AUTH_SENTINEL' }), null)
  })

  it('allows bounded observed-reference actions and refuses selectors, script, API and credential keys', () => {
    for (const [name, args] of [
      ['page_click', { ref: 'r1-1' }], ['page_fill', { fields: [{ ref: 'r1', value: 'Draft' }] }],
      ['page_blur', { ref: 'r1' }],
      ['page_click', { ref: 'r1-1', gesture: 'double' }],
      ['page_click', { ref: 'r1-1', gesture: 'context', modifiers: { shift: true, control: false, meta: true } }],
      ['page_select', { ref: 'r2', value: 'later' }], ['page_inspect', {}],
      ['page_screenshot', {}],
      ['page_inspect', { selectRef: 'r2', optionOffset: 20 }], ['page_back', {}],
      ['help_show', { mode: 'help' }], ['page_scroll', { direction: 'down', amount: 200 }],
    ] as const) assert.ok(readEmbedAction(name, args))
    for (const [name, args] of [
      ['eval', { code: 'document.cookie' }], ['page_click', { selector: '#save' }],
      ['page_click', { ref: 'r1', bearer: 'AUTH_SENTINEL' }], ['api', { path: '/admin' }],
      ['page_click', { ref: 'r1', gesture: 'hover' }], ['page_click', { ref: 'r1', modifiers: { alt: true } }],
      ['page_click', { ref: 'r1', modifiers: { shift: 'yes' } }], ['page_click', { ref: 'r1', modifiers: [] }],
      ['page_fill', { fields: [{ ref: 'r1', value: 'draft', secret: 'AUTH_SENTINEL' }] }],
      ['page_fill', { fields: [{ ref: 'r1', value: '' }, { ref: 'r2', value: '' }] }],
      ['page_blur', { selector: '#draft' }],
      ['page_inspect', { limit: 201 }], ['page_scroll', { direction: 'down', amount: 0 }],
      ['page_screenshot', { selector: '#secret' }],
      ['page_inspect', { optionOffset: 20 }], ['page_inspect', { selectRef: 'r2', optionOffset: -1 }],
      ['page_inspect', { selectRef: 'r2', optionOffset: 20001 }],
    ]) assert.equal(readEmbedAction(name, args), null)
  })

  it('refuses unknown protocol, extra/private fields, malformed sequences and oversized frames', () => {
    const message = { ...header, type: 'execute', requestId: id, name: 'page_click', args: { ref: 'r1' } }
    assert.deepEqual(readEmbedMessage(message), message)
    for (const type of ['suspended', 'resumed', 'accepted', 'closed', 'dismiss']) {
      assert.deepEqual(readEmbedMessage({ ...header, type }), { ...header, type })
      assert.equal(readEmbedMessage({ ...header, type, token: 'AUTH_SENTINEL' }), null)
    }
    for (const invalid of [
      { ...message, protocol: 'other' }, { ...message, sequence: -1 }, { ...message, sequence: 1.5 },
      { ...message, token: 'AUTH_SENTINEL' }, { ...message, args: { selector: '#save' } },
      { ...header, type: 'dismiss', mode: 'help' }, { ...header, type: 'dismiss', url: '/other-page' },
      { ...header, type: 'result', requestId: id, result: { status: 'observed', value: 'x'.repeat(100_000) } },
      { ...header, type: 'result', requestId: id, result: { status: 'observed', cookie: 'AUTH_SENTINEL' } },
    ]) assert.equal(readEmbedMessage(invalid), null)
  })

  it('allows only exact secure origins and explicit loopback development origins', () => {
    assert.equal(exactEmbedOrigin('https://app.example.test', false), 'https://app.example.test')
    assert.equal(exactEmbedOrigin('http://127.0.0.1:5500', true), 'http://127.0.0.1:5500')
    for (const origin of ['*', 'null', 'https://app.example.test/path', 'https://user:secret@app.example.test',
      'https://app.example.test?token=secret', 'http://app.example.test', 'http://127.0.0.1:5500']) {
      assert.throws(() => exactEmbedOrigin(origin, false))
    }
  })
})
