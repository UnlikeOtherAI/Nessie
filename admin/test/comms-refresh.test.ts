import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError } from '@nessie/client-core'
import { QueryClient } from '@tanstack/react-query'
import { commsReadAccessDenied, retainCommsReadAfterError } from '../src/facades/comms/refresh'
import { fetchCommsStages } from '../src/facades/comms/overview'
import { customerCommsKeys } from '../src/facades/comms/keys'

test('only transient refresh failures preserve the same query rows', () => {
  const rows = { data: [], isError: true }
  for (const status of [429, 500, 503]) {
    assert.equal(retainCommsReadAfterError({ ...rows, error: new ApiClientError('Unavailable', undefined, status) }), true)
  }
  assert.equal(retainCommsReadAfterError({ ...rows, error: new TypeError('Network error') }), true)
  for (const status of [400, 401, 403, 404]) {
    assert.equal(retainCommsReadAfterError({ ...rows, error: new ApiClientError('Refused', undefined, status) }), false)
  }
  assert.equal(retainCommsReadAfterError({ ...rows, data: undefined, error: new TypeError('Network error') }), false)
  assert.equal(retainCommsReadAfterError({ ...rows, isError: false, error: null }), false)
})

test('access refusals are distinct from retryable read failures', () => {
  for (const status of [401, 403, 404]) {
    assert.equal(commsReadAccessDenied({ isError: true, error: new ApiClientError('Refused', undefined, status) }), true)
  }
  for (const status of [400, 429, 503]) {
    assert.equal(commsReadAccessDenied({ isError: true, error: new ApiClientError('Failed', undefined, status) }), false)
  }
  assert.equal(commsReadAccessDenied({ isError: false, error: new ApiClientError('Refused', undefined, 403) }), false)
  assert.equal(commsReadAccessDenied({ isError: true, error: new TypeError('Network error') }), false)
})

test('provider unavailable keeps the last stage result; removed configuration replaces it', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: 0 } } })
  const ready = { state: 'ready', provider: 'hubspot', teamId: '00000000-0000-4000-8000-000000000001',
    stages: [{ key: 'lead', label: 'Lead' }] }
  let payload: unknown = ready
  let failure: Error | null = null
  const api = { get: async () => {
    if (failure) throw failure
    return payload
  } } as Parameters<typeof fetchCommsStages>[0]
  const queryKey = customerCommsKeys.stages('', 'current-person:current-team')
  const read = () => client.fetchQuery({ queryKey, queryFn: () => fetchCommsStages(api, '') })
  try {
    await read()
    payload = { state: 'unavailable', provider: 'hubspot' }
    await assert.rejects(read(), /CRM_STAGE_METADATA_UNAVAILABLE/)
    assert.deepEqual(client.getQueryData(queryKey), ready)
    failure = new ApiClientError('Unavailable', undefined, 503)
    await assert.rejects(read())
    assert.deepEqual(client.getQueryData(queryKey), ready)
    failure = null
    payload = { state: 'not_configured' }
    assert.deepEqual(await read(), payload)
    assert.deepEqual(client.getQueryData(queryKey), payload)
    payload = { state: 'needs_team' }
    assert.deepEqual(await read(), payload)
  } finally { client.clear() }
})
