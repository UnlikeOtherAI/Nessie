import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError } from '@nessie/client-core'

import { formErrorMessage, toFormErrors } from '../src/facades/forms/form-errors.js'

test('a validation failure lands on the fields it is about', () => {
  const error = new ApiClientError('Invalid request payload', 'VALIDATION_ERROR', 400, {
    fieldErrors: { name: ['Name is required'], slug: ['Slug is already taken'] },
    formErrors: [],
  })

  const result = toFormErrors(error)

  assert.deepEqual(result.fieldErrors, {
    name: 'Check this field.',
    slug: 'Check this field.',
  })
  // The generic envelope message is suppressed once every complaint has a
  // home: repeating it above the form reads as a second, separate failure.
  assert.equal(result.formError, undefined)
})

test('a refusal with no field detail uses its stable status, not server prose', () => {
  const error = new ApiClientError('Only owners can do that.', 'FORBIDDEN', 403)

  assert.deepEqual(toFormErrors(error), {
    fieldErrors: {},
    formError: 'You do not have permission to do that.',
  })
})

test('multiple server messages on one field produce one localized field error', () => {
  const error = new ApiClientError('Invalid request payload', 'VALIDATION_ERROR', 400, {
    fieldErrors: { name: ['Too short', 'Must be lowercase'] },
  })

  assert.equal(toFormErrors(error).fieldErrors['name'], 'Check this field.')
})

test('an empty message array does not create a blank field error', () => {
  const error = new ApiClientError('Invalid request payload', 'VALIDATION_ERROR', 400, {
    fieldErrors: { name: [] },
  })

  const result = toFormErrors(error)

  assert.deepEqual(result.fieldErrors, {})
  assert.equal(result.formError, 'Something went wrong. Try again.', 'the failure must still be visible')
})

test('a network failure is reported without pretending it came from the server', () => {
  assert.equal(toFormErrors(new TypeError('Failed to fetch')).formError, 'Something went wrong. Try again.')
  assert.equal(toFormErrors('nonsense').formError, 'Something went wrong. Try again.')
})

test('single-message forms keep the translated action fallback for unknown failures', () => {
  const server = new ApiClientError('Untranslated server text', 'UNKNOWN', 500)
  assert.equal(formErrorMessage(server, 'Could not save.'), 'Could not save.')
  assert.equal(formErrorMessage(new TypeError('Failed to fetch'), 'Could not save.'), 'Could not save.')
})
