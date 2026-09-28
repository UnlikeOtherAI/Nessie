import assert from 'node:assert/strict'
import { test } from 'node:test'

import { answerMetaWebhookChallenge, verifyMetaSignature } from '../src/signature.js'

const SECRET = 'nessie-meta-test-app-secret'
// Czech text, a misspelling ("příjde") and an emoji: the signature covers the
// raw UTF-8 bytes, never a re-serialized body.
const RAW = '{"object":"page","entry":[{"id":"101","time":1790000000000,"messaging":[{"sender":'
  + '{"id":"6152483720011"},"recipient":{"id":"101"},"timestamp":1790000000000,"message":'
  + '{"mid":"m_1","text":"Dobrý den, kdy mi příjde balík? 📦"}}]}]}'
// Computed independently (Python hmac, SHA-256) over the 234 UTF-8 bytes above.
const KNOWN = 'dc5688695fd594d200f59103d04588af784cbc0121353fbbc66f602b688ec1ca'

const verify = (signatureHeader: string | undefined, rawBody = Buffer.from(RAW, 'utf8'), appSecret = SECRET) =>
  verifyMetaSignature({ appSecret, signatureHeader, rawBody })

test('accepts the known vector over raw bytes with non-ASCII text', () => {
  assert.equal(Buffer.byteLength(RAW, 'utf8'), 234)
  assert.equal(verify(`sha256=${KNOWN}`), true)
  assert.equal(verify(`sha256=${KNOWN.toUpperCase()}`), true)
})

test('refuses a body that was re-serialized, tampered with, or signed with another secret', () => {
  const reserialized = Buffer.from(JSON.stringify(JSON.parse(RAW)).replace('ý', '\\u00fd'), 'utf8')
  assert.equal(verify(`sha256=${KNOWN}`, reserialized), false)
  assert.equal(verify(`sha256=${KNOWN}`, Buffer.from(RAW.replace('balík', 'balik'), 'utf8')), false)
  assert.equal(verify(`sha256=${KNOWN}`, undefined, 'another-secret'), false)
})

test('a missing or malformed header is not a signature', () => {
  assert.equal(verify(undefined), false)
  assert.equal(verify(''), false)
  assert.equal(verify(KNOWN), false)
  assert.equal(verify(`sha1=${KNOWN}`), false)
  assert.equal(verify(`sha256=${KNOWN.slice(2)}`), false)
  assert.equal(verify(`sha256=${'z'.repeat(64)}`), false)
  assert.equal(verify(`sha256=${KNOWN}`, undefined, ''), false, 'an empty secret never verifies')
})

test('the challenge is answered only for a subscribe with the right token', () => {
  const base = { verifyToken: 'verify-token', mode: 'subscribe', token: 'verify-token', challenge: '1158201444' }
  assert.equal(answerMetaWebhookChallenge(base), '1158201444')
  assert.equal(answerMetaWebhookChallenge({ ...base, token: 'verify-tokem' }), null)
  assert.equal(answerMetaWebhookChallenge({ ...base, token: 'verify' }), null)
  assert.equal(answerMetaWebhookChallenge({ ...base, token: undefined }), null)
  assert.equal(answerMetaWebhookChallenge({ ...base, mode: 'unsubscribe' }), null)
  assert.equal(answerMetaWebhookChallenge({ ...base, challenge: undefined }), null)
  assert.equal(answerMetaWebhookChallenge({ ...base, challenge: '<script> x' }), null)
  assert.equal(answerMetaWebhookChallenge({ ...base, verifyToken: '', token: '' }), null)
})
