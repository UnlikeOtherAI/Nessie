import assert from 'node:assert/strict'
import test from 'node:test'

import {
  issueNewsletterAssetToken,
  issueNewsletterRecipientToken,
  verifyNewsletterAssetToken,
  verifyNewsletterRecipientToken,
} from '../src/newsletter-tokens.js'

const SECRET = 'test-secret-for-newsletter-tokens'
const ID = '3f2c1a70-9b4e-4d1a-8c55-0e6f7a8b9c0d'

test('a recipient token names its recipient and nothing else verifies', () => {
  const token = issueNewsletterRecipientToken(ID, SECRET)
  assert.match(token, /^[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{22}$/)
  assert.equal(verifyNewsletterRecipientToken(token, SECRET), ID)
  assert.equal(verifyNewsletterRecipientToken(issueNewsletterRecipientToken(ID.toUpperCase(), SECRET), SECRET), ID)

  assert.equal(verifyNewsletterRecipientToken(token, 'another-secret'), null)
  assert.equal(verifyNewsletterRecipientToken(`${token}x`, SECRET), null)
  assert.equal(verifyNewsletterRecipientToken(`${token}.extra`, SECRET), null)
  assert.equal(verifyNewsletterRecipientToken(token.split('.')[0] ?? '', SECRET), null)
  assert.equal(verifyNewsletterRecipientToken('', SECRET), null)
  assert.equal(verifyNewsletterRecipientToken('not-a-token.at-all', SECRET), null)

  // Another row's signature does not carry over.
  const other = issueNewsletterRecipientToken('00000000-0000-4000-8000-000000000001', SECRET)
  assert.equal(verifyNewsletterRecipientToken(`${token.split('.')[0]}.${other.split('.')[1]}`, SECRET), null)
})

test('a recipient token is not an asset token, and the other way round', () => {
  const recipient = issueNewsletterRecipientToken(ID, SECRET)
  const asset = issueNewsletterAssetToken(ID, SECRET)
  assert.notEqual(recipient, asset)
  assert.equal(verifyNewsletterAssetToken(asset, SECRET), ID)
  assert.equal(verifyNewsletterAssetToken(recipient, SECRET), null)
  assert.equal(verifyNewsletterRecipientToken(asset, SECRET), null)
})

test('only a uuid is signed', () => {
  assert.throws(() => issueNewsletterRecipientToken('recipient-1', SECRET))
})
