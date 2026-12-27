import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError } from '@nessie/client-core'
import { TABLE_REFUSAL_CODES } from '@nessie/schemas'
import i18n from '../src/i18n/i18n'
import { catalogs } from './support/catalogs'
import {
  isTableNotAvailable, isTablesGettingReady, isTablesUnavailable, rowWriteProblem, tableRefusal, tableRefusalMessage,
} from '../src/components/features/tables/refusals'

const refusal = (code: string, details?: unknown, status = 400) =>
  new ApiClientError('Server words the interface must never show', code, status, details)

test('a successful HTTP response reports refused rows and incomplete writes', async () => {
  await i18n.changeLanguage('en-GB')
  const accepted = { id: 'r1', status: 'accepted' as const, version: 2, error: null }
  const refused = { id: 'r2', status: 'refused' as const, version: null,
    error: { code: 'duplicate_value' as const, message: 'Server words', path: '/ids/1' } }
  const result = { outcomes: [accepted], accepted: 1, refused: 0, rowCount: 10, seq: 3 }
  assert.equal(rowWriteProblem(result, 1), null)
  assert.equal(rowWriteProblem({ ...result, outcomes: [], accepted: 10 }, 10), null, 'a filter write returns a count')
  assert.equal(rowWriteProblem({ ...result, outcomes: [accepted, refused], refused: 1 }, 2),
    'Another row already has this value.')
  assert.equal(rowWriteProblem({ ...result, outcomes: [refused], accepted: 0, refused: 1 }, 1),
    'Another row already has this value.')
  assert.equal(rowWriteProblem(result, 2), "That didn't save. Try again in a moment.")
})

test('every refusal code has its own sentence in every language, and none repeats the server', async () => {
  for (const language of Object.keys(catalogs)) {
    await i18n.changeLanguage(language)
    for (const code of TABLE_REFUSAL_CODES) {
      const sentence = tableRefusalMessage(refusal(code, { count: 3 }))
      assert.ok(sentence && !sentence.startsWith('refusals.'), `${language} ${code}`)
      assert.notEqual(sentence, 'Server words the interface must never show')
      assert.notEqual(sentence, i18n.t('tables:refusals.generic'), `${language} ${code} falls back to generic`)
    }
  }
  await i18n.changeLanguage('en-GB')
})

test('a refusal carries its count and examples from the details, and the count reaches the sentence', async () => {
  await i18n.changeLanguage('en-GB')
  const error = refusal('unconvertible_values', { path: '/kind', count: 38, examples: ['about 40', 12.5] }, 400)
  assert.deepEqual(tableRefusal(error), { code: 'unconvertible_values', status: 400, path: '/kind', count: 38,
    examples: ['about 40', 12.5] })
  assert.equal(tableRefusalMessage(error), '38 values won\'t convert and would be emptied.')
  assert.equal(tableRefusalMessage(refusal('unconvertible_values', { count: 1 })),
    '1 value won\'t convert and would be emptied.')
})

test('a refused value is told in the words of its column\'s type', async () => {
  await i18n.changeLanguage('en-GB')
  const error = refusal('invalid_value')
  assert.equal(tableRefusalMessage(error, { kind: 'decimal' }), 'That isn\'t a number.')
  assert.equal(tableRefusalMessage(error, { kind: 'integer' }), 'That isn\'t a whole number.')
  assert.equal(tableRefusalMessage(error, { kind: 'text', format: 'email' }), 'That isn\'t an email address.')
  assert.equal(tableRefusalMessage(error, { kind: 'text', format: 'plain' }), 'That value doesn\'t fit this column.')
  assert.equal(tableRefusalMessage(error), 'That value doesn\'t fit this column.')
})

test('anything that is not a table refusal says to try again', async () => {
  await i18n.changeLanguage('en-GB')
  assert.equal(tableRefusal(null), null)
  assert.deepEqual(tableRefusal(new TypeError('Failed to fetch')), { code: null, status: null })
  assert.equal(tableRefusalMessage(new TypeError('Failed to fetch')), 'That didn\'t work. Try again in a moment.')
  assert.equal(tableRefusalMessage(refusal('SOMETHING_ELSE')), 'That didn\'t work. Try again in a moment.')
})

test('the database states are told apart by their codes alone', () => {
  assert.equal(isTablesGettingReady(refusal('database_being_created', undefined, 409)), true)
  assert.equal(isTablesGettingReady(refusal('database_unavailable', undefined, 503)), false)
  assert.equal(isTablesUnavailable(refusal('database_unavailable', undefined, 503)), true)
  assert.equal(isTablesUnavailable(refusal('database_moving', undefined, 503)), true)
  assert.equal(isTableNotAvailable(refusal('not_available', undefined, 404)), true)
  assert.equal(isTableNotAvailable(new Error('not_available')), false)
})
