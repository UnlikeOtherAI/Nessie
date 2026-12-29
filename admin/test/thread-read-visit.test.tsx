import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { useThreadReadMarker } from '../src/components/features/channels/workspace/useThreadReadMarker'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { installLoginRecoveryDom } from './support/login-recovery-dom'

type Pane = { thread: string; root?: string; latest: string }

const Reader = ({ thread, root, latest }: Pane) => {
  const messages = (root ? [root, latest] : [latest]).map(id => ({
    attachmentCount: 0, content: id, createdAt: '2026-12-27T10:00:00Z', id, role: 'user' as const, threadId: thread,
  }))
  useThreadReadMarker(thread, messages, true, root)
  return null
}

test('Back resumes the feed read, new messages preserve manual marks and refusals do not loop', async t => {
  const dom = new JSDOM('<main></main>', { url: 'https://nessie.test/' })
  const restore = installLoginRecoveryDom(dom)
  activateTeamContent({ apiOrigin: 'https://nessie.test', organizationId: 'org', teamId: 'team', userId: 'me' })
  const root = createRoot(dom.window.document.querySelector('main')!)
  const queries = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity, retry: false } },
  })
  t.after(async () => {
    await act(async () => root.unmount())
    queries.clear()
    retireTeamContent()
    restore()
    dom.window.close()
  })
  const writes: unknown[] = []
  const api = {
    post: async (path: string, body: unknown) => {
      writes.push([path, body])
      if (writes.length === 5) throw new Error('Refused')
    },
  } as unknown as ApiClient
  const show = async (pane: Pane) => act(async () => {
    root.render(
      <QueryClientProvider client={queries}>
        <ApiClientProvider client={api}><Reader {...pane} /></ApiClientProvider>
      </QueryClientProvider>,
    )
  })
  const feed = { thread: 'room', latest: 'post-1' }
  await show(feed)
  await show({ ...feed, root: 'other', latest: 'reply-1' })
  await show({ ...feed, root: 'other', latest: 'reply-2' })
  await show(feed)
  await show({ ...feed, latest: 'post-2' })
  const sibling = { thread: 'sibling', latest: 'post-3' }
  await show(sibling)
  await show(sibling)
  await show({ ...sibling, latest: 'post-4' })
  const roomRead = '/api/v1/messaging/threads/room/read'
  const siblingRead = '/api/v1/messaging/threads/sibling/read'
  assert.deepEqual(writes, [
    [roomRead, {}],
    [roomRead, { rootMessageId: 'other', lastReadMessageId: 'reply-1' }],
    [roomRead, { rootMessageId: 'other', lastReadMessageId: 'reply-2', preserveUnreadMarks: true }],
    [roomRead, { preserveUnreadMarks: true }],
    [siblingRead, {}],
    [siblingRead, { preserveUnreadMarks: true }],
  ])
})
