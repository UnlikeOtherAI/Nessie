import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { agentKeys } from '../src/facades/agents/keys'
import { cacheAgentRecord } from '../src/facades/agents/record-cache'

test('an authoritative record change invalidates the slim list without patching its SQL order or total', () => {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
  try {
    const key = [...agentKeys.list('generation'), '{"q":"former name"}', null, 'forward', 25]
    const page = { data: [{ id: 'agent', name: 'Former name' }], meta: { total: 1 } }
    client.setQueryData(key, page)
    client.setQueryData(['unrelated'], 'still current')
    cacheAgentRecord(client, 'agent', null)
    assert.equal(client.getQueryState(key)?.isInvalidated, true)
    assert.deepEqual(client.getQueryData(key), page, 'the entitled SQL page owns its rows and footer')
    assert.equal(client.getQueryState(['unrelated'])?.isInvalidated, false)
  } finally { client.clear() }
})
