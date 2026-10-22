import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { parseUserId } from '@nessie/schemas'
import { cachePersonRecord } from '../src/facades/users/directory-realtime'
import { teamKeys } from '../src/facades/team/keys'
import { taskKeys } from '../src/facades/tasks/keys'
import { agentKeys } from '../src/facades/agents/keys'
import { userKeys } from '../src/facades/users/keys'
import type { UserRecord } from '../src/lib/api-client'

const person: UserRecord = { id: parseUserId('00000000-0000-4000-8000-000000000001'),
  uoaSub: 'opaque-user', displayName: 'Jana', email: null, role: 'member', channelIds: [],
  createdAt: '2026-10-22T10:00:00.000Z', updatedAt: '2026-10-22T10:00:00.000Z' }

test('exact person replacement reaches existing author pages, additions and removal without changing message content', () => {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  cache.setQueryData(userKeys.all, [person])
  const key = ['threads', 'room', 'messages']
  cache.setQueryData(key, { pageParams: [undefined], pages: [{ data: [{
    id: 'message', userId: person.id, author: { id: person.id, displayName: 'Jana' }, content: 'Ahoj',
  }], meta: { hasMore: false } }] })
  cache.setQueryData(taskKeys.assignees, [{ id: person.id, displayName: 'Jana' }])
  cache.setQueryData(teamKeys.fullRoster('selected-team', 'ACTIVE'), [{ uoaSub: person.uoaSub, displayName: 'Jana' }])
  cache.setQueryData(teamKeys.fullRoster('another-team', 'ACTIVE'), [{ uoaSub: person.uoaSub, displayName: 'Jana' }])
  cache.setQueryData(agentKeys.all, [{ id: 'agent', owner: { userId: person.id, displayName: 'Jana', ownerState: 'active' } }])
  cachePersonRecord(cache, person.uoaSub!, { ...person, displayName: 'Jana Nová' }, 'selected-team')
  assert.equal(cache.getQueryData<UserRecord[]>(userKeys.all)?.[0].displayName, 'Jana Nová')
  assert.equal(cache.getQueryData<{ displayName: string }[]>(taskKeys.assignees)?.[0].displayName, 'Jana Nová')
  assert.equal(cache.getQueryData<{ displayName: string }[]>(teamKeys.fullRoster('selected-team', 'ACTIVE'))?.[0].displayName, 'Jana Nová')
  assert.equal(cache.getQueryData<{ displayName: string }[]>(teamKeys.fullRoster('another-team', 'ACTIVE'))?.[0].displayName, 'Jana')
  const data = cache.getQueryData<{ pages: { data: { author: { displayName: string }; content: string }[] }[] }>(key)!
  assert.equal(data.pages[0].data[0].author.displayName, 'Jana Nová')
  assert.equal(data.pages[0].data[0].content, 'Ahoj')
  assert.equal(cache.getQueryData(userKeys.avatarRevision(person.id)), 1)
  cachePersonRecord(cache, 'another-user', { ...person, id: parseUserId('00000000-0000-4000-8000-000000000002'),
    uoaSub: 'another-user', displayName: null })
  assert.equal(cache.getQueryData<UserRecord[]>(userKeys.all)?.length, 2)
  cachePersonRecord(cache, person.uoaSub!, null)
  assert.deepEqual(cache.getQueryData<UserRecord[]>(userKeys.all)?.map((row) => row.uoaSub), ['another-user'])
  cache.clear()
})
