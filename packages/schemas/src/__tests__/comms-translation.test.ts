import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ClientLanguageTagSchema,
  CommsContactLanguagePolicySchema,
  UpdateCommsTranslationSettingsSchema,
} from '../comms-translation.js'

test('client language tags normalise without turning regions into a language guess', () => {
  assert.equal(ClientLanguageTagSchema.parse('VI'), 'vi')
  assert.equal(ClientLanguageTagSchema.parse('en-gb'), 'en-GB')
  assert.equal(ClientLanguageTagSchema.safeParse('United Kingdom').success, false)
})

test('a preferred client language must be among the declared languages', () => {
  assert.equal(CommsContactLanguagePolicySchema.safeParse({
    languages: ['vi'], preferredLanguage: 'en', handling: 'translation_allowed', revision: 1,
  }).success, false)
  assert.equal(CommsContactLanguagePolicySchema.safeParse({
    languages: ['vi', 'en'], preferredLanguage: 'vi', handling: 'shared_language_required', revision: 1,
  }).success, true)
})

test('an enabled team policy requires a level, and names no model', () => {
  assert.equal(UpdateCommsTranslationSettingsSchema.safeParse({
    enabled: true, modelTier: null, expectedRevision: 1,
  }).success, false)
  assert.equal(UpdateCommsTranslationSettingsSchema.safeParse({
    enabled: true, modelTier: 'high', expectedRevision: 1,
  }).success, true)
  assert.equal(UpdateCommsTranslationSettingsSchema.safeParse({
    enabled: true, modelTier: 'high', provider: 'openai', model: 'gpt-6-luna', expectedRevision: 1,
  }).success, false)
  assert.equal(UpdateCommsTranslationSettingsSchema.safeParse({
    enabled: false, modelTier: null, expectedRevision: 1,
  }).success, true)
})
