import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { QueryClient } from '@tanstack/react-query'

import type { ApiClient } from '../src/lib/api-client.js'
import {
  PREWARM_REGISTRY,
  PREWARM_TTL_MS,
  matchPrewarm,
  prewarmRowHandlers,
  prewarmScreenCode,
} from '../src/navigation/prewarm.js'
import { registerConversationScreenCode } from '../src/navigation/screen-code.js'
import { activateTeamContent, readTeamContentContext, retireTeamContent } from '../src/lib/team-content-context'
import { createReadQueryCache } from '../src/lib/read-query-cache'
import { deniedReadFamilies } from '../src/providers/read-cache-policy'
import { agentKeys } from '../src/facades/agents/keys.js'
import { appKeys } from '../src/facades/apps/keys.js'
import { channelKeys } from '../src/facades/channels/keys.js'
import { dashboardKeys } from '../src/facades/dashboards/keys.js'
import { executorKeys } from '../src/facades/executors/keys.js'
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
  assert.ok(calls.includes('/api/v1/tasks/projects/project-a/boards/other-board/tasks'))
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(queryClient.getQueryData(taskKeys.forBoard('project-a', 'other-board')),
    { tasks: [], truncated: false, epics: [] })
  calls.length = 0
  await runFor('/projects/project-b/docs', queryClient, apiClient)
  assert.deepEqual(calls, ['/api/v1/tasks/projects/project-b/boards'], 'a Documents entry does not fetch hidden board cards')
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
  activateTeamContent({ apiOrigin: 'https://prewarm.test', userId: 'reader',
    organizationId: 'organization', teamId: 'selected-team' })
  await runFor('/admin/agents/agent-1', queryClient, apiClient)
  await runFor('/knowledge-base/agents/agent-docs-1', queryClient, apiClient)
  await runFor('/projects/proj-1/dashboards/dash-1', queryClient, apiClient)
  await runFor('/knowledge-base/spaces/space-1', queryClient, apiClient)
  await runFor('/admin/apps/linear', queryClient, apiClient)

  assert.deepEqual(calls, [
    'GET /api/v1/messaging/threads/thread-9/messages',
    'GET /api/v1/tasks/projects/proj-1/boards',
    'GET /api/v1/agents/agent-1',
    'GET /api/v1/agents/agent-docs-1/docs',
    'GET /api/v1/integrations/dashboards/dash-1',
    'GET /api/v1/knowledge/spaces/space-1',
    'GET /api/v1/knowledge/spaces/space-1/page-summaries',
    'GET /api/v1/integrations/apps/linear',
  ])

  // Written under the exact keys the destination's hooks read, or the screen
  // would fetch it all again on arrival.
  for (const key of [
    threadKeys.messages('thread-9'),
    projectKeys.boards('proj-1'),
    agentKeys.detail('agent-1', readTeamContentContext().generation),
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

test('computer intent warms the access view through the screen’s fetcher', async () => {
  const calls: string[] = []
  const queryClient = new QueryClient()
  const matched = matchPrewarm('/admin/computers/computer-1')
  assert.ok(matched)
  matched.entry.run(matched.id, { apiClient: fakeApiClient(calls), queryClient })

  const queryKey = executorKeys.access('computer-1')
  await queryClient.fetchQuery({
    queryKey,
    queryFn: () => assert.fail('the prewarm should already be fetching access'),
    staleTime: PREWARM_TTL_MS,
  })
  assert.deepEqual(calls, ['GET /api/v1/executors/computer-1/access'])
  assert.deepEqual(queryClient.getQueryData(queryKey), [])
  queryClient.clear()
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

  assert.deepEqual(calls, ['GET /api/v1/integrations/apps/linear'], 'the burst costs one request')

  // A different destination is not suppressed by the first one's entry.
  prewarm('/projects/proj-1/dashboards/dash-2')
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(calls, ['GET /api/v1/integrations/apps/linear', 'GET /api/v1/integrations/dashboards/dash-2'])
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
    'admin/src/components/features/projects/DashboardPreviewTile.tsx',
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

test('agent-row intent warms the detail page without a forbidden built-in activity read', async () => {
  activateTeamContent({ apiOrigin: 'https://prewarm.test', userId: 'reader',
    organizationId: 'organization', teamId: 'selected-team' })
  const content = readTeamContentContext()
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  const cache = createReadQueryCache({ queryClient, storage: () => ({
    getItem: () => null, setItem: () => undefined, removeItem: () => undefined,
  }), project: () => undefined, deniedFamilies: deniedReadFamilies })
  cache.activate('selected-team')
  cache.start()
  const record = { id: 'assistant', name: 'Personal Assistant', systemManaged: true }
  const calls: string[] = []
  const apiClient = fakeApiClient(calls)
  apiClient.get = async (path: string) => {
    calls.push(path)
    if (path.endsWith('/status')) throw Object.assign(new Error('Activity is private'), { status: 404 })
    return record as never
  }
  try {
    await runFor('/admin/agents/assistant?tab=settings', queryClient, apiClient)
    assert.deepEqual(queryClient.getQueryData(agentKeys.detail('assistant', content.generation)), record)
    assert.deepEqual(calls, ['/api/v1/agents/assistant'])
    assert.equal(queryClient.getQueryState(agentKeys.status('assistant')), undefined)
  } finally { cache.stop(); queryClient.clear() }
})

test('agent intent needs admitted team content and fences a late read after the team changes', async () => {
  retireTeamContent()
  const calls: string[] = []
  const apiClient = fakeApiClient(calls)
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
  try {
    await runFor('/admin/agents/assistant', queryClient, apiClient)
    assert.deepEqual(calls, [], 'signed-out intent cannot request an agent')
    activateTeamContent({ apiOrigin: 'https://prewarm.test', userId: 'reader',
      organizationId: 'organization', teamId: 'first-team' })
    const content = readTeamContentContext()
    let release!: () => void
    apiClient.get = async () => new Promise(resolve => { release = () => resolve({ id: 'assistant' } as never) })
    const matched = matchPrewarm('/admin/agents/assistant')!
    matched.entry.run(matched.id, { apiClient, queryClient })
    activateTeamContent({ apiOrigin: 'https://prewarm.test', userId: 'reader',
      organizationId: 'organization', teamId: 'second-team' })
    release()
    await new Promise(resolve => setTimeout(resolve, 0))
    assert.equal(queryClient.getQueryData(agentKeys.detail('assistant', content.generation)), undefined)
    assert.equal(queryClient.getQueryData(agentKeys.detail('assistant', readTeamContentContext().generation)), undefined)
  } finally { queryClient.clear() }
})

test('intent to enter Channels starts the conversation screen, and no other intent does', () => {
  // docs/standards/admin/first-load.md: the screen loads on demand, so a
  // navigation into its section asks for its code before the push.
  let starts = 0
  registerConversationScreenCode(() => { starts += 1 })
  try {
    for (const to of [
      '/channels', '/channels/channel-1', '/channels/channel-1?tab=files',
      '/channels/channel-1/threads/thread-1', '/channels/new', '/threads', '/unread-messages',
    ]) {
      const before = starts
      prewarmScreenCode(to)
      assert.equal(starts, before + 1, to)
    }
    for (const to of ['/projects/project-1/board', '/admin/agents/agent-1', '/knowledge-base', '/login']) {
      const before = starts
      prewarmScreenCode(to)
      assert.equal(starts, before, to)
    }
  } finally {
    registerConversationScreenCode(() => undefined)
  }
  // Ahead of the TTL guard: the row's burst is cheap, and code that is here is never fetched again.
  assert.match(
    readSource('../src/navigation/prewarm.ts'),
    /return useCallback\(\(to: string\) => \{\n {4}prewarmScreenCode\(to\)\n {4}const matched = matchPrewarm\(to\)/,
  )
  // The router's lazy-page module is what names the loader.
  assert.match(readSource('../src/router-lazy-pages.ts'), /registerConversationScreenCode\(preloadChannelsPage\)/)
})
