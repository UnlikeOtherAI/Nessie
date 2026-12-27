import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { installLoginRecoveryDom } from './support/login-recovery-dom.js'

// The agent's "started work" acknowledgement in a person's conversation with
// it (docs/standards/ticket-work.md → "Started-work acknowledgement"): the
// message carries only ids, and the card reads the ticket and its work for
// the viewer now.

const render = async (input: {
  metadata: Record<string, unknown> | undefined
  tasks: Array<Record<string, unknown>>
  work: Record<string, unknown>
}) => {
  const dom = new JSDOM('<main></main>', { url: 'https://nessie.test/', pretendToBeVisual: true })
  const restore = installLoginRecoveryDom(dom)
  const React = await import('react')
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const { MemoryRouter } = await import('react-router-dom')
  const { AuthSessionContext } = await import('../src/providers/auth-session-context')
  const { ApiClientProvider } = await import('@nessie/client-core')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { TicketWorkStartedCard } = await import('../src/components/features/channels/TicketWorkStartedCard')
  const container = dom.window.document.querySelector('main')!
  const root = createRoot(container)
  const reads: string[] = []
  const client = {
    get: async (path: string) => {
      reads.push(path)
      if (path.startsWith('/api/v1/tasks?ids=')) return input.tasks
      if (/^\/api\/v1\/tasks\/[^/]+\/work$/.test(path)) return input.work
      if (path === '/api/v1/identity/users') return []
      if (path.endsWith('/activity?timeline=1')) return {
        end: 'history', next: null, more: false, retention: { kind: 'with_thing' },
        entries: ['New finding', 'First check'].map((comment, i) => ({
          id: randomUUID(), kind: 'comment_added', comment,
          actor: { kind: 'agent', agentId: randomUUID(), name: i === 0 ? 'CTO' : 'QA' },
          at: new Date(1790000000000 - i * 1000).toISOString(), from: null, to: null, added: [], removed: [],
        })),
      }
      throw new Error(`Unexpected read ${path}`)
    },
  }
  const queryClient = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retry: false } } })
  await act(async () => root.render(h(MemoryRouter, null, h(QueryClientProvider, { client: queryClient },
    h(AuthSessionContext.Provider, { value: { token: null } as never },
      h(ApiClientProvider, { client: client as never }, h(TicketWorkStartedCard, { metadata: input.metadata })))))))
  const waitFor = async (predicate: () => boolean) => {
    for (let n = 0; n < 100 && !predicate(); n++) await act(() => new Promise<void>(resolve => setTimeout(resolve, 5)))
    assert.ok(predicate(), container.textContent ?? '')
  }
  const close = async () => {
    await act(async () => root.unmount())
    queryClient.clear()
    restore()
  }
  return { act, container, reads, waitFor, close }
}

const workRecord = (workId: string, status: string, thread: { id: string; channelId: string } | null) => ({
  goalEnabled: false, id: workId, triggerId: randomUUID(), agent: { id: randomUUID(), name: 'CTO' }, status,
  stateReason: null, startedAt: '2026-12-02T09:00:00.000Z', startedByName: 'Ondrej', endedAt: null,
  lastWakeAt: null, lastWakeReason: 'pickup', wakeCount: 1, wakeLimit: null, thread, pendingReminder: null,
  awaitingAnswerAt: null,
})

test('the card shows the ticket as the board line, its work status and the way into its work thread', async () => {
  const workId = randomUUID()
  const taskId = randomUUID()
  const thread = { id: randomUUID(), channelId: randomUUID() }
  const view = await render({
    metadata: { ticketWorkStarted: { schemaVersion: 1, workId, taskId } },
    tasks: [{ id: taskId, title: 'Fix login redirect', priority: 'medium', status: 'in_progress',
      updatedAt: '2026-12-02T09:00:00.000Z' }],
    work: { records: [workRecord(randomUUID(), 'done', null), workRecord(workId, 'active', thread)],
      lastSkip: null, history: [], viewerCanEditBoard: true },
  })
  try {
    await view.waitFor(() => !!view.container.querySelector(`[data-kanban-card="${taskId}"]`)
      && !!view.container.querySelector('[data-work-status]'))
    const card = view.container.querySelector('[data-testid="ticket-work-started-card"]')!
    assert.equal(card.querySelector('strong')?.textContent, 'Ticket')
    const line = card.querySelector(`[data-kanban-card="${taskId}"]`)!
    assert.equal(line.getAttribute('role'), 'button')
    assert.match(line.textContent ?? '', /Fix login redirect/)
    // Only this acknowledgement's work, not the ticket's other record.
    assert.equal(card.querySelector('[data-work-status]')?.getAttribute('data-work-status'), 'active')
    assert.match(card.textContent ?? '', /Status: working/)
    const link = card.querySelector('a')!
    assert.equal(link.textContent, 'Open the work thread')
    assert.equal(link.getAttribute('href'), `/channels/${thread.channelId}/threads/${thread.id}`)
    assert.deepEqual(view.reads.sort(), [`/api/v1/tasks/${taskId}/work`, `/api/v1/tasks?ids=${taskId}`])
  } finally {
    await view.close()
  }
})

test('a ticket the viewer cannot see has no row, and work the read no longer lists shows no status', async () => {
  const taskId = randomUUID()
  const view = await render({
    metadata: { ticketWorkStarted: { schemaVersion: 1, workId: randomUUID(), taskId } },
    tasks: [],
    work: { records: [], lastSkip: null, history: [], viewerCanEditBoard: false },
  })
  try {
    await view.waitFor(() => /isn’t available to you/.test(view.container.textContent ?? ''))
    assert.equal(view.container.querySelector('[data-kanban-card]'), null)
    assert.equal(view.container.querySelector('[data-work-status]'), null)
    assert.equal(view.container.querySelector('a'), null)
  } finally {
    await view.close()
  }
})

test('a message without a valid pointer draws nothing and reads nothing', async () => {
  const view = await render({
    metadata: { ticketWorkStarted: { schemaVersion: 1, workId: randomUUID() } },
    tasks: [], work: { records: [], lastSkip: null, history: [], viewerCanEditBoard: false },
  })
  try {
    assert.equal(view.container.innerHTML, '')
    assert.deepEqual(view.reads, [])
  } finally {
    await view.close()
  }
})

test('a progress card reads its newest-first timeline only while expanded', async () => {
  const taskId = randomUUID()
  const view = await render({ metadata: { ticketWorkStarted: { schemaVersion: 2, taskId } },
    tasks: [{ id: taskId, title: 'Fix login redirect', status: 'in_progress', priority: 'medium' }], work: {} })
  try {
    const toggle = () => view.container.querySelector<HTMLButtonElement>('button[aria-expanded]')!
    await view.waitFor(() => !!toggle())
    assert.ok(!toggle().classList.contains('admin-button'))
    assert.equal(toggle().getAttribute('aria-expanded'), 'false')
    assert.deepEqual(view.reads, ['/api/v1/tasks?ids=' + taskId])
    await view.act(async () => toggle().click())
    await view.waitFor(() => view.container.querySelectorAll('[data-activity-kind]').length === 2)
    assert.equal(toggle().getAttribute('aria-expanded'), 'true')
    const entries = [...view.container.querySelectorAll('[data-activity-kind]')]
    assert.match(entries[0]!.textContent!, /CTO added a comment/)
    assert.match(entries[1]!.textContent!, /QA added a comment/)
    assert.match(entries[0]!.textContent!, /New finding/)
    assert.match(entries[1]!.textContent!, /First check/)
    await view.act(async () => toggle().click())
    assert.equal(view.container.querySelector('[data-testid="activity-group"]'), null)
    assert.equal(view.container.querySelector('a'), null)
  } finally {
    await view.close()
  }
})
