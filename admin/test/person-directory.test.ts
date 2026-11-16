import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { createApiClient } from '@nessie/client-core'
import { parseUserId } from '@nessie/schemas'
import { cachePersonRecord, refreshPersonDirectory } from '../src/facades/users/directory-realtime'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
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
  cache.setQueryData(agentKeys.allScopes, [{ id: 'agent', owner: { userId: person.id, displayName: 'Jana', ownerState: 'active' } }])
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

test('a second person change during an exact read fetches the current row again', async () => {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const api = createApiClient({ baseUrl: 'http://localhost', token: 'test' })
  activateTeamContent({ apiOrigin: 'http://localhost', userId: person.id,
    organizationId: '00000000-0000-4000-8000-000000000010', teamId: '00000000-0000-4000-8000-000000000011' })
  const held = Promise.withResolvers<Response>()
  const started = Promise.withResolvers<void>()
  const paths: string[] = []
  const response = (displayName: string) => new Response(JSON.stringify({ data: { ...person, displayName } }))
  mock.method(globalThis, 'fetch', async (url: string) => {
    paths.push(url)
    started.resolve()
    return paths.length === 1 ? held.promise : response('Jana Nová')
  })
  try {
    cache.setQueryData(userKeys.all, [person])
    const event = { kind: 'person' as const, id: person.uoaSub! }
    const first = refreshPersonDirectory(cache, api, event)
    await started.promise
    const second = refreshPersonDirectory(cache, api, event)
    held.resolve(response('Jana'))
    await Promise.all([first, second])
    assert.deepEqual(paths, Array(2).fill('http://localhost/api/users/by-subject/opaque-user'))
    assert.equal(cache.getQueryData<UserRecord[]>(userKeys.all)?.[0].displayName, 'Jana Nová')
    assert.equal(cache.getQueryState(userKeys.all)?.isInvalidated, false)
  } finally { mock.restoreAll(); cache.clear(); retireTeamContent() }
})

test('person changes wait for pending member and owner projections before replacing their names', async () => {
  const { projectKeys } = await import('../src/facades/projects/keys')
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const api = createApiClient({ baseUrl: 'http://localhost', token: 'test' })
  const teamId = '00000000-0000-4000-8000-000000000011'
  activateTeamContent({ apiOrigin: 'http://localhost', userId: person.id,
    organizationId: '00000000-0000-4000-8000-000000000010', teamId })
  cache.setQueryData(userKeys.all, [person])
  const held = Promise.withResolvers<void>()
  const memberKey = projectKeys.members('project')
  const rosterKey = teamKeys.fullRoster(teamId, 'ACTIVE')
  const member = { userId: person.id, displayName: person.displayName, email: null, role: 'member' }
  const roster = { uoaSub: person.uoaSub, userId: person.id, displayName: person.displayName, status: 'ACTIVE' }
  const owner = { id: 'agent', owner: { userId: person.id, displayName: person.displayName, ownerState: 'active' } }
  const snapshots = [
    cache.fetchQuery({ queryKey: memberKey, queryFn: async () => { await held.promise; return [member] } }),
    cache.fetchQuery({ queryKey: rosterKey, queryFn: async () => { await held.promise; return [roster] } }),
    cache.fetchQuery({ queryKey: agentKeys.allScopes, queryFn: async () => { await held.promise; return [owner] } }),
  ]
  let reads = 0
  mock.method(globalThis, 'fetch', async () => {
    reads += 1
    return new Response(JSON.stringify({ data: { ...person, displayName: 'Jana Nová' } }))
  })
  const update = refreshPersonDirectory(cache, api, { kind: 'person', id: person.uoaSub! }, teamId)
  try {
    await new Promise<void>(resolve => setImmediate(resolve))
    assert.equal(reads, 0, 'the exact person read must follow the initial projection snapshots')
    held.resolve()
    await Promise.all([...snapshots, update])
    assert.equal(reads, 1)
    assert.equal(cache.getQueryData<typeof member[]>(memberKey)?.[0].displayName, 'Jana Nová')
    assert.equal(cache.getQueryData<typeof roster[]>(rosterKey)?.[0].displayName, 'Jana Nová')
    assert.equal(cache.getQueryData<typeof owner[]>(agentKeys.allScopes)?.[0].owner.displayName, 'Jana Nová')
  } finally {
    held.resolve()
    await Promise.allSettled([...snapshots, update])
    mock.restoreAll(); cache.clear(); retireTeamContent()
  }
})
