import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

import { useChannelMessageActions } from '../src/components/features/channels/useChannelMessageActions'
import { installLoginRecoveryDom } from './support/login-recovery-dom'

test('submitting an unmodified channel message edit closes the editor without sending PATCH', async (t) => {
  const dom = new JSDOM('<main></main>', { url: 'https://nessie.test/' })
  const restore = installLoginRecoveryDom(dom)
  const host = dom.window.document.querySelector('main')!
  const root = createRoot(host)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity, retry: false } },
  })
  t.after(async () => {
    await act(async () => root.unmount())
    queryClient.clear()
    restore()
    dom.window.close()
  })

  const patches: Array<{ path: string; body: unknown }> = []
  const api = {
    patch: async (path: string, body: unknown) => {
      patches.push({ body, path })
      return { content: (body as { content: string }).content, editedAt: new Date().toISOString(), id: 'msg-1' }
    },
  } as unknown as ApiClient

  let actions!: ReturnType<typeof useChannelMessageActions>
  const Harness = () => {
    actions = useChannelMessageActions('thread-1')
    return <span data-editing={actions.editingMessageId ?? ''} />
  }

  await act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <ApiClientProvider client={api}>
          <Harness />
        </ApiClientProvider>
      </QueryClientProvider>,
    )
  })

  // Unmodified submit: closes editor without firing PATCH.
  await act(async () => {
    actions.startEdit('msg-1', 'Original text')
  })
  assert.equal(actions.editingMessageId, 'msg-1')
  assert.equal(actions.editingContent, 'Original text')

  await act(async () => {
    await actions.submitEdit('msg-1')
  })
  assert.equal(actions.editingMessageId, null)
  assert.equal(patches.length, 0)

  // Whitespace-only difference that trims back to the original text: still no PATCH.
  await act(async () => {
    actions.startEdit('msg-1', 'Original text')
  })
  await act(async () => {
    actions.changeEditingContent('  Original text  ')
  })
  await act(async () => {
    await actions.submitEdit('msg-1')
  })
  assert.equal(actions.editingMessageId, null)
  assert.equal(patches.length, 0)

  // Real edit: fires PATCH with trimmed content and closes editor.
  await act(async () => {
    actions.startEdit('msg-1', 'Original text')
  })
  await act(async () => {
    actions.changeEditingContent('Updated text')
  })
  await act(async () => {
    await actions.submitEdit('msg-1')
  })
  assert.equal(actions.editingMessageId, null)
  assert.deepEqual(patches, [{
    body: { content: 'Updated text' },
    path: '/api/v1/messaging/threads/thread-1/messages/msg-1',
  }])
})
