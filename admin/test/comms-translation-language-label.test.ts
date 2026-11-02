import assert from 'node:assert/strict'
import test from 'node:test'

import {
  languageName,
  translationSourceLanguageName,
} from '../src/components/features/comms/LanguagePicker.js'

test('an und translation uses the product label instead of ICU root', () => {
  assert.equal(
    translationSourceLanguageName('und', 'en-GB', 'Unknown language'),
    'Unknown language',
  )
  assert.equal(
    translationSourceLanguageName('cs', 'en-GB', 'Unknown language'),
    languageName('cs', 'en-GB'),
  )
})
