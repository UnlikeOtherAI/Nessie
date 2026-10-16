import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import React, { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { WorkflowInstallationRecord, WorkflowTemplateRecord } from '../src/lib/api-client'
import { useWorkflowInstallation, useWorkflowTemplate, useWorkflowTemplateInstallations } from '../src/facades/workflows/hooks'
import { LayerReadActivityProvider } from '../src/providers/LayerReadActivityProvider'
import { WorkflowInstallationColumn } from '../src/components/features/workflows/WorkflowInstallationColumn'
import { WorkflowTemplateColumn } from '../src/components/features/workflows/WorkflowTemplateColumn'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { workflowKeys } from '../src/facades/workflows/keys'
import { paginationKeys } from '../src/lib/query-keys'

const at = '2026-10-16T09:00:00.000Z'
const template: WorkflowTemplateRecord = { id: '70000000-0000-4000-8000-000000000001',
  organizationId: '70000000-0000-4000-8000-000000000002', name: 'Shared workflow', version: 1,
  graph: { steps: [] }, triggers: [], variableSchema: {}, bindingSchema: {}, requiredEnvironmentTemplateIds: [],
  createdByActorType: 'user', createdByActorId: 'reader', createdAt: at, updatedAt: at }
const rows: WorkflowInstallationRecord[] = Array.from({ length: 137 }, (_, index) => ({
  id: `${String(index + 1).padStart(8, '0')}-0000-4000-8000-000000000001`,
  organizationId: template.organizationId, workflowTemplateId: template.id, workflowTemplateVersion: 1,
  status: 'active', active: true, resolvedBindings: {}, config: {}, concurrency: {},
  createdByActorType: 'user', createdByActorId: 'reader', createdAt: at, updatedAt: at,
}))

const withColumn = async (read: ApiClient['getPage'], column: ReactNode, run: (view: {
  container: HTMLElement; settle: () => Promise<void>
}) => Promise<void>, options: { cachedExactError?: boolean; cachedPage?: boolean; get?: ApiClient['get'] } = {}) => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', { url: 'https://fixture.test/' })
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries({ window: dom.window, document: dom.window.document,
    navigator: dom.window.navigator, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true })) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value })
  }
  activateTeamContent({ apiOrigin: 'https://fixture.test', userId: 'reader', organizationId: 'org', teamId: 'team' })
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, staleTime: Infinity, gcTime: Infinity },
  } })
  const container = dom.window.document.getElementById('root')!
  const root = createRoot(container)
  if (options.cachedPage) client.setQueryData(
    paginationKeys.page(workflowKeys.installationLists, JSON.stringify({ workflowTemplateId: template.id }),
      undefined, 'forward', 25),
    { data: [rows[136]], meta: { total: 1, hasMore: false } },
  )
  if (options.cachedExactError) await client.fetchQuery({
    queryKey: workflowKeys.installation(rows[136].id, template.id),
    queryFn: async () => { throw new ApiClientError('Access refused', 'POLICY_DENIED', 403) },
  }).catch(() => {})
  const Parent = () => {
    const page = useWorkflowTemplateInstallations(template.id, false)
    const selected = useWorkflowInstallation({ installationId: rows[136].id, workflowTemplateId: template.id }, false)
    const selectedTemplate = useWorkflowTemplate(template.id, false)
    return <><output data-testid="passive-page">{page.items[0]?.id}</output>
      <output data-testid="passive-selection">{selected.data?.id}</output>
      <output data-testid="passive-template">{selectedTemplate.data?.id}</output>
      <LayerReadActivityProvider covered={false}>{column}</LayerReadActivityProvider></>
  }
  const router = createMemoryRouter([{ path: '/', element:
    <LayerReadActivityProvider covered><Parent /></LayerReadActivityProvider> }], { initialEntries: ['/'] })
  const api = { get: options.get ?? (async () => []), getPage: read } as unknown as ApiClient
  const settle = async () => { await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)) }) }
  try {
    await act(async () => root.render(<QueryClientProvider client={client}>
      <ApiClientProvider client={api}><RouterProvider router={router} /></ApiClientProvider>
    </QueryClientProvider>))
    await settle()
    await run({ container, settle })
  } finally {
    await act(async () => root.unmount())
    router.dispose(); client.clear(); retireTeamContent()
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete (globalThis as Record<string, unknown>)[key]
    }
    dom.window.close()
  }
}

test('the installation owner resolves a missing-page template after its delayed catalogue', async () => {
  const reads: string[] = []
  let release: () => void = () => {}
  const delayed = new Promise<void>(resolve => { release = resolve })
  const read = (async (path: string) => {
    reads.push(path)
    const url = new URL(path, 'https://fixture.test')
    if (url.pathname === '/api/workflows') {
      await delayed
      return { data: [], meta: { hasMore: false } }
    }
    return { data: url.pathname.endsWith('/runs') ? [] : [rows[136]], meta: { hasMore: false } }
  }) as ApiClient['getPage']
  const get = (async (path: string) => {
    if (!path.startsWith('/api/workflows/')) return []
    reads.push(path)
    assert.equal(path, `/api/workflows/${template.id}`)
    return template
  }) as ApiClient['get']
  await withColumn(read, <WorkflowInstallationColumn canReadTemplate installationId={rows[136].id}
    workflowTemplateId={template.id} onBack={() => {}} onSelectRun={() => {}} templates={[]} />, async view => {
    assert.equal(reads.filter(path => new URL(path, 'https://fixture.test').pathname === '/api/workflows').length, 1)
    assert.equal(reads.filter(path => path === `/api/workflows/${template.id}`).length, 0)
    assert.ok(!view.container.textContent!.includes('Runs'), 'author metadata resolves before the dependent body')
    await act(async () => release())
    for (let attempt = 0; attempt < 100 &&
      view.container.querySelector('[data-testid="passive-template"]')?.textContent !== template.id; attempt++) {
      await view.settle()
    }
    await view.settle()
    assert.equal(view.container.querySelector('[data-testid="passive-template"]')?.textContent, template.id)
    assert.equal(reads.filter(path => path === `/api/workflows/${template.id}`).length, 1)
    assert.equal(reads.filter(path => path.includes('/runs?')).length, 1)
  }, { get })
})

test('a listed template needs no exact read and a member reads neither template endpoint', async () => {
  for (const canReadTemplate of [true, false]) {
    const reads: string[] = []
    const read = (async (path: string) => {
      reads.push(path)
      const url = new URL(path, 'https://fixture.test')
      return { data: url.pathname === '/api/workflows' ? [template]
        : url.pathname.endsWith('/runs') ? [] : [rows[136]], meta: { hasMore: false } }
    }) as ApiClient['getPage']
    const get = (async (path: string) => {
      assert.ok(!path.startsWith('/api/workflows/'), 'a present template never needs a separate exact read')
      return []
    }) as ApiClient['get']
    await withColumn(read, <WorkflowInstallationColumn canReadTemplate={canReadTemplate}
      installationId={rows[136].id} workflowTemplateId={template.id}
      onBack={() => {}} onSelectRun={() => {}} templates={[]} />, async view => {
      for (let attempt = 0; attempt < 100 && !view.container.textContent!.includes('Runs'); attempt++) {
        await view.settle()
      }
      assert.match(view.container.textContent!, /Runs/)
      assert.equal(reads.filter(path => new URL(path, 'https://fixture.test').pathname === '/api/workflows').length,
        canReadTemplate ? 1 : 0)
      assert.equal(reads.filter(path => path.includes('/runs?')).length, 1)
    }, { get })
  }
})

test('a refused owning template withholds dependent content until its canonical Retry succeeds', async () => {
  let restored = false, exactReads = 0, historyReads = 0
  const read = (async (path: string) => {
    const url = new URL(path, 'https://fixture.test')
    if (url.pathname.endsWith('/runs')) historyReads++
    return { data: url.pathname === '/api/workflows' || url.pathname.endsWith('/runs') ? [] : [rows[136]],
      meta: { hasMore: false } }
  }) as ApiClient['getPage']
  const get = (async (path: string) => {
    if (!path.startsWith('/api/workflows/')) return []
    assert.equal(path, `/api/workflows/${template.id}`)
    exactReads++
    if (!restored) throw new ApiClientError('Access refused', 'POLICY_DENIED', 403)
    return template
  }) as ApiClient['get']
  await withColumn(read, <WorkflowInstallationColumn canReadTemplate installationId={rows[136].id}
    workflowTemplateId={template.id} onBack={() => {}} onSelectRun={() => {}} templates={[]} />, async view => {
    for (let attempt = 0; attempt < 100 && !view.container.textContent!.includes('Retry'); attempt++) await view.settle()
    assert.match(view.container.textContent!, /Workflows could not be loaded/)
    assert.equal(historyReads, 0)
    restored = true
    const retry = Array.from(view.container.querySelectorAll('button')).find(button => button.textContent === 'Retry')!
    await act(async () => retry.click())
    for (let attempt = 0; attempt < 100 && !view.container.textContent!.includes('Runs'); attempt++) await view.settle()
    assert.match(view.container.textContent!, /Runs/)
    assert.equal(exactReads, 2)
    assert.equal(historyReads, 1)
  }, { get })
})

test('an exact template response for another ID never supplies the owning installation metadata', async () => {
  let historyReads = 0
  const read = (async (path: string) => {
    const url = new URL(path, 'https://fixture.test')
    if (url.pathname.endsWith('/runs')) historyReads++
    return { data: url.pathname === '/api/workflows' ? [] : [rows[136]], meta: { hasMore: false } }
  }) as ApiClient['getPage']
  const get = (async () => ({ ...template, id: '70000000-0000-4000-8000-000000000099' })) as ApiClient['get']
  await withColumn(read, <WorkflowInstallationColumn canReadTemplate installationId={rows[136].id}
    workflowTemplateId={template.id} onBack={() => {}} onSelectRun={() => {}} templates={[]} />, async view => {
    await view.settle()
    assert.ok(!view.container.textContent!.includes('Runs'))
    assert.equal(historyReads, 0)
  }, { get })
})

test('a visible installation owner resolves ID137 after its covered parent receives a delayed page', async () => {
  const reads: string[] = []
  let release: () => void = () => {}
  const delayed = new Promise<void>(resolve => { release = resolve })
  const read = (async (path: string) => {
    reads.push(path)
    const url = new URL(path, 'https://fixture.test')
    if (url.pathname.endsWith('/runs')) return { data: [], meta: { hasMore: false } }
    if (url.searchParams.has('installationId')) {
      assert.equal(url.searchParams.get('installationId'), rows[136].id)
      assert.equal(url.searchParams.get('workflowTemplateId'), template.id)
      assert.equal(url.searchParams.get('limit'), '1')
      return { data: [rows[136]], meta: { hasMore: false } }
    }
    await delayed
    return { data: rows.slice(0, 25), meta: { total: 137, hasMore: true, nextCursor: 'next' } }
  }) as ApiClient['getPage']
  await withColumn(read, <WorkflowInstallationColumn installationId={rows[136].id} workflowTemplateId={template.id}
    onBack={() => {}} onSelectRun={() => {}} templates={[template]} template={template} />, async view => {
    assert.equal(reads.length, 1, 'the visible owner starts one canonical prerequisite read')
    assert.equal(reads.some(path => path.includes('installationId=')), false)
    await act(async () => release())
    for (let attempt = 0; attempt < 100 &&
      view.container.querySelector('[data-testid="passive-selection"]')?.textContent !== rows[136].id; attempt++) {
      await view.settle()
    }
    await view.settle()
    assert.equal(view.container.querySelector('[data-testid="passive-selection"]')?.textContent, rows[136].id)
    assert.equal(reads.filter(path => path.includes('installationId=')).length, 1)
    assert.equal(reads.filter(path => path.includes('/runs?')).length, 1)
    assert.match(view.container.textContent!, /Runs/)
  })
})

test('the visible template owns Next while its passive parent observes the same canonical page', async () => {
  const reads: string[] = []
  const read = (async (path: string) => {
    reads.push(path)
    const next = new URL(path, 'https://fixture.test').searchParams.has('cursor')
    return { data: rows.slice(next ? 25 : 0, next ? 50 : 25),
      meta: { total: 137, hasMore: true, nextCursor: 'next', prevCursor: next ? 'previous' : null } }
  }) as ApiClient['getPage']
  await withColumn(read, <WorkflowTemplateColumn canEdit={false} isInstalling={false} template={template}
    onBack={() => {}} onEdit={() => {}} onInstall={() => {}} onSelectInstallation={() => {}} />, async view => {
    assert.equal(reads.length, 1)
    const next = view.container.querySelector<HTMLButtonElement>('button[aria-label="Next page"]')!
    await act(async () => next.click())
    for (let attempt = 0; attempt < 100 &&
      view.container.querySelector('[data-testid="passive-page"]')?.textContent !== rows[25].id; attempt++) {
      await view.settle()
    }
    assert.equal(view.container.querySelector('[data-testid="passive-page"]')?.textContent, rows[25].id)
    assert.equal(reads.length, 2, 'one canonical read per page; the covered parent never fetches')
    assert.ok(reads.every(path => new URL(path, 'https://fixture.test').searchParams.get('limit') === '25'))
  })
})

test('a fresh successful page after a cached exact refusal stays closed until canonical Retry', async () => {
  const reads: string[] = []
  let release: () => void = () => {}
  const freshPage = new Promise<void>(resolve => { release = resolve })
  const read = (async (path: string) => {
    reads.push(path)
    if (!path.includes('installationId=') && !path.includes('/runs?')) await freshPage
    return { data: path.includes('/runs?') ? [] : [rows[136]], meta: { total: 1, hasMore: false } }
  }) as ApiClient['getPage']
  await withColumn(read, <WorkflowInstallationColumn installationId={rows[136].id} workflowTemplateId={template.id}
    onBack={() => {}} onSelectRun={() => {}} templates={[template]} template={template} />, async view => {
    await act(async () => release())
    await view.settle()
    assert.match(view.container.textContent!, /Workflows could not be loaded/)
    assert.ok(!view.container.textContent!.includes('Runs'))
    assert.equal(reads.some(path => path.includes('installationId=')), false)
    assert.equal(reads.some(path => path.includes('/runs?')), false)
    const retry = Array.from(view.container.querySelectorAll('button')).find(button => button.textContent === 'Retry')!
    await act(async () => retry.click())
    for (let attempt = 0; attempt < 100 && !view.container.textContent!.includes('Runs'); attempt++) await view.settle()
    assert.match(view.container.textContent!, /Runs/)
    assert.equal(reads.filter(path => path.includes('installationId=')).length, 1)
  }, { cachedExactError: true })
})

test('an older cached page never bypasses a newer exact 403 and Retry can recover after access returns', async () => {
  const reads: string[] = []
  let restored = false
  const read = (async (path: string) => {
    reads.push(path)
    if (path.includes('installationId=') && !restored) {
      throw new ApiClientError('Access refused', 'POLICY_DENIED', 403)
    }
    return { data: path.includes('/runs?') ? [] : [rows[136]], meta: { total: 1, hasMore: false } }
  }) as ApiClient['getPage']
  await withColumn(read, <WorkflowInstallationColumn installationId={rows[136].id} workflowTemplateId={template.id}
    onBack={() => {}} onSelectRun={() => {}} templates={[template]} template={template} />, async view => {
    assert.match(view.container.textContent!, /Workflows could not be loaded/)
    assert.ok(!view.container.textContent!.includes('Runs'))
    assert.equal(reads.length, 0, 'a cached page does not trigger history while the exact refusal stands')
    const retry = () => Array.from(view.container.querySelectorAll('button')).find(button => button.textContent === 'Retry')!
    await act(async () => retry().click())
    await view.settle()
    assert.ok(!view.container.textContent!.includes('Runs'))
    restored = true
    await act(async () => retry().click())
    for (let attempt = 0; attempt < 100 && !view.container.textContent!.includes('Runs'); attempt++) await view.settle()
    assert.match(view.container.textContent!, /Runs/)
    assert.equal(reads.filter(path => path.includes('installationId=')).length, 2)
    assert.equal(reads.filter(path => path.includes('/runs?')).length, 1)
  }, { cachedExactError: true, cachedPage: true })
})
