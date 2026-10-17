import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { QueryClient } from '@tanstack/react-query'
import { createApiClient } from '@nessie/client-core'
import { AgentRecordSchema } from '@nessie/schemas'

import type { ApiClient } from '../src/lib/api-client.js'
import {
  PREWARM_REGISTRY,
  PREWARM_TTL_MS,
  matchPrewarm,
  prewarmRowHandlers,
} from '../src/navigation/prewarm.js'
import { agentKeys } from '../src/facades/agents/keys.js'
import { appKeys } from '../src/facades/apps/keys.js'
import { channelKeys } from '../src/facades/channels/keys.js'
import { dashboardKeys } from '../src/facades/dashboards/keys.js'
import { knowledgeKeys } from '../src/facades/knowledge/keys.js'
import { projectKeys } from '../src/facades/projects/keys.js'
import { threadKeys } from '../src/facades/threads/keys.js'
import { taskKeys } from '../src/facades/tasks/keys.js'

// Step 10 of docs/done/2026-09-01-navigation-motion-system.md (§4.10),
// docs/navigation/overview.md §"Arriving with content".

const readSource = (relativePath: string): string =>
  readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8')

const runFor = async (
  to: string,
  queryClient: QueryClient,
  apiClient: ApiClient,
): Promise<void> => {
  const matched = matchPrewarm(to)
  assert.ok(matched, `${to} resolves to a prewarm entry`)
  matched.entry.run(matched.id, { apiClient, queryClient }, to)
  // `prefetchQuery` resolves on a microtask chain; one turn of the loop is
  // enough for the fetcher to have been called and the cache written.
  await new Promise((resolve) => setTimeout(resolve, 0))
}

const fakeApiClient = (calls: string[]): ApiClient => ({
  delete: async (path: string) => {
    calls.push(`DELETE ${path}`)
    return null as never
  },
  get: async (path: string) => {
    calls.push(`GET ${path}`)
    return [] as never
  },
  getPage: async (path: string) => {
    calls.push(`GET ${path}`)
    return {
      data: [],
      meta: { hasMore: false, nextCursor: null, prevCursor: null },
    } as never
  },
  patch: async (path: string) => {
    calls.push(`PATCH ${path}`)
    return null as never
  },
  post: async (path: string) => {
    calls.push(`POST ${path}`)
    return null as never
  },
  put: async (path: string) => {
    calls.push(`PUT ${path}`)
    return null as never
  },
})

test('project intent warms default-board cards and respects an explicit board without waiting for its directory', async () => {
  const queryClient = new QueryClient()
  const calls: string[] = []
  const apiClient = fakeApiClient(calls)
  apiClient.get = async (path: string) => {
    calls.push(path)
    return (path.endsWith('/boards')
      ? [{ id: 'default-board', isDefault: true }]
      : { tasks: [], truncated: false, epics: [] }) as never
  }
  await runFor('/projects/project-a/board', queryClient, apiClient)
  assert.deepEqual(queryClient.getQueryData(taskKeys.forBoard('project-a', 'default-board')),
    { tasks: [], truncated: false, epics: [] })
  const target = matchPrewarm('/projects/project-a/board?board=other-board')!
  target.entry.run(target.id, { apiClient, queryClient }, '/projects/project-a/board?board=other-board')
  assert.ok(calls.includes('/api/projects/project-a/boards/other-board/tasks'))
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(queryClient.getQueryData(taskKeys.forBoard('project-a', 'other-board')),
    { tasks: [], truncated: false, epics: [] })
  calls.length = 0
  await runFor('/projects/project-b/docs', queryClient, apiClient)
  assert.deepEqual(calls, ['/api/projects/project-b/boards'], 'a Documents entry does not fetch hidden board cards')
  queryClient.clear()
})

test('the registry maps each destination to its screen\'s own keys and fetchers', async () => {
  const calls: string[] = []
  const apiClient = fakeApiClient(calls)
  const queryClient = new QueryClient()
  // The channel entry resolves its thread out of the cached channel list, the
  // way the screen does — a prewarm that had to fetch to know what to fetch
  // would be slower than the screen it is warming.
  queryClient.setQueryData(channelKeys.all, [
    { defaultThreadId: 'thread-9', id: 'chan-1' },
  ])

  await runFor('/channels/chan-1', queryClient, apiClient)
  await runFor('/projects/proj-1/board', queryClient, apiClient)
  await runFor('/projects/proj-1/settings?section=boards', queryClient, apiClient)
  await runFor('/projects/proj-1/boards/board-1/settings?tab=watchers', queryClient, apiClient)
  await runFor('/admin/agents/agent-1', queryClient, apiClient)
  await runFor('/knowledge-base/agents/agent-docs-1', queryClient, apiClient)
  await runFor('/projects/proj-1/dashboards/dash-1', queryClient, apiClient)
  await runFor('/knowledge-base/spaces/space-1', queryClient, apiClient)
  await runFor('/admin/apps/linear', queryClient, apiClient)

  assert.deepEqual(calls, [
    'GET /api/threads/thread-9/messages',
    'GET /api/projects/proj-1/boards',
    'GET /api/agents/agent-1',
    'GET /api/agents/agent-docs-1/docs',
    'GET /api/dashboards/dash-1',
    'GET /api/knowledge-base/spaces/space-1',
    'GET /api/knowledge-base/spaces/space-1/page-summaries',
    'GET /api/apps/linear',
  ])

  // Written under the exact keys the destination's hooks read, or the screen
  // would fetch it all again on arrival.
  for (const key of [
    threadKeys.messages('thread-9'),
    projectKeys.boards('proj-1'),
    agentKeys.record('agent-1'),
    agentKeys.documents('agent-docs-1'),
    dashboardKeys.detail('dash-1'),
    knowledgeKeys.space('space-1'),
    knowledgeKeys.pageSummaries('space-1'),
    appKeys.detail('linear'),
  ]) {
    assert.notEqual(
      queryClient.getQueryState([...key]),
      undefined,
      `prewarm wrote ${JSON.stringify(key)}`,
    )
  }
})

test('a channel with no cached record warms nothing rather than guessing', async () => {
  const calls: string[] = []
  const queryClient = new QueryClient()
  await runFor('/channels/unknown', queryClient, fakeApiClient(calls))
  assert.deepEqual(calls, [])
})

test('configuration intent prewarms the validated record, never singleton operations', async (t) => {
  const id = '10000000-0000-4000-8000-000000000001'
  const at = '2026-10-16T09:00:00.000Z'
  const identity = { id, name: 'Colleague', role: 'Research', visibility: 'team',
    todosEnabled: false, createdAt: at, channelIds: [], systemPrompt: 'Stored instructions' }
  const calls: string[] = []
  let payload: unknown
  t.mock.method(globalThis, 'fetch', async (input) => {
    const path = new URL(String(input)).pathname
    calls.push(path)
    return Response.json({ data: path.endsWith('/status')
      ? { agentId: id, status: 'idle', since: at, activeSubAgents: [], lastActivityAt: at }
      : payload })
  })
  const api = createApiClient({ baseUrl: 'https://api.example', token: null })
  for (const systemManaged of [true, false]) {
    payload = AgentRecordSchema.parse({ ...identity, systemManaged,
      ...(!systemManaged ? { status: 'idle', lastActivityAt: at, updatedAt: at } : {}) })
    for (const tab of ['', '?tab=about', '?tab=settings', '?tab=instructions', '?tab=activity']) {
      const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
      try {
        calls.length = 0
        await runFor(`/admin/agents/${id}${tab}`, client, api)
        const activity = !systemManaged && tab === '?tab=activity'
        assert.deepEqual(calls, [`/api/agents/${id}`, ...(activity ? [`/api/agents/${id}/status`] : [])])
        assert.deepEqual(client.getQueryData(agentKeys.record(id)), payload)
        assert.equal(client.getQueryData(agentKeys.status(id)) !== undefined, activity)
      } finally { client.clear() }
    }
  }
  payload = { ...identity, systemManaged: true, currentRunId: id }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  try {
    calls.length = 0
    await runFor(`/admin/agents/${id}?tab=activity`, client, api)
    assert.deepEqual(calls, [`/api/agents/${id}`])
    assert.equal(client.getQueryData(agentKeys.record(id)), undefined, 'invalid global runtime fields are rejected')
    assert.equal(client.getQueryState(agentKeys.record(id))?.status, 'error')
    assert.equal(client.getQueryData(agentKeys.status(id)), undefined)
  } finally { client.clear() }
})

test('retiring a held configuration prewarm cannot resume Activity or recreate the cleared client', async (t) => {
  const id = '10000000-0000-4000-8000-000000000001'
  const at = '2026-10-16T09:00:00.000Z'
  const record = AgentRecordSchema.parse({ id, name: 'Colleague', role: 'Research', visibility: 'team',
    todosEnabled: false, createdAt: at, channelIds: [], systemManaged: false,
    status: 'idle', lastActivityAt: at, updatedAt: at })
  const calls: string[] = []
  let release!: (response: Response) => void
  let started!: () => void
  const held = new Promise<Response>((resolve) => { release = resolve })
  const requested = new Promise<void>((resolve) => { started = resolve })
  t.mock.method(globalThis, 'fetch', async (input) => {
    calls.push(new URL(String(input)).pathname)
    started()
    return held
  })
  const api = createApiClient({ baseUrl: 'https://api.example', token: null })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const next = new QueryClient()
  const nextId = '10000000-0000-4000-8000-000000000002'
  const nextRecord = AgentRecordSchema.parse({ ...record, id: nextId, name: 'Other team colleague' })
  next.setQueryData(agentKeys.record(nextId), nextRecord)
  try {
    const target = matchPrewarm(`/admin/agents/${id}?tab=activity`)!
    target.entry.run(target.id, { apiClient: api, queryClient: client }, `/admin/agents/${id}?tab=activity`)
    await requested
    const retirement = client.cancelQueries()
    client.clear()
    await retirement
    release(Response.json({ data: record }))
    await held
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.deepEqual(calls, [`/api/agents/${id}`], 'late configuration never starts status')
    assert.deepEqual(client.getQueryCache().getAll(), [], 'no query is recreated after retirement')
    assert.equal(next.getQueryData(agentKeys.record(nextId)), nextRecord)
    assert.equal(next.getQueryCache().getAll().length, 1, 'the replacement client is untouched')
  } finally { client.clear(); next.clear() }
})

test('every project route warms the same board, and a screen with no id does not match', () => {
  for (const section of [
    '',
    '/board',
    '/backlog',
    '/insights',
    '/docs',
    '/settings',
    '/settings?section=boards',
    '/boards/board-7/settings?tab=columns',
  ]) {
    const matched = matchPrewarm(`/projects/proj-7${section}`)
    assert.equal(matched?.id, 'proj-7', `/projects/proj-7${section}`)
  }
  // Query and hash are not part of the destination's identity.
  assert.equal(matchPrewarm('/channels/chan-2?tab=files')?.id, 'chan-2')
  // Roots and id-less screens have nothing to warm.
  for (const path of [
    '/channels', '/projects', '/admin', '/admin/apps', '/settings', '/',
    // A named screen beside the ids is not an id.
    '/admin/agents/new', '/admin/computers/sessions',
    // Retired project addresses warm nothing: the board directory is Settings ›
    // Boards and Computers a section of Settings.
    '/projects/proj-7/boards', '/projects/proj-7/executors',
  ]) {
    assert.equal(matchPrewarm(path), null, path)
  }
})

test("a row's pointerdown prefetches once inside the TTL", async () => {
  const calls: string[] = []
  const apiClient = fakeApiClient(calls)
  const queryClient = new QueryClient()

  // The hook's body, without React: the same TTL map, the same guard.
  const recent = new Map<string, number>()
  const prewarm = (to: string) => {
    const matched = matchPrewarm(to)
    if (!matched) return
    const now = Date.now()
    const seen = recent.get(to)
    if (seen !== undefined && now - seen < PREWARM_TTL_MS) return
    recent.set(to, now)
    matched.entry.run(matched.id, { apiClient, queryClient })
  }

  const handlers = prewarmRowHandlers(prewarm, '/admin/apps/linear')
  handlers.onFocus()
  handlers.onPointerDown()
  handlers.onTouchStart()
  await new Promise((resolve) => setTimeout(resolve, 0))

  assert.deepEqual(calls, ['GET /api/apps/linear'], 'the burst costs one request')

  // A different destination is not suppressed by the first one's entry.
  prewarm('/projects/proj-1/dashboards/dash-2')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(calls, ['GET /api/apps/linear', 'GET /api/dashboards/dash-2'])
})

test('prewarm never spells a fetch of its own', () => {
  const source = readSource('../src/navigation/prewarm.ts')
  // Every entry calls an imported `fetch*` from the destination's own facade.
  // A URL literal here would be a second fetcher, and the first divergence
  // would fill the cache under the right key with the wrong shape.
  assert.doesNotMatch(source, /['"`]\/api\//)
  assert.match(source, /import \{ threadMessagesInfiniteQueryOptions \} from/)
})

test('navigating rows prewarm before the click', () => {
  const repoRoot = fileURLToPath(new URL('../..', import.meta.url))
  // Each of these renders rows that push a prewarmable destination. Adding a
  // new navigating list means wiring it here too — an unwarmed row is a screen
  // that lands empty after a 300 ms slide.
  const wiredRows = [
    // Every row of the one sidebar menu; which path a Channels row warms is
    // asserted on its model in channels-menu-model.test.ts.
    'admin/src/components/shared/sidebar-menu/SidebarMenuRow.tsx',
    'admin/src/components/features/knowledge/finder/FinderRootColumn.tsx',
    'admin/src/components/features/agents/AgentsTable.tsx',
    'admin/src/components/features/executors/home/ComputersTable.tsx',
    'admin/src/components/features/apps/AppCard.tsx',
    'admin/src/components/features/agent-store/AgentListingCard.tsx',
    'admin/src/pages/project/ProjectDashboardsTab.tsx',
    'admin/src/pages/project/settings/ProjectBoardsSection.tsx',
  ]
  const tracked = new Set(
    execFileSync('git', ['ls-files', 'admin/src/*'], { cwd: repoRoot, encoding: 'utf8' })
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
  )

  for (const file of wiredRows) {
    assert.ok(tracked.has(file), `${file} is tracked`)
    const content = readFileSync(`${repoRoot}/${file}`, 'utf8')
    assert.match(content, /(?:prewarmRowHandlers\(|onRowPrewarm=)/, `${file} wires prewarm onto its rows`)
  }
})

test('the registry is a small closed set, not a growing switch', () => {
  assert.equal(PREWARM_REGISTRY.length, 10)
})
