import assert from 'node:assert/strict'
import test from 'node:test'

import { ApiClientError, AuthSessionApiError } from '@nessie/client-core'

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

test('an unavailable agent mention explains the channel refusal without exposing server prose', () => {
  const error = new ApiClientError(
    'That agent is not available in this channel', 'INVALID_AGENT_MENTION', 400,
  )

  const expected = 'Message not sent. This agent isn’t available in this channel. Remove the mention or choose another agent.'
  assert.equal(formErrorMessage(error, 'Could not send this message.'), expected)
  assert.equal(toFormErrors(error).formError, expected)
})

test('known agent invitation refusals explain their remedy without exposing server prose', () => {
  const refusals = [
    ['AGENT_VISIBILITY_PRIVATE', 'This agent is private and can’t be added to a channel.'],
    ['AGENT_BINDING_CROSS_TEAM', 'This agent can only be added to channels in its own team.'],
    ['AGENT_BINDING_READ_ONLY_CHANNEL', 'This channel only accepts admin messages and can’t include agents.'],
  ] as const
  for (const [code, expected] of refusals) {
    const error = new ApiClientError('private server detail', code, 403)
    assert.equal(formErrorMessage(error, 'Could not invite this agent.'), expected, code)
    assert.equal(toFormErrors(error).formError, expected, code)
  }
})

test('a taken agent name says so, on a create and on a rename', () => {
  const error = new ApiClientError('private server detail', 'AGENT_NAME_CONFLICT', 409)
  const expected = 'That name is already taken in this team. Choose another name.'
  assert.equal(formErrorMessage(error, 'The agent could not be created.'), expected)
  assert.equal(formErrorMessage(error, 'The changes could not be saved.'), expected)
  // Any other conflict keeps the action's own words.
  assert.equal(formErrorMessage(new ApiClientError('x', 'CONFLICT', 409), 'The changes could not be saved.'),
    'The changes could not be saved.')
})

test('a read-only channel send refusal says who can post', () => {
  const error = new ApiClientError('private server detail', 'CHANNEL_READ_ONLY', 403)
  assert.equal(formErrorMessage(error, 'Could not send this message.'),
    'Only administrators can post in this channel.')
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

test('a temporary access-check outage never tells the person their key is invalid', () => {
  for (const ErrorClass of [ApiClientError, AuthSessionApiError]) {
    const error = new ErrorClass('private upstream details', 'UOA_AUTHORIZATION_UNAVAILABLE', 503)
    const expected = 'Your access could not be checked right now. Try again in a moment.'
    assert.equal(formErrorMessage(error, 'Could not use that key.'), expected)
    assert.equal(toFormErrors(error).formError, expected)
  }
})

test('upstream outages have actionable localized copy without exposing server data', () => {
  for (const status of [502, 503, 504]) {
    const error = new ApiClientError('private provider error', 'UPSTREAM_ERROR', status)
    assert.equal(formErrorMessage(error, 'Could not use that key.'),
      'The service is temporarily unavailable. Try again in a moment.')
  }
})
