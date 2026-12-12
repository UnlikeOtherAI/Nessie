import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import { installLoginRecoveryDom } from './support/login-recovery-dom.js'

test('ticket triage retains a stale choice, saves after review, and retries a shortlist by reference', async () => {
  const dom = new JSDOM('<main></main>', { url: 'https://nessie.test/', pretendToBeVisual: true })
  const restore = installLoginRecoveryDom(dom)
  const React = await import('react')
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const { ApiClientProvider, ApiClientError } = await import('@nessie/client-core')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { activateTeamContent, retireTeamContent } = await import('../src/lib/team-content-context')
  const { TaskListPresentation } = await import('../src/components/features/channels/TaskListPresentation')
  const container = dom.window.document.querySelector('main')!
  const root = createRoot(container)
  const qc = new QueryClient({ defaultOptions: {
    queries: { gcTime: Infinity, retry: false }, mutations: { gcTime: Infinity, retry: false },
  } })
  activateTeamContent({ apiOrigin: dom.window.location.origin, teamId: randomUUID(),
    organizationId: randomUUID(), userId: randomUUID() })
  const record = { id: randomUUID(), title: 'Review invoice', priority: 'medium', viewerCanSetPriority: true,
    status: 'review', updatedAt: '2026-11-01T00:00:00.000Z' }
  const other = { ...record, id: randomUUID(), title: 'Fix login', viewerCanSetPriority: false }
  const messageId = randomUUID()
  const threadId = randomUUID()
  const rows = [record, other]
  const edits: unknown[] = []
  type SentMessage = { clientMessageId: string; content: string; rootMessageId: string;
    ticketReference: { action: string; messageId: string; taskIds: string[] } }
  const messages: SentMessage[] = []
  let workGate: { viewerCanPost: boolean; messageOutcome: string } | null = null
  const client = {
    get: async (path: string) => {
      if (path === '/api/v1/tasks/projects') return []
      if (path === `/api/v1/tasks/threads/${threadId}/ticket-work`) return workGate
      assert.ok(path.startsWith('/api/v1/tasks?ids='))
      const ids = new URL(path, dom.window.location.origin).searchParams.get('ids')!.split(',')
      return rows.filter(row => ids.includes(row.id)).map(row => ({ ...row }))
    },
    post: async (path: string, body: SentMessage & { priority: string; expectedRevision: string }) => {
      if (path === `/api/v1/messaging/threads/${threadId}/messages`) {
        messages.push(body)
        if (messages.length === 1) throw new Error('Response lost')
        return { message: { id: messageId, threadId } }
      }
      assert.equal(path, `/api/v1/tasks/${record.id}/priority`)
      edits.push(body)
      if (edits.length === 1) throw new Error('Priority save unavailable')
      if (edits.length === 2) {
        record.priority = 'low'
        record.updatedAt = '2026-11-02T00:00:00.000Z'
        throw new ApiClientError('Ticket changed', 'TASK_REVISION_CHANGED', 409)
      }
      record.priority = body.priority
      return { id: record.id, priority: record.priority, updatedAt: record.updatedAt }
    },
  }
  const render = async (key: number, readOnly = false, projectedReceipt = false) => {
    await act(async () => root.render(h(QueryClientProvider, { client: qc },
      h(ApiClientProvider, { client: client as never },
      h(TaskListPresentation, { key, messageId, threadId, readOnly, projectedReceipt, metadata: {
        taskListPresentation: { schemaVersion: 1, taskIds: rows.map(row => row.id) },
      } })))))
  }
  const waitFor = async (predicate: () => boolean) => {
    for (let n = 0; n < 100 && !predicate(); n++) await act(() => new Promise<void>(resolve => setTimeout(resolve, 5)))
    assert.ok(predicate(), container.textContent ?? '')
  }
  const button = (text: string) => Array.from(container.querySelectorAll('button')).find(item => item.textContent === text)
  const click = async (text: string) => {
    const target = button(text)
    assert.ok(target, text)
    await act(async () => target.click())
  }
  try {
    await render(0)
    await waitFor(() => !!container.querySelector('[data-kanban-card]'))
    await click('Compare tickets')
    const priority = container.querySelector<HTMLSelectElement>('select[aria-label="Priority for Review invoice"]')!
    assert.ok(priority)
    assert.equal(container.querySelector('select[aria-label="Priority for Fix login"]'), null)
    await act(async () => {
      priority.value = 'urgent'
      priority.dispatchEvent(new dom.window.Event('change', { bubbles: true }))
    })
    await click('Save')
    await waitFor(() => container.querySelector('[role="alert"]')?.textContent === 'Couldn’t save the priority. Try again.')
    assert.equal(priority.value, 'urgent')
    await click('Save')
    await waitFor(() => !!button('Apply to updated ticket'))
    assert.equal(priority.value, 'urgent')
    assert.match(container.textContent!, /Current priority is Low. Your choice is Urgent/)
    await click('Apply to updated ticket')
    await waitFor(() => !button('Apply to updated ticket'))
    assert.deepEqual(edits, [
      { priority: 'urgent', expectedRevision: '2026-11-01T00:00:00.000Z', expectedPriority: 'medium' },
      { priority: 'urgent', expectedRevision: '2026-11-01T00:00:00.000Z', expectedPriority: 'medium' },
      { priority: 'urgent', expectedRevision: '2026-11-02T00:00:00.000Z', expectedPriority: 'low' },
    ])
    await act(async () => container.querySelector<HTMLInputElement>('input[aria-label="Shortlist Review invoice"]')!.click())
    rows.reverse()
    await render(1)
    await waitFor(() => !!button('Send shortlist'))
    assert.equal(messages.length, 0)
    await click('Send shortlist')
    await waitFor(() => !!container.querySelector('[role="alert"]'))
    await click('Send shortlist')
    await waitFor(() => !!button('Sent'))
    assert.equal(messages.length, 2)
    assert.deepEqual(messages[0], messages[1])
    assert.equal(messages[1]!.rootMessageId, messageId)
    assert.deepEqual(messages[1]!.ticketReference, { action: 'send', messageId, taskIds: [record.id] })
    assert.equal(messages[1]!.content, `My shortlist: ${record.id}`)
    await click('Explain priority')
    await waitFor(() => messages.length === 3)
    assert.deepEqual(messages[2]!.ticketReference, { action: 'explain', messageId, taskIds: [other.id] })
    assert.equal(messages[2]!.rootMessageId, messageId)
    assert.equal(messages[2]!.content, `Why does ticket ${other.id} have this priority?`)
    workGate = { viewerCanPost: true, messageOutcome: 'work_ended' }
    await act(async () => { await qc.invalidateQueries() })
    await waitFor(() => !button('Explain priority'))
    assert.equal(button('Send shortlist'), undefined)
    assert.ok(container.querySelector('select[aria-label="Priority for Review invoice"]'))
    assert.ok(container.querySelector('input[aria-label="Shortlist Review invoice"]'))
    assert.ok(container.querySelector('[data-kanban-card]'))
    await render(2, true)
    await waitFor(() => !!container.querySelector('[data-kanban-card]'))
    assert.equal(button('Explain priority'), undefined)
    assert.ok(container.querySelector('select[aria-label="Priority for Review invoice"]'))
    await render(3, false, true)
    await waitFor(() => !!button('Compare tickets'))
    await click('Compare tickets')
    assert.equal(button('Explain priority'), undefined)
    assert.equal(container.querySelector('select[aria-label="Priority for Review invoice"]'), null)
  } finally {
    await act(async () => root.unmount())
    retireTeamContent()
    qc.clear()
    restore()
    dom.window.close()
  }
})
