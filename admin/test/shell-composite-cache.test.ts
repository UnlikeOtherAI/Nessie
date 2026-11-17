import { ShellDirectorySchema } from '@nessie/schemas'
import { seedShellDirectory } from '../src/facades/realtime/shell-directory-cache.js'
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
    seedCompositeMember(client, userKeys.display, response, 'people')
    assert.deepEqual(client.getQueryData(channelKeys.all), [{ id: 'one' }])
    assert.equal(client.getQueryState(userKeys.display)?.status, 'error')
    assert.ok(client.getQueryState(userKeys.display)?.error instanceof CompositeRefusalError)
    assert.equal(client.getQueryState(userKeys.display)?.fetchStatus, 'idle')
  } finally { client.clear() }
})

test('shell directory seeds display people without seeding or overwriting the addressing roster', () => {
  const client = new QueryClient()
  const response = ShellDirectorySchema.parse({ people: [], products: [], retiredAgentIds: [], channels: [],
    projects: [], teams: [], favorites: [], personalAssistant: null, agentIdentities: [], refusals: {} })
  try {
    seedShellDirectory(client, response, 'synthetic-team', null)
    assert.deepEqual(client.getQueryData(userKeys.display), [])
    assert.equal(client.getQueryState(userKeys.all), undefined)
    const current = [{ id: 'current-authorized-person' }]
    client.setQueryData(userKeys.all, current)
    seedShellDirectory(client, response, 'synthetic-team', null)
    assert.equal(client.getQueryData(userKeys.all), current)
  } finally { client.clear() }
})
