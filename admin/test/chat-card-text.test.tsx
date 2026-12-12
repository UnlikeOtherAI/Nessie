import assert from 'node:assert/strict'
import test from 'node:test'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { CardTextFallback } from '../src/components/features/channels/CardTextFallback'
import type { ThreadMessageRecord } from '../src/lib/api-client'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { installLoginRecoveryDom } from './support/login-recovery-dom'

const identity = { apiOrigin: 'https://nessie.test', userId: 'person', organizationId: 'org', teamId: 'first' }
const message: ThreadMessageRecord = {
  id: '00000001-0000-4000-8000-000000000401',
  threadId: '00000001-0000-4000-8000-000000000301',
  role: 'assistant', content: '', createdAt: '2026-12-02T00:00:00Z',
}
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 10))

test('card text deduplicates visible rows and clears across message revisions and team admission', async () => {
  const dom = new JSDOM('<main></main>', { url: identity.apiOrigin, pretendToBeVisual: true })
  const restore = installLoginRecoveryDom(dom)
  const container = dom.window.document.body
  const root = createRoot(container)
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
  const calls: {
    path: string; body: unknown; signal?: AbortSignal; reply: (value: { text: string | null }) => void
  }[] = []
  const api = {
    post(path: string, body: unknown, _headers: unknown, _schema: unknown, options: { signal?: AbortSignal }) {
      return new Promise(resolve => calls.push({ path, body, signal: options.signal, reply: resolve }))
    },
  } as ApiClient
  const render = async (row: ThreadMessageRecord, repeated = false) => {
    await act(async () => root.render(
      <QueryClientProvider client={client}><ApiClientProvider client={api}>
        <CardTextFallback message={row}>{row.content || null}</CardTextFallback>
        {repeated && <CardTextFallback message={row}>{row.content || null}</CardTextFallback>}
      </ApiClientProvider></QueryClientProvider>,
    ))
    await act(settle)
  }
  try {
    activateTeamContent(identity)
    await render({ ...message, content: 'Original reply.' }, true)
    assert.equal(calls.length, 1)
    assert.equal(calls[0]?.path, `/api/v1/messaging/threads/${message.threadId}/messages/${message.id}/card-text`)
    assert.match(JSON.stringify(calls[0]?.body), /^\{"locale":"en(?:-GB)?"\}$/)
    assert.match(container.textContent ?? '', /Original reply\./)
    const text = 'Demo delivery moved to Friday.\nNo action is needed.'
    await act(async () => { calls[0]?.reply({ text }); await settle() })
    assert.equal(container.querySelector('p')?.textContent, text)
    assert.equal(container.querySelector('p a, p button'), null)
    assert.doesNotMatch(container.textContent ?? '', /Original reply\./)

    const edited = { ...message, editedAt: '2026-12-02T00:01:00Z' }
    await render(edited)
    assert.equal(calls.length, 2)
    assert.doesNotMatch(container.textContent ?? '', /Demo delivery/)
    assert.equal(container.textContent, 'This card is unavailable.')

    await act(async () => { calls[1]?.reply({ text: null }); await settle() })
    const unmountRow = () => act(async () => root.render(null))
    await unmountRow()
    await render(edited)
    assert.equal(calls.length, 2, 'a fresh miss is reused on revisit')
    await unmountRow()
    const missed = client.getQueryCache().getAll()
      .find(query => (query.state.data as { text?: unknown })?.text === null)
    assert.ok(missed)
    client.setQueryData(missed.queryKey, { text: null }, { updatedAt: Date.now() - 30_001 })
    await render(edited)
    assert.equal(calls.length, 3, 'an expired miss can recover on revisit')
    await act(async () => { retireTeamContent(); await settle() })
    assert.equal(calls[2]?.signal?.aborted, true)
    await act(async () => { calls[2]?.reply({ text: 'Previous team only.' }); await settle() })
    assert.doesNotMatch(container.textContent ?? '', /Previous team only/)
  } finally {
    await act(async () => root.unmount())
    client.clear()
    retireTeamContent()
    restore()
    dom.window.close()
  }
})

test('a refusal keeps the original message and does not retry', async () => {
  const dom = new JSDOM('<main></main>', { url: identity.apiOrigin, pretendToBeVisual: true })
  const restore = installLoginRecoveryDom(dom)
  const root = createRoot(dom.window.document.body)
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity, retryDelay: 0 } } })
  let attempts = 0
  const api = { post: async () => {
    attempts += 1
    throw new ApiClientError('Forbidden', 'FORBIDDEN', 403)
  } } as unknown as ApiClient
  try {
    activateTeamContent(identity)
    await act(async () => root.render(<QueryClientProvider client={client}><ApiClientProvider client={api}>
      <CardTextFallback message={message}>Original reply.</CardTextFallback>
    </ApiClientProvider></QueryClientProvider>))
    await act(settle)
    assert.equal(dom.window.document.body.textContent, 'Original reply.')
    assert.equal(attempts, 1)
  } finally {
    await act(async () => root.unmount())
    client.clear()
    retireTeamContent()
    restore()
    dom.window.close()
  }
})
