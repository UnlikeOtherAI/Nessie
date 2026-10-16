import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { WorkflowRunStatus } from '@nessie/schemas'
import type { WorkflowInstallationRecord } from '../src/lib/api-client'
import { useCancelWorkflowRun, useRetryWorkflowRun, useStartWorkflowRun, useUpdateWorkflowInstallation,
  useWorkflowRun, useWorkflowInstallation, useWorkflowInstallationRuns,
  useWorkflowInstallationTriggers } from '../src/facades/workflows/hooks'
import { workflowKeys } from '../src/facades/workflows/keys'
import { paginationKeys } from '../src/lib/query-keys'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'

const listKey = workflowKeys.installationsForChannel('channel')
const historyKey = workflowKeys.installationRuns('installation')

type WorkflowHooks = {
  detail: ReturnType<typeof useWorkflowRun>
  start: ReturnType<typeof useStartWorkflowRun>
  cancel: ReturnType<typeof useCancelWorkflowRun>
  retry: ReturnType<typeof useRetryWorkflowRun>
  update: ReturnType<typeof useUpdateWorkflowInstallation>
  selected: ReturnType<typeof useWorkflowInstallation>
}
const withHooks = async (run: (view: {
  current: () => WorkflowHooks
  client: QueryClient
  calls: string[]
  setStatus: (status: WorkflowRunStatus) => void
  setSelectionRows: (rows: WorkflowInstallationRecord[]) => void
  settle: () => Promise<void>
}) => Promise<void>, selection?: { installationId: string; workflowTemplateId: string }, activeReaders = false) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://fixture.test/' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  activateTeamContent({ apiOrigin: 'https://fixture.test', userId: 'reader', organizationId: 'org', teamId: 'team' })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity },
    mutations: { gcTime: Infinity } } })
  const calls: string[] = []
  let status: WorkflowRunStatus = 'running'
  let selectionRows: WorkflowInstallationRecord[] = []
  const record = () => ({ id: 'run', installationId: 'installation', organizationId: 'org', status,
    input: {}, output: {}, createdAt: '2026-10-16T09:00:00.000Z', updatedAt: '2026-10-16T09:00:00.000Z',
    startedByActorType: 'user', startedByActorId: 'reader' })
  const api = {
    get: async (path: string) => {
      calls.push(path)
      return path.endsWith('/runs') || path.endsWith('/triggers') ? [] : { run: record(), steps: [] }
    },
    post: async (path: string) => { calls.push(path); return record() },
    patch: async (path: string) => { calls.push(path); return { id: 'installation' } },
    getPage: async (path: string) => { calls.push(path); return { data: selectionRows } },
  } as ApiClient
  const ActiveReaders = () => {
    useQuery({ queryKey: paginationKeys.page(listKey, JSON.stringify({ channelId: 'channel' }),
      undefined, 'forward', 25), queryFn: async () => { calls.push('channel-list'); return [] } })
    useQuery({ queryKey: paginationKeys.page(workflowKeys.installationLists, JSON.stringify({ workflowTemplateId: 'template' }),
      undefined, 'forward', 25), queryFn: async () => { calls.push('template-list'); return [] } })
    useQuery({ queryKey: workflowKeys.installation('other-installation', 'template'),
      queryFn: async () => { calls.push('selected-installation'); return null } })
    useWorkflowInstallationRuns('installation')
    useWorkflowInstallationRuns('other-installation')
    useWorkflowInstallationTriggers('other-installation')
    return null
  }
  let current: WorkflowHooks
  const Probe = () => {
    current = { detail: useWorkflowRun('run'), start: useStartWorkflowRun(), cancel: useCancelWorkflowRun(),
      retry: useRetryWorkflowRun(), update: useUpdateWorkflowInstallation(),
      selected: useWorkflowInstallation(selection ?? {}, Boolean(selection)) }
    return activeReaders ? <ActiveReaders /> : null
  }
  const root = createRoot(dom.window.document.getElementById('root')!)
  const settle = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) }) }
  try {
    await act(async () => root.render(<QueryClientProvider client={client}>
      <ApiClientProvider client={api}><Probe /></ApiClientProvider>
    </QueryClientProvider>))
    await settle()
    await run({ current: () => current, client, calls, setStatus: next => { status = next },
      setSelectionRows: rows => { selectionRows = rows }, settle })
  } finally {
    await act(async () => root.unmount())
    client.clear()
    retireTeamContent()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete (globalThis as Record<string, unknown>)[key]
    }
    dom.window.close()
  }
}

test('run-start, pause, cancellation and retry invalidate bounded installation summaries', async () => {
  await withHooks(async view => {
    const reset = () => {
      view.client.setQueryData(listKey, [])
      view.client.setQueryData(historyKey, [])
    }
    reset()
    await act(async () => { await view.current().start.mutateAsync({ installationId: 'installation' }) })
    assert.equal(view.client.getQueryState(listKey)?.isInvalidated, true)
    assert.equal(view.client.getQueryState(historyKey)?.isInvalidated, true)
    for (const mutate of [() => view.current().update.mutateAsync({ installationId: 'installation', status: 'paused' }),
      () => view.current().cancel.mutateAsync({ workflowRunId: 'run' }),
      () => view.current().retry.mutateAsync({ workflowRunId: 'run' })]) {
      reset()
      await act(async () => { await mutate() })
      await view.settle()
      assert.equal(view.client.getQueryState(listKey)?.isInvalidated, true)
    }
  })
})

test('an observed run status change refreshes summaries without adding a background history reader', async () => {
  await withHooks(async view => {
    view.client.setQueryData(listKey, [])
    await act(async () => { await view.current().detail.refetch() })
    await view.settle()
    assert.equal(view.client.getQueryState(listKey)?.isInvalidated, false, 'same status does not repeatedly invalidate')
    view.setStatus('completed')
    await act(async () => { await view.current().detail.refetch() })
    await view.settle()
    assert.equal(view.client.getQueryState(listKey)?.isInvalidated, true)
    assert.equal(view.calls.filter(path => path.endsWith('/runs')).length, 0)
    assert.equal(view.calls.length, 3, 'only the existing run read and two explicit refetches execute')
  })
})

test('summary refreshes reach active lists without refetching unrelated histories, triggers or selected reads', async () => {
  await withHooks(async view => {
    const count = (path: string) => view.calls.filter(value => value === path).length
    const paths = ['channel-list', 'template-list', '/api/workflow-installations/installation/runs',
      '/api/workflow-installations/other-installation/runs', '/api/workflow-installations/other-installation/triggers',
      'selected-installation']
    const snapshot = () => paths.map(count)
    const beforeStatus = snapshot()
    assert.ok(beforeStatus.every(reads => reads > 0), 'all list and detail readers must be active')
    view.setStatus('completed')
    await act(async () => { await view.current().detail.refetch() })
    await view.settle()
    assert.deepEqual(snapshot().map((reads, index) => reads - beforeStatus[index]!), [1, 1, 0, 0, 0, 0],
      'one observed status transition refreshes both lists and no history/detail reader')
    const beforeStart = snapshot()
    await act(async () => { await view.current().start.mutateAsync({ installationId: 'installation' }) })
    await view.settle()
    assert.deepEqual(snapshot().map((reads, index) => reads - beforeStart[index]!), [1, 1, 1, 0, 0, 0],
      'start refreshes the two lists and the exact owning history once')
    const beforeLifecycle = count('selected-installation')
    await act(async () => {
      await view.current().update.mutateAsync({ installationId: 'installation', status: 'paused' })
    })
    await view.settle()
    assert.equal(count('selected-installation') - beforeLifecycle, 1, 'existing lifecycle refresh still reaches selected reads')
  }, undefined, true)
})

test('an exact selection is bounded and never substitutes a missing or mismatched installation', async () => {
  const id = '70000000-0000-4000-8000-000000000001'
  const templateId = '70000000-0000-4000-8000-000000000002'
  const unrelatedId = '70000000-0000-4000-8000-000000000003'
  const record: WorkflowInstallationRecord = { id, workflowTemplateId: templateId, organizationId: id,
    workflowTemplateVersion: 1, active: true, status: 'active', config: {}, resolvedBindings: {}, concurrency: {},
    createdByActorType: 'user', createdByActorId: id,
    createdAt: '2026-10-16T09:00:00.000Z', updatedAt: '2026-10-16T09:00:00.000Z' }
  await withHooks(async view => {
    assert.equal(view.current().selected.data, null)
    const path = view.calls.find(value => value.startsWith('/api/workflow-installations?'))!
    assert.deepEqual(Object.fromEntries(new URL(path, 'https://fixture.test').searchParams),
      { installationId: id, workflowTemplateId: templateId, limit: '1' })
    for (const rows of [[{ ...record, id: unrelatedId }], [{ ...record, workflowTemplateId: unrelatedId }], []]) {
      view.setSelectionRows(rows)
      await act(async () => { await view.current().selected.refetch() })
      await view.settle()
      assert.equal(view.current().selected.data, null, 'missing, revoked or older-server rows cannot stand in for the target')
    }
    view.setSelectionRows([record])
    await act(async () => { await view.current().selected.refetch() })
    await view.settle()
    assert.deepEqual(view.current().selected.data, record)
  }, { installationId: id, workflowTemplateId: templateId })
})
