import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { createRoot } from 'react-dom/client'

test('the actual confirmation query renders null people without changing groups, IDs or reminder actions',
  () => confirmationPeople(false))
test('confirmation refetch refusals hide cached people and reminder actions until Retry succeeds',
  () => confirmationPeople(true))

async function confirmationPeople(refusals: boolean) {
  const dom = new JSDOM('<div id="app"></div>', { url: 'https://nessie.example.test' })
  const names = ['window', 'document', 'React', 'IS_REACT_ACT_ENVIRONMENT'] as const
  const saved = new Map(names.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, React,
    IS_REACT_ACT_ENVIRONMENT: true })
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { ApiClientProvider } = await import('@nessie/client-core')
  const { AnnouncementConfirmationControl } = await import('../src/components/features/channels/AnnouncementConfirmationControl.js')
  const client = new QueryClient({ defaultOptions: {
    queries: { retry: false, gcTime: Infinity }, mutations: { gcTime: Infinity },
  } })
  const messageId = '84000000-0000-4000-8000-000000000001'
  const statusKey = ['announcement-confirmation', messageId, 'status'] as const
  const person = (id: string, displayName: string | null) => ({ id, displayName, seenAt: null as string | null,
    acknowledgedAt: null as string | null, reminderSent: false, reminderPending: false, reminderError: null })
  const data = { canRemind: true,
    acknowledged: [{ ...person('subject-a', 'Žofie Černá 🍵'), acknowledgedAt: '2026-10-15T09:00:00Z' }],
    seen: [{ ...person('subject-b', '李明'), seenAt: '2026-10-15T09:01:00Z', reminderSent: true }],
    unseen: [person('subject-c', 'Local name')],
  }
  const writes: Array<{ path: string; body: unknown }> = []
  let failure: number | null = null
  const api = { get: async () => {
    if (failure) throw new Error(`HTTP ${failure}`)
    return structuredClone(data)
  }, post: async (path: string, body: unknown) => {
    writes.push({ path, body }); data.unseen[0]!.reminderPending = true; return { queued: 1 }
  } } as unknown as import('@nessie/client-core').ApiClient
  const root = createRoot(dom.window.document.getElementById('app')!)
  const flush = () => new Promise<void>((done) => setTimeout(done, 20))
  const button = (text: string) => {
    const result = [...dom.window.document.querySelectorAll('button')].find((item) => item.textContent === text)
    assert.ok(result, text)
    return result
  }
  try {
    await React.act(async () => { root.render(<QueryClientProvider client={client}><ApiClientProvider client={api}>
      <AnnouncementConfirmationControl messageId={messageId} isAuthor canViewStatus />
    </ApiClientProvider></QueryClientProvider>); await flush() })
    await React.act(async () => { button('View confirmations').click(); await flush() })
    const before = structuredClone(data)
    assert.deepEqual([...dom.window.document.querySelectorAll('h4')].map((item) => item.textContent),
      ['Acknowledged (1)', 'Seen, awaiting confirmation (1)', 'Not seen (1)'])
    assert(dom.window.document.body.textContent?.includes('Reminders: 1 sent 0 failed 0 pending'))
    if (refusals) for (const code of [403, 503]) {
      failure = code
      await React.act(async () => { await client.invalidateQueries({ queryKey: statusKey }); await flush() })
      assert.equal(dom.window.document.querySelectorAll('li, h4').length, 0)
      assert(!dom.window.document.body.textContent?.includes('Žofie Černá 🍵'))
      assert(!dom.window.document.body.textContent?.includes('Remind unconfirmed'))
      assert.deepEqual(client.getQueryData(statusKey), before)
      assert.deepEqual(writes, [])
      failure = null
      await React.act(async () => { button('Retry').click(); await flush() })
      assert.equal(dom.window.document.querySelectorAll('li').length, 3)
      assert(dom.window.document.body.textContent?.includes('Žofie Černá 🍵'))
    }
    for (const group of [data.acknowledged, data.seen, data.unseen]) for (const entry of group) entry.displayName = null
    await React.act(async () => { await client.invalidateQueries({ queryKey: statusKey }); await flush() })
    const rows = [...dom.window.document.querySelectorAll('li')].map((item) => item.textContent)
    assert.equal(rows.length, 3)
    assert(rows.every((text) => text?.includes('Unknown user')))
    assert(!dom.window.document.body.textContent?.includes('Žofie Černá 🍵'))
    assert.deepEqual(client.getQueryData(statusKey), { ...before,
      acknowledged: before.acknowledged.map((entry) => ({ ...entry, displayName: null })),
      seen: before.seen.map((entry) => ({ ...entry, displayName: null })),
      unseen: before.unseen.map((entry) => ({ ...entry, displayName: null })),
    })
    await React.act(async () => { button('Remind unconfirmed').click(); await flush() })
    assert.deepEqual(writes, [{ path: `/api/v1/messaging/messages/${messageId}/remind-unconfirmed`, body: {} }])
    assert(dom.window.document.body.textContent?.includes('Reminders queued for eligible people.'))
    assert(dom.window.document.body.textContent?.includes('Reminders: 1 sent 0 failed 1 pending'))
    assert(![...dom.window.document.querySelectorAll('button')].some((item) => item.textContent === 'Remind unconfirmed'))
    await React.act(async () => { button('Hide confirmations').click(); await flush() })
    await React.act(async () => { button('View confirmations').click(); await flush() })
    assert(!dom.window.document.body.textContent?.includes('Reminders queued for eligible people.'))
    assert(dom.window.document.body.textContent?.includes('Reminders: 1 sent 0 failed 1 pending'))
  } finally {
    await React.act(async () => root.unmount())
    client.clear(); dom.window.close()
    for (const name of names) {
      const descriptor = saved.get(name)
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else Reflect.deleteProperty(globalThis, name)
    }
  }
}
