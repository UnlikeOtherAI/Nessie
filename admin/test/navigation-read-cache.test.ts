import assert from 'node:assert/strict'
import test from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { agentKeys } from '../src/facades/agents/keys'
import { channelKeys } from '../src/facades/channels/keys'
import { userKeys } from '../src/facades/users/keys'
import {
  AgentNavigationSchema, ChannelNavigationSchema, channelNavigationDisplay, UserNavigationSchema,
} from '../src/lib/navigation-read-projections'
import { createReadQueryCache, READ_CACHE_KEY } from '../src/lib/read-query-cache'
import { deniedReadFamilies, projectCachedRead } from '../src/providers/read-cache-policy'
import { resolveVisibleStarredEntries } from '../src/layouts/admin-shell/useVisibleStarredEntries'
import { reconcileAgentMenus } from '../src/facades/agents/menu-read-reconciliation'

const id = (value: number) => `77777777-7777-4777-8777-${String(value).padStart(12, '0')}`
const now = 1_800_000_000_000
const at = '2026-11-06T00:00:00.000Z'
const channel = { id: id(1), label: 'Saved conversation', type: 'dm', visibility: 'private',
  organizationId: id(2), projectId: id(3), projectName: 'Delivery', teamId: id(4), teamName: 'Team',
  defaultThreadId: id(5), createdAt: at, updatedAt: at,
  viewerCanManage: true, viewerCanManageAgents: true, viewerIsMember: true,
  viewerCanPost: true, memberRole: 'owner', members: [{ email: 'private@example.test' }] }
const agent = { id: id(6), name: 'Saved assistant', role: 'Assistant', channelIds: [channel.id],
  homeChannelId: channel.id, toolPolicy: { secret: true } }
const person = { id: id(7), displayName: 'Saved colleague', avatarUrl: null, avatarAttachmentId: null,
  email: 'private@example.test', role: 'owner', channelIds: [channel.id], permissions: ['manage'] }

const store = () => {
  const values = new Map<string, string>()
  return { getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value) },
    removeItem: (key: string) => { values.delete(key) } }
}
const open = (storage: ReturnType<typeof store>) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const cache = createReadQueryCache({ queryClient: client, storage: () => storage,
    project: projectCachedRead, deniedFamilies: deniedReadFamilies, now: () => now })
  cache.activate('same-person-and-team'); cache.start()
  return { client, cache }
}
const prime = (storage: ReturnType<typeof store>) => {
  const { client, cache } = open(storage)
  client.setQueryData(channelKeys.navigation, [channel], { updatedAt: now })
  client.setQueryData(agentKeys.menu('visible'), [agent], { updatedAt: now })
  client.setQueryData(userKeys.navigation, [person], { updatedAt: now })
  cache.stop(); client.clear()
}

test('a new client resolves saved starred agents, channels and people before canonical reads', () => {
  const storage = store(); prime(storage)
  const raw = storage.getItem(READ_CACHE_KEY)!
  for (const field of ['viewerCanManage', 'viewerIsMember', 'viewerCanPost', 'memberRole',
    'permissions', 'toolPolicy', 'private@example.test']) assert(!raw.includes(field), field)
  const { client, cache } = open(storage)
  try {
    const [savedChannel] = ChannelNavigationSchema.array().parse(client.getQueryData(channelKeys.navigation))
    const [savedAgent] = AgentNavigationSchema.array().parse(client.getQueryData(agentKeys.menu('visible')))
    const [savedPerson] = UserNavigationSchema.array().parse(client.getQueryData(userKeys.navigation))
    assert(savedChannel && savedAgent && savedPerson)
    const display = channelNavigationDisplay(savedChannel)
    assert.equal(display.viewerCanManage, false)
    assert.equal(display.viewerCanManageAgents, false)
    assert.equal(display.viewerIsMember, false)
    assert.equal(display.viewerCanPost, false)
    assert.equal(savedAgent.homeChannelId, channel.id)
    const entries = resolveVisibleStarredEntries({
      agentById: new Map([[savedAgent.id, savedAgent]]), channelById: new Map([[display.id, display]]),
      projectById: new Map(), sidebarPeople: [{ id: savedPerson.id, label: savedPerson.displayName! }],
      starred: [{ id: savedAgent.id, type: 'agent' }, { id: display.id, type: 'channel' },
        { id: savedPerson.id, type: 'user' }], starredProjectIds: new Set(),
    })
    assert.deepEqual(entries.map((entry) => entry.type), ['agent', 'channel', 'user'])
    assert.equal(client.getQueryData(channelKeys.all), undefined, 'a display cannot admit a canonical channel')
    assert.equal(client.getQueryData(agentKeys.all), undefined, 'agent management still needs its live read')
    assert.equal(client.getQueryData(userKeys.all), undefined, 'a local label cannot revive a directory authority')
  } finally { cache.stop(); client.clear() }
})

for (const family of [channelKeys, userKeys]) test(`a canonical ${family.all[0]} refusal retires saved navigation`, async () => {
  const storage = store(); prime(storage)
  const { client, cache } = open(storage)
  try {
    assert(client.getQueryData(family.navigation))
    await assert.rejects(client.fetchQuery({ queryKey: family.all, retry: false,
      queryFn: async () => { throw Object.assign(new Error('Refused'), { status: 403 }) } }))
    assert.equal(client.getQueryData(family.navigation), undefined)
    cache.flush()
    const next = open(storage)
    try { assert.equal(next.client.getQueryData(family.navigation), undefined) }
    finally { next.cache.stop(); next.client.clear() }
  } finally { cache.stop(); client.clear() }
})

test('changing the admitted scope cannot retain another team’s restored navigation', () => {
  const storage = store(); prime(storage)
  const { client, cache } = open(storage)
  try {
    cache.activate('different-person-or-team')
    for (const key of [channelKeys.navigation, userKeys.navigation, agentKeys.menu('visible')]) {
      assert.equal(client.getQueryData(key), undefined)
    }
  } finally { cache.stop(); client.clear() }
})

const savedAgent = AgentNavigationSchema.parse(agent)
const renamedAgent = AgentNavigationSchema.parse({ ...agent, name: 'Renamed', homeChannelId: id(20) })
const managed = AgentNavigationSchema.parse({ ...agent, id: id(21), systemManaged: true })
const assistant = AgentNavigationSchema.parse({ ...agent, id: id(22), agentKind: 'personal_assistant' })

test('a live all-scope read outranks a newer snapshot and replaces its name and destination', () => {
  const result = reconcileAgentMenus(
    { data: [savedAgent], fromLive: false, updatedAt: now },
    { data: [renamedAgent, managed, assistant], fromLive: true, updatedAt: 1 },
  )
  assert.deepEqual(result.visible, [renamedAgent])
  assert.deepEqual(result.all, [renamedAgent, managed, assistant])
})

test('a live default list replaces the cached non-system domain while retaining the separate system tier', () => {
  const result = reconcileAgentMenus(
    { data: [renamedAgent], fromLive: true, updatedAt: 1 },
    { data: [savedAgent, managed, assistant], fromLive: false, updatedAt: now },
  )
  assert.deepEqual(result.visible, [renamedAgent])
  assert.deepEqual(result.all, [managed, assistant, renamedAgent])
})

for (const last of ['visible', 'all'] as const) test(`the later live ${last} list supplies row destinations`, () => {
  const result = reconcileAgentMenus(
    { data: last === 'visible' ? [renamedAgent] : [savedAgent], fromLive: true,
      updatedAt: last === 'visible' ? 20 : 10 },
    { data: [...(last === 'all' ? [renamedAgent] : [savedAgent]), managed, assistant], fromLive: true,
      updatedAt: last === 'all' ? 20 : 10 },
  )
  assert.deepEqual(result.visible, [renamedAgent])
  assert.deepEqual(result.all?.find((row) => row.id === savedAgent.id), renamedAgent)
})

for (const otherLive of [false, true]) {
  test(`a successful empty all-scope list retires the other ${otherLive ? 'live' : 'saved'} inventory`, () => {
    assert.deepEqual(reconcileAgentMenus(
      { data: [savedAgent], fromLive: otherLive, updatedAt: 10 },
      { data: [], fromLive: true, updatedAt: 20 },
    ), { visible: [], all: [] })
  })
  test(`an empty default list retires non-system rows in the other ${otherLive ? 'live' : 'saved'} inventory`, () => {
    assert.deepEqual(reconcileAgentMenus(
      { data: [], fromLive: true, updatedAt: 20 },
      { data: [savedAgent, managed, assistant], fromLive: otherLive, updatedAt: 10 },
    ), { visible: [], all: [managed, assistant] })
  })
}
