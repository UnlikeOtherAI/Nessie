import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { CompositeRefusalError, seedCompositeMember } from '../src/facades/composite-cache.js'
import { channelKeys } from '../src/facades/channels/keys.js'
import { userKeys } from '../src/facades/users/keys.js'

test('composite refusals seed the existing facade error without losing independent directory data', () => {
  const client = new QueryClient()
  try {
    const response = { channels: [{ id: 'one' }], refusals: { people: { status: 403,
      code: 'UOA_SESSION_REQUIRED', message: 'Sign in again' } } }
    seedCompositeMember(client, channelKeys.all, response, 'channels')
    seedCompositeMember(client, userKeys.all, response, 'people')
    assert.deepEqual(client.getQueryData(channelKeys.all), [{ id: 'one' }])
    assert.equal(client.getQueryState(userKeys.all)?.status, 'error')
    assert.ok(client.getQueryState(userKeys.all)?.error instanceof CompositeRefusalError)
    assert.equal(client.getQueryState(userKeys.all)?.fetchStatus, 'idle')
  } finally { client.clear() }
})
