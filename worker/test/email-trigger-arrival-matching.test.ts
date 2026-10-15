import assert from 'node:assert/strict'
import test from 'node:test'
import { emailReceiptPayloads } from '../src/control/email-trigger-arrival-matching.js'

test('one approved correspondent consumes only its UIDs while unrelated notifications retain their arrivals', () => {
  const payload = { connectionId: 'account', source: 'mailbox', uidFrom: 10, uidUntil: 14, uidValidity: 7 }
  const facts = [{ uid: 10, from: 'allowed@example.test', normal: true },
    { uid: 11, from: 'other@example.test', normal: true },
    { uid: 12, from: 'allowed@example.test', normal: true },
    { uid: 13, from: 'allowed@example.test', normal: false }]
  const owned = emailReceiptPayloads(payload, facts, fact => fact.normal && fact.from === 'allowed@example.test')
  const remaining = emailReceiptPayloads(payload, facts, fact => !fact.normal || fact.from !== 'allowed@example.test')
  assert.deepEqual(owned.map(item => [item.uidFrom, item.uidUntil]), [[10, 11], [12, 13]])
  assert.deepEqual(remaining.map(item => [item.uidFrom, item.uidUntil]), [[11, 12], [13, 14]])
  assert.equal(payload.uidUntil, 14, 'the durable original receipt is never edited')
})
