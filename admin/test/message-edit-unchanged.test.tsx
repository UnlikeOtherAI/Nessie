import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import { act, isValidElement } from 'react'
import { createRoot } from 'react-dom/client'

import { useChannelMessageActions } from '../src/components/features/channels/useChannelMessageActions'
import { threadKeys } from '../src/facades/threads/keys'
import { activateTeamContent, retireTeamContent } from '../src/lib/team-content-context'
import { installLoginRecoveryDom } from './support/login-recovery-dom'

const setup = async (t: TestContext, beforeSave: () => Promise<void> = async () => {}) => {
  const dom = new JSDOM('<main></main>', { url: 'https://nessie.test/' })
  const restore = installLoginRecoveryDom(dom)
  activateTeamContent({ apiOrigin: 'https://nessie.test', organizationId: 'org', teamId: 'team', userId: 'me' })
  const host = dom.window.document.querySelector('main')!
  const root = createRoot(host)
  const queryClient = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity, retry: false } },
  })
  t.after(async () => {
    await act(async () => root.unmount())
    queryClient.clear()
    retireTeamContent()
    restore()
    dom.window.close()
  })

  const patches: Array<{ path: string; body: unknown }> = []
  const mutations: string[] = []
  const api = {
    delete: async (path: string) => { mutations.push(path); return {} },
    post: async (path: string) => { mutations.push(path); return { ok: true } },
    patch: async (path: string, body: unknown) => {
      patches.push({ body, path })
      await beforeSave()
      return { content: (body as { content: string }).content, editedAt: new Date().toISOString(), id: 'msg-1' }
    },
  } as unknown as ApiClient

  let actions!: ReturnType<typeof useChannelMessageActions>
  const Harness = ({ thread, surface }: { thread?: string; surface?: string }) => {
    actions = useChannelMessageActions(thread, surface)
    return <span data-editing={actions.editingMessageId ?? ''} />
  }

  const showThread = async (thread?: string, surface?: string) => act(async () => {
    root.render(
      <QueryClientProvider client={queryClient}>
        <ApiClientProvider client={api}>
          <Harness thread={thread} surface={surface} />
        </ApiClientProvider>
      </QueryClientProvider>,
    )
  })
  await showThread('thread-1')
  const confirmation = () => {
    const dialog = actions.deleteConfirm
    assert.ok(isValidElement<{ open: boolean; onConfirm: () => void; onCancel: () => void }>(dialog))
    return dialog.props
  }
  return { actions: () => actions, confirmation, mutations, patches, queryClient, showThread }
}

test('revoking posting retires captured message controls without erasing the edit', async (t) => {
  const { actions, confirmation, mutations, patches, showThread } = await setup(t)
  await act(async () => actions().startEdit('msg-1', 'Original'))
  await act(async () => actions().changeEditingContent('  Unsent rewrite  '))
  await act(async () => actions().confirmDelete('msg-2'))
  const old = actions()
  const pending = confirmation()
  assert.equal(pending.open, true)
  await showThread(undefined)
  assert.equal(confirmation().open, false)
  assert.equal(actions().editingMessageId, null)
  await act(async () => {
    pending.onConfirm()
    old.addReaction('msg-2', '👍')
    actions().startEdit('msg-2', 'Read only')
  })
  assert.equal(actions().editingMessageId, null)
  await showThread('thread-1')
  await act(async () => actions().startEdit('msg-1', 'Original'))
  await act(async () => {
    await old.submitEdit('msg-1')
    pending.onConfirm()
  })
  assert.equal(actions().editingContent, '  Unsent rewrite  ')
  assert.deepEqual(mutations, [])
  assert.deepEqual(patches, [])
})

test('a confirmation cannot follow another agent in the same conversation drawer', async (t) => {
  const { actions, confirmation, mutations, showThread } = await setup(t)
  await showThread('thread-1', 'first-agent')
  await act(async () => actions().confirmDelete('old-reply'))
  const pending = confirmation()
  await showThread('thread-1', 'second-agent')
  assert.equal(confirmation().open, false)
  await act(async () => actions().confirmDelete('new-reply'))
  const cancelled = confirmation()
  await act(async () => cancelled.onCancel())
  await act(async () => actions().confirmDelete('new-reply'))
  await act(async () => pending.onConfirm())
  await act(async () => cancelled.onConfirm())
  assert.equal(confirmation().open, true)
  const current = confirmation()
  await act(async () => {
    current.onConfirm()
    current.onConfirm()
  })
  assert.deepEqual(mutations, ['/api/v1/messaging/threads/thread-1/messages/new-reply'])
})

test('submitting an unmodified channel message edit closes the editor without sending PATCH', async (t) => {
  const { actions, patches } = await setup(t)

  // Unmodified submit: closes editor without firing PATCH.
  await act(async () => {
    actions().startEdit('msg-1', 'Original text')
  })
  assert.equal(actions().editingMessageId, 'msg-1')
  assert.equal(actions().editingContent, 'Original text')

  await act(async () => {
    await actions().submitEdit('msg-1')
  })
  assert.equal(actions().editingMessageId, null)
  assert.equal(patches.length, 0)

  // Whitespace-only difference that trims back to the original text: still no PATCH.
  await act(async () => {
    actions().startEdit('msg-1', 'Original text')
  })
  await act(async () => {
    actions().changeEditingContent('  Original text  ')
  })
  await act(async () => {
    await actions().submitEdit('msg-1')
  })
  assert.equal(actions().editingMessageId, null)
  assert.equal(patches.length, 0)

  // Real edit: fires PATCH with trimmed content and closes editor.
  await act(async () => {
    actions().startEdit('msg-1', 'Original text')
  })
  await act(async () => {
    actions().changeEditingContent('Updated text')
  })
  await act(async () => {
    await actions().submitEdit('msg-1')
  })
  assert.equal(actions().editingMessageId, null)
  assert.deepEqual(patches, [{
    body: { content: 'Updated text' },
    path: '/api/v1/messaging/threads/thread-1/messages/msg-1',
  }])
})

const pendingEdit = async (t: TestContext) => {
  let release!: () => void
  let started!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const sent = new Promise<void>((resolve) => { started = resolve })
  const fixture = await setup(t, () => { started(); return gate })
  const { actions } = fixture
  await act(async () => actions().startEdit('msg-1', 'Original'))
  await act(async () => actions().changeEditingContent('Submitted'))
  let save!: Promise<void>
  await act(async () => {
    save = actions().submitEdit('msg-1')
    await sent
  })
  return { ...fixture, finish: async () => act(async () => { release(); await save }) }
}

test('a late edit refreshes its own thread and leaves the selected conversation’s draft alone', async (t) => {
  const { actions, finish, queryClient, showThread } = await pendingEdit(t)
  for (const thread of ['thread-1', 'thread-2']) queryClient.setQueryData(threadKeys.messages(thread), [])
  await showThread('thread-2')
  await act(async () => actions().startEdit('msg-2', 'Second'))
  await act(async () => actions().changeEditingContent('Still writing'))
  await finish()
  assert.equal(actions().editingMessageId, 'msg-2')
  assert.equal(actions().editingContent, 'Still writing')
  assert.equal(queryClient.getQueryState(threadKeys.messages('thread-1'))?.isInvalidated, true)
  assert.equal(queryClient.getQueryState(threadKeys.messages('thread-2'))?.isInvalidated, false)
  await showThread('thread-1')
  await act(async () => actions().startEdit('msg-1', 'Updated later'))
  assert.equal(actions().editingContent, 'Updated later', 'no stale submitted draft')
  await showThread('thread-2')
  await act(async () => actions().startEdit('msg-2', 'Second'))
  assert.equal(actions().editingContent, 'Still writing')
})

test('typing after Save keeps the editor open against the newly saved baseline', async (t) => {
  const { actions, finish, patches } = await pendingEdit(t)
  await act(async () => actions().changeEditingContent('Original'))
  await finish()
  assert.equal(actions().editingMessageId, 'msg-1')
  assert.equal(actions().editingContent, 'Original')
  await act(async () => actions().submitEdit('msg-1'))
  assert.deepEqual(patches.map(({ body }) => body), [{ content: 'Submitted' }, { content: 'Original' }])
})

test('a refused message edit keeps its exact text and can be submitted again', async (t) => {
  let refuse = true
  const { actions, patches } = await setup(t, async () => {
    if (refuse) throw new Error('Temporary refusal')
  })
  await act(async () => actions().startEdit('msg-1', 'Original'))
  await act(async () => actions().changeEditingContent('  Corrected  '))
  await act(async () => actions().submitEdit('msg-1'))
  assert.equal(actions().editingMessageId, 'msg-1')
  assert.equal(actions().editingContent, '  Corrected  ')
  refuse = false
  await act(async () => actions().submitEdit('msg-1'))
  assert.equal(patches.length, 2)
  assert.equal(actions().editingMessageId, null)
})
