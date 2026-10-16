import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import type { WorkflowRunStatus } from '@nessie/schemas'
import type { WorkflowRunRecord } from '@nessie/client-core'

// Run this file in its own local UI process: the query observer must first load
// after browser globals exist so its real foreground interval is exercised.
test('active workflow pages refresh one bounded read, pause with their layer and stop on terminal/refusal/retirement',
  async t => {
    const dom = new JSDOM('<!doctype html><div id="root"></div>', {
      url: 'https://fixture.test/', pretendToBeVisual: true,
    })
    const previous = new Map<string, PropertyDescriptor | undefined>()
    for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
      navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
      previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
      Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
    }
    t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] })
    const { act, createElement: h } = await import('react')
    const { createRoot } = await import('react-dom/client')
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
    const { MemoryRouter } = await import('react-router-dom')
    const { ApiClientProvider } = await import('@nessie/client-core')
    const { createApiClient } = await import('../src/lib/api-client.js')
    const { useChannelWorkflowInstallations, useStartWorkflowRun } = await import('../src/facades/workflows/hooks.js')
    const { LayerReadActivityProvider } = await import('../src/providers/LayerReadActivityProvider.js')
    const { activateTeamContent, retireTeamContent } = await import('../src/lib/team-content-context.js')
    const org = '72000000-0000-4000-8000-000000000001', channel = '74000000-0000-4000-8000-000000000001'
    const template = '73000000-0000-4000-8000-000000000001', at = '2026-10-16T09:00:00.000Z'
    const ids = Array.from({ length: 25 }, (_, index) =>
      `75000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`)
    let status: WorkflowRunStatus = 'completed', empty = false, unknown = false, neverRun = false, refused = false
    let release: (() => void) | undefined
    let hold: Promise<void> | undefined
    const calls: string[] = []
    const originalFetch = globalThis.fetch
    globalThis.fetch = async (input, init) => {
      const url = new URL(String(input), 'https://fixture.test')
      calls.push(`${init?.method} ${url.pathname}`)
      if (url.pathname.endsWith('/run')) {
        status = 'pending'
        const run: WorkflowRunRecord = {
          id: '76000000-0000-4000-8000-000000000001', installationId: ids[0], organizationId: org, status,
          input: {}, output: null, startedByActorId: 'fixture-subject', startedByActorType: 'user',
          createdAt: at, updatedAt: at,
        }
        return new Response(JSON.stringify({ data: run }))
      }
      assert.equal(url.pathname, '/api/workflow-installations', 'no per-row history or unrelated read')
      assert.equal(url.searchParams.get('channelId'), channel)
      assert.equal(url.searchParams.get('limit'), '25')
      if (hold) await hold
      if (refused) return new Response(JSON.stringify({ error: { code: 'POLICY_DENIED', message: 'Refused' } }),
        { status: 403 })
      return new Response(JSON.stringify({ data: empty ? [] : ids.map((id, index) => ({ id,
        workflowTemplateId: template, workflowTemplateVersion: 1, organizationId: org, channelId: channel,
        active: true, status: 'active', createdAt: at, updatedAt: at,
        createdByActorId: 'fixture-subject', createdByActorType: 'user',
        ...(unknown ? {} : { latestRun: neverRun ? null : { status: index === 0 ? status : 'completed', createdAt: at } }),
      })), meta: { hasMore: false, nextCursor: null, prevCursor: null } }))
    }
    activateTeamContent({ apiOrigin: 'https://fixture.test', userId: 'reader', organizationId: org, teamId: 'team' })
    const api = createApiClient(null)
    const client = new QueryClient({ defaultOptions: {
      queries: { retry: false, staleTime: Infinity, gcTime: Infinity }, mutations: { gcTime: Infinity },
    } })
    let current: ReturnType<typeof useChannelWorkflowInstallations>
    let start: ReturnType<typeof useStartWorkflowRun>
    const Probe = () => {
      current = useChannelWorkflowInstallations(channel)
      start = useStartWorkflowRun()
      return h('output', null, current.items[0]?.latestRun?.status ?? 'unknown')
    }
    const root = createRoot(dom.window.document.getElementById('root')!)
    const render = async (covered: boolean) => act(async () => root.render(h(QueryClientProvider, { client },
      h(ApiClientProvider, { client: api }, h(MemoryRouter, null,
        h(LayerReadActivityProvider, { covered }, h(Probe)))))))
    const tick = async (milliseconds = 0) => act(async () => {
      t.mock.timers.tick(milliseconds)
      for (let turn = 0; turn < 8; turn++) { await Promise.resolve(); t.mock.timers.tick(0) }
    })
    const settle = async (ready: () => boolean) => {
      for (let turn = 0; turn < 100 && !ready(); turn++) await tick()
      assert.equal(ready(), true)
    }
    const reads = () => calls.filter(path => path === 'GET /api/workflow-installations').length
    const stopped = async () => { const before = reads(); await tick(6000); assert.equal(reads(), before) }
    try {
      await render(false)
      await settle(() => current.query.isSuccess)
      assert.equal(reads(), 1)
      await stopped()
      await act(async () => { await start.mutateAsync({ installationId: ids[0] }) })
      await settle(() => current.items[0]?.latestRun?.status === 'pending')
      const pendingReads = reads()
      status = 'running'
      await tick(1499)
      assert.equal(reads(), pendingReads)
      await tick(1)
      await settle(() => current.items[0]?.latestRun?.status === 'running')
      assert.equal(reads(), pendingReads + 1)
      await render(true)
      await stopped()
      status = 'completed'
      const coveredReads = reads()
      await render(false)
      await settle(() => current.items[0]?.latestRun?.status === 'completed')
      assert.equal(reads(), coveredReads + 1, 'reveal refreshes only its one bounded owning page')
      await stopped()
      for (const terminal of ['failed', 'cancelled'] as const) {
        status = terminal
        await act(async () => { await current.query.refetch() })
        await tick()
        await stopped()
      }
      status = 'pending'
      await act(async () => { await current.query.refetch() })
      await tick()
      refused = true
      await tick(1500)
      await settle(() => current.query.isError)
      await stopped()
      refused = false
      for (const variant of ['empty', 'unknown', 'never-run']) {
        empty = variant === 'empty'; unknown = variant === 'unknown'; neverRun = variant === 'never-run'
        await act(async () => { await current.query.refetch() })
        await tick()
        await stopped()
      }
      empty = false; unknown = false; neverRun = false
      await act(async () => { await current.query.refetch() })
      await settle(() => current.items[0]?.latestRun?.status === 'pending')
      hold = new Promise<void>(resolve => { release = resolve })
      await tick(1500)
      const inFlightReads = reads()
      retireTeamContent()
      await act(async () => { release!() })
      await settle(() => current.query.isError)
      await stopped()
      assert.equal(reads(), inFlightReads, 'a retired owner never starts another transport read')
      assert.ok(calls.every(path => !path.endsWith('/runs')))
    } finally {
      await act(async () => root.unmount())
      client.clear()
      retireTeamContent()
      globalThis.fetch = originalFetch
      t.mock.timers.reset()
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor)
        else delete (globalThis as Record<string, unknown>)[key]
      }
      dom.window.close()
    }
  })
