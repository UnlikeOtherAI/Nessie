import { teamKeys } from '../src/facades/team/keys.js'
import assert from 'node:assert/strict'
import test, { mock } from 'node:test'
import { QueryClient } from '@tanstack/react-query'
import { AgentRecordSchema, ChannelRecordSchema, ProjectRecordSchema } from '@nessie/schemas'
import { createApiClient } from '@nessie/client-core'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context.js'
import { agentKeys } from '../src/facades/agents/keys.js'
import { channelKeys } from '../src/facades/channels/keys.js'
import { projectKeys } from '../src/facades/projects/keys.js'
import { cacheAgentRecord } from '../src/facades/agents/record-cache.js'
import { refreshAgentRecord } from '../src/facades/agents/record-realtime.js'
import { cacheDirectoryChannel, cacheDirectoryProject,
  refreshDirectoryRecord } from '../src/facades/navigation-directory/refresh.js'

const id = (n: number) => `83000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const event = {}
const timestamp = '2026-10-22T12:00:00.000Z'
const agent = AgentRecordSchema.parse({ id: id(1), name: 'Sales agent', role: 'Sales', status: 'idle',
  visibility: 'team', todosEnabled: false, channelIds: [], lastActivityAt: timestamp,
  createdAt: timestamp, updatedAt: timestamp })
const channel = ChannelRecordSchema.parse({ id: id(2), label: 'Planning', type: 'standard', visibility: 'public',
  organizationId: id(3), teamId: id(4), projectId: id(5), projectName: 'Delivery', teamName: 'Team',
  defaultThreadId: id(6), viewerIsMember: false, viewerCanManage: true, viewerCanManageAgents: true,
  createdAt: timestamp, updatedAt: timestamp })
const project = ProjectRecordSchema.parse({ id: id(5), name: 'Delivery', organizationId: id(3),
  avatarEmoji: null, avatarAttachmentId: null,
  memberCount: 1, channelCount: 1, teamCount: 1, createdAt: timestamp })
const admitted = (teamId = id(4)) => activateTeamContent({ apiOrigin: 'http://localhost',
  userId: id(7), organizationId: id(3), teamId })
const response = (data: unknown) => new Response(JSON.stringify({ data }), { status: 200 })
const api = createApiClient({ baseUrl: 'http://localhost', token: 'test' })

const withCache = async (run: (cache: QueryClient) => void | Promise<void>) => {
  const cache = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  admitted()
  try { await run(cache) } finally { mock.restoreAll(); cache.clear(); retireTeamContent() }
}

test('an entitled rename replaces one agent in both catalogues and the open detail, without a list read', () =>
  withCache(async (cache) => {
    const other = { ...agent, id: id(8), name: 'Other' }
    cache.setQueryData(agentKeys.all, [agent, other])
    cache.setQueryData(agentKeys.allScopes, [agent, other])
    const detail = agentKeys.detail(agent.id, 'current')
    cache.setQueryData(detail, agent)
    const paths: string[] = []
    mock.method(globalThis, 'fetch', async (url: string) => {
      paths.push(url)
      return response({ ...agent, name: 'The Sales Guy' })
    })
    await refreshAgentRecord(cache, api, agent.id, event)
    assert.deepEqual(paths, [`http://localhost/api/v1/agents/${agent.id}`])
    for (const key of [agentKeys.all, agentKeys.allScopes]) {
      const rows = cache.getQueryData<typeof agent[]>(key)!
      assert.equal(rows[0].name, 'The Sales Guy')
      assert.equal(rows[1], other)
      assert.equal(cache.getQueryState(key)?.isInvalidated, false)
    }
    assert.equal(cache.getQueryData<typeof agent>(detail)?.name, 'The Sales Guy')
  }))

test('new entitled agents appear once and system agents stay outside ordinary pickers', () => withCache((cache) => {
  cache.setQueryData(agentKeys.all, [])
  cache.setQueryData(agentKeys.allScopes, [])
  cacheAgentRecord(cache, agent.id, agent)
  cacheAgentRecord(cache, agent.id, agent)
  assert.deepEqual(cache.getQueryData(agentKeys.all), [agent])
  const system = { ...agent, id: id(8), systemManaged: true }
  cacheAgentRecord(cache, system.id, system)
  assert.deepEqual(cache.getQueryData(agentKeys.all), [agent])
  assert.deepEqual(cache.getQueryData(agentKeys.allScopes), [agent, system])
}))

test('an inaccessible or deleted agent is removed without disclosing a name', () => withCache(async (cache) => {
  cache.setQueryData(agentKeys.all, [agent])
  cache.setQueryData(agentKeys.allScopes, [agent])
  mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    error: { code: 'AGENT_NOT_FOUND', message: 'Agent not found' },
  }), { status: 404 }))
  await refreshAgentRecord(cache, api, agent.id, event)
  assert.deepEqual(cache.getQueryData(agentKeys.all), [])
  assert.deepEqual(cache.getQueryData(agentKeys.allScopes), [])
}))

test('a late one-row read cannot enter the cache after switching team', () => withCache(async (cache) => {
  const held = Promise.withResolvers<Response>()
  mock.method(globalThis, 'fetch', () => held.promise)
  cache.setQueryData(agentKeys.all, [agent])
  const refresh = refreshAgentRecord(cache, api, agent.id, event)
  admitted(id(9))
  held.resolve(response({ ...agent, name: 'Wrong team' }))
  await refresh
  assert.deepEqual(cache.getQueryData(agentKeys.all), [agent])
}))

test('subscribers coalesce one event while a subsequent edit during the read is retained', () => withCache(async (cache) => {
  const held = Promise.withResolvers<Response>()
  const started = Promise.withResolvers<void>()
  let reads = 0
  mock.method(globalThis, 'fetch', async () => {
    reads += 1
    started.resolve()
    return reads === 1 ? held.promise : response({ ...agent, name: 'Latest name' })
  })
  cache.setQueryData(agentKeys.all, [agent])
  const first = refreshAgentRecord(cache, api, agent.id, event)
  const duplicate = refreshAgentRecord(cache, api, agent.id, event)
  await started.promise
  assert.equal(reads, 1)
  const next = refreshAgentRecord(cache, api, agent.id, {})
  held.resolve(response({ ...agent, name: 'Earlier name' }))
  await Promise.all([first, duplicate, next])
  assert.equal(reads, 2)
  assert.equal(cache.getQueryData<typeof agent[]>(agentKeys.all)?.[0].name, 'Latest name')
}))

test('channel row changes add, rename and remove without replacing another room or refetching the list', () =>
  withCache(async (cache) => {
    const other = { ...channel, id: id(8) }
    cache.setQueryData(channelKeys.all, [other])
    cacheDirectoryChannel(cache, channel.id, channel)
    const paths: string[] = []
    mock.method(globalThis, 'fetch', async (url: string) => {
      paths.push(url)
      return response({ access: 'full', channel: { ...channel, label: 'New planning' }, viewerIsMember: false })
    })
    await refreshDirectoryRecord(cache, api, { kind: 'channel', id: channel.id })
    assert.deepEqual(paths, [`http://localhost/api/v1/messaging/channels/${channel.id}`])
    assert.equal(cache.getQueryData<typeof channel[]>(channelKeys.all)?.[1].label, 'New planning')
    cacheDirectoryChannel(cache, channel.id, { ...channel, archivedAt: timestamp })
    assert.deepEqual(cache.getQueryData(channelKeys.all), [other])
    cacheDirectoryChannel(cache, channel.id, { ...channel, visibility: 'private' })
    assert.deepEqual(cache.getQueryData(channelKeys.all), [other], 'management access is not room membership')
  }))

test('project renames patch the project row and channel breadcrumbs without a catalogue read', () => withCache((cache) => {
  const other = { ...project, id: id(8) }
  cache.setQueryData(projectKeys.all, [project, other])
  cache.setQueryData(channelKeys.all, [channel])
  cacheDirectoryProject(cache, project.id, { ...project, name: 'Delivery renamed' })
  assert.deepEqual(cache.getQueryData(projectKeys.all), [{ ...project, name: 'Delivery renamed' }, other])
  assert.equal(cache.getQueryData<typeof channel[]>(channelKeys.all)?.[0].projectName, 'Delivery renamed')
  assert.equal(cache.getQueryState(projectKeys.all)?.isInvalidated, false)
  assert.equal(cache.getQueryState(channelKeys.all)?.isInvalidated, false)
}))

test('project additions repair their selected team placement without reloading the team directory', () =>
  withCache((cache) => {
    const key = teamKeys.all
    cache.setQueryData(key, [{ id: id(4), projectId: id(12), projectIds: [id(12)] },
      { id: id(13), projectId: id(14), projectIds: [id(14)] }])
    cacheDirectoryProject(cache, project.id, { ...project, teamId: channel.teamId })
    const teams = cache.getQueryData<{ id: string; projectIds: string[] }[]>(key)!
    assert.deepEqual(teams[0].projectIds, [id(12), project.id])
    assert.deepEqual(teams[1].projectIds, [id(14)])
    assert.equal(cache.getQueryState(key)?.isInvalidated, false)
    cacheDirectoryProject(cache, project.id, null)
    assert.deepEqual(cache.getQueryData<typeof teams>(key)?.[0].projectIds, [id(12)])
  }))

test('a project rename settles initial channel breadcrumbs before applying the precise project row', () =>
  withCache(async (cache) => {
    const held = Promise.withResolvers<typeof channel[]>()
    const bootstrap = cache.fetchQuery({ queryKey: channelKeys.all, queryFn: () => held.promise })
    const paths: string[] = []
    mock.method(globalThis, 'fetch', async (url: string) => {
      paths.push(url)
      return response({ access: 'full', id: project.id, name: 'Current delivery', description: null,
        visibility: 'public', members: [], project: { ...project, name: 'Current delivery' }, viewerIsMember: true })
    })
    const renamed = refreshDirectoryRecord(cache, api, { kind: 'project', id: project.id })
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(paths.length, 0)
    held.resolve([channel])
    await Promise.all([bootstrap, renamed])
    assert.deepEqual(paths, [`http://localhost/api/v1/tasks/projects/${project.id}`])
    assert.equal(cache.getQueryData<typeof channel[]>(channelKeys.all)?.[0].projectName, 'Current delivery')
  }))

test('an initial agent bootstrap settles before the exact changed-row read, so its old snapshot cannot win', () =>
  withCache(async (cache) => {
    let finishBootstrap!: (rows: typeof agent[]) => void
    const bootstrap = cache.fetchQuery({ queryKey: agentKeys.all,
      queryFn: () => new Promise<typeof agent[]>((resolve) => { finishBootstrap = resolve }) })
    let exactReads = 0
    mock.method(globalThis, 'fetch', async () => {
      exactReads += 1
      return response({ ...agent, name: 'The Sales Guy' })
    })
    const updated = refreshAgentRecord(cache, api, agent.id, {})
    await Promise.resolve()
    assert.equal(exactReads, 0)
    finishBootstrap([agent])
    await bootstrap
    await updated
    assert.equal(exactReads, 1)
    assert.equal(cache.getQueryData<typeof agent[]>(agentKeys.all)?.[0].name, 'The Sales Guy')
  }))
