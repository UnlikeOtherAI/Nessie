import assert from 'node:assert/strict'
import test from 'node:test'
import { smsOutboundSegments } from '../src/sms-prepaid.js'

test('prepaid reservation counts long GSM and Unicode concatenated segments', () => {
  for (const [body, expected] of [['A'.repeat(160), 1], ['A'.repeat(161), 2],
    ['A'.repeat(306), 2], ['A'.repeat(307), 3], ['漢'.repeat(70), 1], ['漢'.repeat(71), 2],
    ['漢'.repeat(134), 2], ['漢'.repeat(135), 3]] as const) {
    assert.equal(smsOutboundSegments(body, false), expected)
  }
})
test('prepaid counts extension escapes, emoji surrogate pairs and verified Smart Encoding', () => {
  assert.equal(smsOutboundSegments('^'.repeat(80), false), 1)
  assert.equal(smsOutboundSegments('^'.repeat(81), false), 2)
  assert.equal(smsOutboundSegments('😀'.repeat(35), false), 1)
  assert.equal(smsOutboundSegments('😀'.repeat(36), false), 2)
  assert.equal(smsOutboundSegments('“'.repeat(160), true), 1)
  assert.equal(smsOutboundSegments('“'.repeat(160), false), 3)
  assert.equal(smsOutboundSegments('😀'.repeat(1600), false), 49)
})
