import assert from 'node:assert/strict'
import { test } from 'node:test'

import { LEARNED_PREFERENCES_HEADING, mergeLearnedPreference } from './agent-preference-document.js'

test('a first learned preference opens its own section and leaves the document as it was', () => {
  const merged = mergeLearnedPreference('Plain and direct.', { about: 'answer format', text: 'Answer in bullet points.' })
  assert.equal(merged, `Plain and direct.\n\n${LEARNED_PREFERENCES_HEADING}\n\n- **answer format:** Answer in bullet points.\n`)
})

test('a preference about the same thing replaces its line instead of piling up', () => {
  const first = mergeLearnedPreference('Plain.', { about: 'answer format', text: 'Answer in bullet points.' })
  const second = mergeLearnedPreference(first, { about: 'Answer format', text: 'Answer in short paragraphs.' })
  assert.equal(second.match(/answer format/giu)?.length, 1)
  assert.match(second, /short paragraphs/u)
  assert.doesNotMatch(second, /bullet points/u)

  const other = mergeLearnedPreference(second, { about: 'tone', text: 'Stay formal.' })
  assert.match(other, /short paragraphs/u)
  assert.match(other, /\*\*tone:\*\* Stay formal\./u)
  // Saying the same thing again changes nothing.
  assert.equal(mergeLearnedPreference(other, { about: 'tone', text: 'Stay formal.' }), other)
})

test('a later section after the learned preferences is kept in place', () => {
  const document = `Plain.\n\n${LEARNED_PREFERENCES_HEADING}\n\n- **tone:** Stay formal.\n\n## Escalation\n\nAsk the owner.\n`
  const merged = mergeLearnedPreference(document, { about: 'answer format', text: 'Use bullets.' })
  assert.ok(merged.indexOf('Use bullets.') < merged.indexOf('## Escalation'))
  assert.match(merged, /## Escalation\n\nAsk the owner\.\n$/u)
})
