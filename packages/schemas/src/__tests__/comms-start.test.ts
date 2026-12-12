import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { CommsEmailStartInputSchema } from '../comms-start.js'

test('first email freezes one normalized recipient and refuses injected headers or sender fields', () => {
  const input = { endpointId: randomUUID(), to: 'Customer@Example.test', subject: 'Nabídka',
    body: 'Ahoj', idempotencyKey: randomUUID() }
  assert.equal(CommsEmailStartInputSchema.parse(input).to, 'customer@example.test')
  assert.equal(CommsEmailStartInputSchema.safeParse({ ...input, subject: 'Hi\r\nBcc: other@example.test' }).success, false)
  assert.equal(CommsEmailStartInputSchema.safeParse({ ...input, from: 'other@example.test' }).success, false)
})
