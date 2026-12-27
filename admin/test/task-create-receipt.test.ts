import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientError, AuthSessionApiError, type ApiClient } from '@nessie/client-core'
import { createTask, taskCreationUnconfirmed } from '../src/facades/tasks/create'

test('creating a ticket requires a receipt with its id, even when the server replied with a success status', async () => {
  const input = { title: 'Prepare receipts' }
  const id = 'c3000000-0000-4000-8000-000000000009'
  for (const response of [undefined, {}, { id: '' }, { id: 'invalid' }, { id, ...input }]) {
    const requests: unknown[] = []
    const api = { post: async (path: string, body: unknown) => {
      requests.push({ path, body })
      return response
    } } as unknown as ApiClient
    const pending = createTask(api, input)
    if (response?.id === id) assert.equal(await pending, response)
    else await assert.rejects(pending, taskCreationUnconfirmed)
    assert.deepEqual(requests, [{ path: '/api/v1/tasks', body: input }])
  }
})

test('lost replies prompt a board check while known refusals keep their own recovery', () => {
  for (const status of [0, 200, 408, 429, 500, 503, 504]) {
    assert.equal(taskCreationUnconfirmed(new ApiClientError('Unconfirmed', undefined, status)), true)
  }
  assert.equal(taskCreationUnconfirmed(new TypeError('Connection closed')), true)
  for (const status of [400, 401, 403, 404, 409, 422]) {
    assert.equal(taskCreationUnconfirmed(new ApiClientError('Refused', undefined, status)), false)
  }
  assert.equal(taskCreationUnconfirmed(new ApiClientError('Access', 'UOA_AUTHORIZATION_UNAVAILABLE', 503)), false)
  assert.equal(taskCreationUnconfirmed(new AuthSessionApiError('Sign in', undefined, 401)), false)
})
