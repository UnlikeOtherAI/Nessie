import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { readCommand, readEnvelope, SITE_AGENT_PROTOCOL } from '../src/contract.js'

describe('the private site browser contract', () => {
  it('admits only bounded observed-reference operations', () => {
    assert.deepEqual(readCommand({ kind: 'inspect', limit: 20 }), { kind: 'inspect', limit: 20 })
    assert.deepEqual(readCommand({ kind: 'fill', fields: [{ ref: 'r1-1', value: 'Draft' }] }), {
      kind: 'fill', fields: [{ ref: 'r1-1', value: 'Draft' }],
    })
    assert.equal(readCommand({ kind: 'eval', code: 'alert(1)' }), null)
    assert.equal(readCommand({ kind: 'click', selector: '#save' }), null)
    assert.equal(readCommand({ kind: 'fill', fields: Array.from({ length: 11 }, () => ({ ref: 'r', value: '' })) }), null)
    assert.equal(readCommand({ kind: 'inspect', limit: 201 }), null)
  })

  it('rejects malformed and oversized frames before dispatch', () => {
    const frame = { protocol: SITE_AGENT_PROTOCOL, messageId: 'm', type: 'operation.execute',
      connectionId: 'c', leaseEpoch: 1, documentId: 'd', sequence: 1, payload: { kind: 'inspect' } }
    assert.deepEqual(readEnvelope(JSON.stringify(frame)), frame)
    assert.equal(readEnvelope(JSON.stringify({ ...frame, leaseEpoch: -1 })), null)
    assert.equal(readEnvelope(JSON.stringify({ ...frame, sequence: -1 })), null)
    assert.equal(readEnvelope(JSON.stringify({ ...frame, protocol: 'other' })), null)
    assert.equal(readEnvelope(JSON.stringify({ ...frame, payload: 'x'.repeat(70_000) })), null)
    assert.equal(readEnvelope('{broken'), null)
  })
})
