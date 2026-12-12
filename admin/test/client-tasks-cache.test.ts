import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { clientTaskKeys, customerCommsKeys } from '../src/facades/comms/keys'
import { taskKeys } from '../src/facades/tasks/keys'

test('canonical Task invalidation refreshes every Clients Task projection without refreshing the Inbox', async () => {
  const client = new QueryClient()
  const keys = [clientTaskKeys.list('team-crm', ''), clientTaskKeys.detail('team-crm', 'task'),
    clientTaskKeys.people('team-crm')]
  for (const key of keys) client.setQueryData(key, {})
  const inbox = customerCommsKeys.conversations({ assignee: 'me' })
  client.setQueryData(inbox, {})
  await client.invalidateQueries({ queryKey: taskKeys.all, refetchType: 'none' })
  for (const key of keys) assert.equal(client.getQueryState(key)?.isInvalidated, true)
  assert.equal(client.getQueryState(inbox)?.isInvalidated, false)
  client.clear()
})
