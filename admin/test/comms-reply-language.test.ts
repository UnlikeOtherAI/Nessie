import assert from 'node:assert/strict'
import test from 'node:test'

import { replyLanguageFor } from '../src/components/features/comms/useReplyTranslation.js'

/*
 * The language a translated conversation's reply goes out in
 * (docs/standards/clients-translation.md → Detection, review, and routing).
 */

const policy = (languages: string[], preferredLanguage: string | null = null) => ({
  languages, preferredLanguage, handling: 'translation_allowed' as const, revision: 1,
})

test('the client’s stated language wins over what their message was found to be in', () => {
  assert.equal(replyLanguageFor(policy(['vi', 'fr'], 'fr'), 'de', 'en'), 'fr')
  assert.equal(replyLanguageFor(policy(['vi', 'fr']), 'de', 'en'), 'vi')
})

test('with nothing stated, the latest customer message decides', () => {
  assert.equal(replyLanguageFor(null, 'vi', 'en'), 'vi')
  assert.equal(replyLanguageFor(policy([]), 'pt-BR', 'en-GB'), 'pt-BR')
})

test('nothing is translated into the reader’s own language or an unknown one', () => {
  assert.equal(replyLanguageFor(null, 'en-US', 'en-GB'), null)
  assert.equal(replyLanguageFor(null, 'und', 'en'), null)
  assert.equal(replyLanguageFor(null, null, 'en'), null)
})
