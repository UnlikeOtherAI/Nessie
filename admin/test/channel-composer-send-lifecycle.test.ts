import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import type { ApiClient } from '@nessie/client-core'
import { CHAT_MESSAGE_MAX_CHARS, parseAgentId } from '@nessie/schemas'
import type { ChannelRecord, ThreadMessageRecord } from '../src/lib/api-client'

const fileAttachmentId = 'cab49fec-256e-4b59-8ff8-44180a0188d2'

const acceptedMessage = (id: string, content: string): ThreadMessageRecord => ({
  id, content, threadId: 'thread-id', userId: 'user', role: 'user', rootMessageId: null,
  createdAt: '2026-10-11T22:38:00.000Z', attachmentCount: 0,
})

const installDom = (dom: JSDOM) => {
  const values = {
    document: dom.window.document,
    Element: dom.window.Element,
    HTMLElement: dom.window.HTMLElement,
    IS_REACT_ACT_ENVIRONMENT: true,
    localStorage: dom.window.localStorage,
    navigator: dom.window.navigator,
    window: dom.window,
  }
  const previous = new Map<string, PropertyDescriptor | undefined>()
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
    Object.defineProperty(globalThis, key, { configurable: true, value, writable: true })
  }
  return () => {
    for (const [key, descriptor] of previous) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}

const settle = async (act: (callback: () => Promise<void>) => Promise<void>) => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

test('an offline send keeps the exact draft and attachment for explicit same-key replay', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    pretendToBeVisual: true,
    url: 'https://app.example/',
  })
  const restoreDom = installDom(dom)
  const previousFetch = globalThis.fetch
  let uploadPending: Promise<void> | undefined
  globalThis.fetch = async (input, init) => {
    if (String(input).endsWith('/api/v1/knowledge/uploads')) {
      await uploadPending
      return new Response(JSON.stringify({
        data: {
          createdAt: '2026-10-04T00:00:00.000Z',
          filename: 'pasted-text.txt',
          hasThumbnail: false,
          id: fileAttachmentId,
          kind: 'file',
          mime: 'text/plain',
          organizationId: '11cf68af-b263-4370-9738-9c67736dcf3d',
          sizeBytes: '12',
        },
      }), { headers: { 'content-type': 'application/json' }, status: 201 })
    }
    return previousFetch(input, init)
  }
  const { activateTeamContent, retireTeamContent } = await import('../src/lib/team-content-context')
  activateTeamContent({
    apiOrigin: 'https://api.example',
    organizationId: 'org',
    teamId: 'team',
    userId: 'user',
  })

  try {
    const React = await import('react')
    const { act, createElement: h } = React
    const { createRoot } = await import('react-dom/client')
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
    const { ApiClientError, ApiClientProvider } = await import('@nessie/client-core')
    const { I18nextProvider } = await import('react-i18next')
    const { AuthSessionContext } = await import('../src/providers/auth-session-context')
    const localization = await import('../src/i18n/i18n')
    const i18n = localization.default
    await localization.initializeLocalization()
    const { agentPanelDraftKey, channelComposerDraftKey } = await import('../src/components/features/channels/composer-draft')
    const { useChannelComposer } = await import('../src/components/features/channels/useChannelComposer')

    type Deferred<T> = { promise: Promise<T>; reject: (error: unknown) => void; resolve: (value: T) => void }
    const deferred = <T,>(): Deferred<T> => {
      let resolve!: (value: T) => void
      let reject!: (error: unknown) => void
      const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej })
      return { promise, reject, resolve }
    }
    const calls: Array<{ body: unknown; response: Deferred<unknown> }> = []
    const discarded: string[] = []
    const apiClient = {
      delete: async (path: string) => { discarded.push(path) },
      get: async (path: string) => path === '/api/v1/billing-platform/billing/capability'
        ? { scope: { organisationId: 'org', teamId: 'team', tokenVersion: 1, userId: 'user' } }
        : [],
      patch: async () => undefined,
      post: (_path: string, body: unknown) => {
        const response = deferred<unknown>()
        calls.push({ body, response })
        return response.promise
      },
      put: async () => undefined,
    } as unknown as ApiClient
    // No cache time: a finished mutation is otherwise collected on a
    // five-minute timer that holds the process open after the test.
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { gcTime: Infinity }, queries: { gcTime: Infinity, retry: false } },
    })
    const draftKey = channelComposerDraftKey('channel-id') as string
    dom.window.localStorage.setItem(draftKey, JSON.stringify({
      attachments: [{
        attachmentId: 'uploaded-attachment',
        clientId: 'local-upload',
        filename: 'notes.txt',
        pct: 100,
        sizeBytes: 24,
        status: 'done',
      }],
      text: 'old mirror value',
    }))
    const activeChannel = {
      adminOnlyPosting: false,
      id: 'channel-id',
      isGroupDm: false,
      label: 'Direct chat',
      projectId: null,
      scope: 'standalone',
      systemChannelType: null,
      type: 'dm',
    } as ChannelRecord
    let composer: ReturnType<typeof useChannelComposer> | undefined
    let loadedMessages: ThreadMessageRecord[] = []
    let editorKey = draftKey
    let canPost = true
    let panel: { thread: string; agentId: ReturnType<typeof parseAgentId>; name: string } | undefined
    const Probe = () => {
      composer = useChannelComposer({
        activeChannel: canPost ? activeChannel : null,
        addressedAgent: panel && { id: panel.agentId, name: panel.name },
        activeThreadId: panel?.thread ?? (editorKey === draftKey ? 'thread-id' : 'another-thread'),
        currentUserId: 'user',
        draftKey: editorKey,
        loadedMessages,
      })
      return h('p', null, composer.message)
    }
    const auth = {
      me: {
        context: { organizationId: 'org', teamId: 'team' },
        session: { sessionId: 'session' },
        user: { id: 'user', roleIds: [] },
      },
      token: null,
    } as never
    const container = dom.window.document.createElement('div')
    dom.window.document.body.appendChild(container)
    const root = createRoot(container)
    const wrapper = (child: ReturnType<typeof h>) => h(
      QueryClientProvider,
      { client: queryClient },
      h(ApiClientProvider, { client: apiClient },
        h(AuthSessionContext.Provider, { value: auth },
          h(I18nextProvider, { i18n }, child))),
    )

    try {
      await act(async () => root.render(wrapper(h(Probe))))
      await settle(act)
      assert.equal(composer?.message, 'old mirror value')
      await act(async () => composer?.attachments.restoreStaged([{
        attachmentId: 'uploaded-attachment',
        clientId: 'local-upload',
        filename: 'notes.txt',
        pct: 100,
        sizeBytes: 24,
        status: 'done',
      }]))
      await settle(act)

      let firstSend!: Promise<void>
      let duplicateSend!: Promise<void>
      await act(async () => {
        // Simulate a raw editor/secret-capture replacement value that has not
        // yet reached the draft mirror, plus a same-tick double submit.
        firstSend = composer!.sendText('submitted text')
        duplicateSend = composer!.sendText('submitted text')
      })
      await settle(act)
      assert.equal(calls.length, 1)
      const sentBody = calls[0]?.body as Record<string, unknown>
      const storedAfterStart = JSON.parse(dom.window.localStorage.getItem(draftKey) ?? 'null')
      assert.equal(sentBody.content, 'submitted text')
      assert.equal(sentBody.creditBudgetIntent, undefined)
      assert.equal(storedAfterStart.text, 'submitted text')
      assert.equal(storedAfterStart.sendAttempt.clientMessageId, sentBody.clientMessageId)
      assert.equal(storedAfterStart.sendAttempt.creditBudgetIntent, undefined)
      assert.deepEqual(sentBody.attachmentIds, ['uploaded-attachment'])
      assert.equal(storedAfterStart.attachments[0].attachmentId, 'uploaded-attachment')
      assert.equal(composer?.isSendPending, true, 'draft flush and the pending request are one active send')
      assert.equal(composer?.hasUnresolvedAttempt, false, 'an active send has no unknown outcome yet')

      await act(async () => composer?.setMessage('typed during send'))
      assert.equal(composer?.message, 'submitted text')
      calls[0]?.response.reject(new TypeError('offline'))
      await act(async () => { await Promise.all([firstSend, duplicateSend]) })
      assert.equal(calls.length, 1, 'a failed request does not retry automatically')
      assert.equal(composer?.hasUnresolvedAttempt, true)
      assert.equal(composer?.isSendPending, false)
      assert.equal(composer?.sendError, null, 'unknown delivery must not also claim a definitive send failure')
      assert.equal(composer?.message, 'submitted text')

      await act(async () => root.render(null))
      composer = undefined
      await act(async () => root.render(wrapper(h(Probe))))
      await settle(act)
      assert.equal(composer?.hasUnresolvedAttempt, true)
      assert.deepEqual(composer?.attachments.attachmentIds, ['uploaded-attachment'])

      let retry!: Promise<void>
      await act(async () => { retry = composer!.sendText('ignored new editor value') })
      await settle(act)
      assert.equal(calls.length, 2)
      assert.deepEqual(calls[1]?.body, sentBody)
      assert.equal(composer?.isSendPending, true)
      assert.equal(composer?.hasUnresolvedAttempt, false)
      calls[1]?.response.reject(new ApiClientError('Credits exhausted', 'CREDITS_EXHAUSTED', 403))
      await act(async () => { await retry })
      assert.equal(composer?.hasUnresolvedAttempt, true)
      assert.equal(composer?.isSendPending, false)
      assert.equal(composer?.sendError, 'You do not have permission to do that.',
        'a structured access refusal still explains why replay was denied')
      assert.equal(composer?.message, 'submitted text')

      let confirmedRetry!: Promise<void>
      await act(async () => { confirmedRetry = composer!.sendText('still ignored') })
      await settle(act)
      assert.equal(calls.length, 3)
      assert.deepEqual(calls[2]?.body, sentBody)
      assert.equal(composer?.hasUnresolvedAttempt, false)
      calls[2]?.response.resolve({
        message: acceptedMessage('message-id', 'submitted text'),
        pendingAgentInvites: [],
      })
      await act(async () => { await confirmedRetry })
      assert.equal(composer?.hasUnresolvedAttempt, false)
      assert.equal(dom.window.localStorage.getItem(draftKey), null)

      await act(async () => composer?.setMessage('refused text'))
      let refusedSend!: Promise<void>
      await act(async () => { refusedSend = composer!.sendText('refused text') })
      await settle(act)
      const refusedBody = calls[3]?.body as Record<string, unknown>
      calls[3]?.response.reject(new ApiClientError('Invalid message', 'VALIDATION_ERROR', 400))
      await act(async () => { await refusedSend })
      assert.equal(composer?.hasUnresolvedAttempt, false)
      assert.equal(composer?.message, 'refused text')
      assert.equal(
        composer?.optimisticMessages.some((entry) => entry.clientId === refusedBody.clientMessageId),
        false,
      )

      await act(async () => composer?.setMessage('corrected text'))
      let correctedSend!: Promise<void>
      await act(async () => { correctedSend = composer!.sendText('corrected text') })
      await settle(act)
      const correctedBody = calls[4]?.body as Record<string, unknown>
      assert.notEqual(correctedBody.clientMessageId, refusedBody.clientMessageId)
      calls[4]?.response.resolve({
        message: acceptedMessage('corrected-message', 'corrected text'),
        pendingAgentInvites: [],
      })
      await act(async () => { await correctedSend })

      await act(async () => composer?.setMessage('keep this draft'))
      await act(async () => composer?.setOversizePaste('large source'))
      let fileSend!: Promise<void>
      await act(async () => { fileSend = composer!.sendAsFile('large source') })
      await settle(act)
      const fileBody = calls[5]?.body as Record<string, unknown>
      const fileDraft = JSON.parse(dom.window.localStorage.getItem(draftKey) ?? 'null')
      assert.equal(fileBody.content, 'Shared file: pasted-text.txt')
      assert.deepEqual(fileBody.attachmentIds, [fileAttachmentId])
      assert.equal(fileDraft.text, 'keep this draft')
      assert.equal(fileDraft.attachments[0].attachmentId, fileAttachmentId)
      assert.equal(fileDraft.sendAttempt.clientMessageId, fileBody.clientMessageId)
      assert.equal(fileDraft.sendAttempt.preserveDraftText, true)
      assert.equal('preserveDraftText' in fileBody, false)
      calls[5]?.response.reject(new TypeError('offline'))
      await act(async () => { await fileSend })
      assert.equal(composer?.hasUnresolvedAttempt, true)

      await act(async () => root.render(null))
      await act(async () => root.render(wrapper(h(Probe))))
      await settle(act)
      let fileRetry!: Promise<void>
      await act(async () => { fileRetry = composer!.sendText('ignored file retry editor') })
      await settle(act)
      assert.deepEqual(calls[6]?.body, fileBody)
      calls[6]?.response.resolve({
        message: acceptedMessage('file-message', 'Shared file: pasted-text.txt'),
        pendingAgentInvites: [],
      })
      await act(async () => { await fileRetry })
      assert.equal(composer?.message, 'keep this draft')
      const unsent = { attachments: [], text: 'keep this draft' }
      assert.deepEqual(JSON.parse(dom.window.localStorage.getItem(draftKey) ?? 'null'), unsent)

      // A reload can also settle the same file from the author's message history.
      await act(async () => root.render(null))
      dom.window.localStorage.setItem(draftKey, JSON.stringify(fileDraft))
      loadedMessages = [{ ...acceptedMessage('file-message', fileBody.content as string),
        clientMessageId: fileDraft.sendAttempt.clientMessageId, attachmentCount: 1 }]
      await act(async () => root.render(wrapper(h(Probe))))
      await settle(act)
      assert.equal(composer?.hasUnresolvedAttempt, false)
      assert.equal(composer?.message, unsent.text)
      assert.deepEqual(JSON.parse(dom.window.localStorage.getItem(draftKey) ?? 'null'), unsent)
      assert.equal(calls.length, 7, 'history confirmation needs no additional post')
      loadedMessages = []

      // An older unresolved send keeps its frozen intent even though forms
      // no longer offer this field. A retry cannot silently change admission.
      await act(async () => root.render(null))
      const legacyDraft = {
        ...storedAfterStart,
        sendAttempt: { ...storedAfterStart.sendAttempt, creditBudgetIntent: { limitCredits: '4.25' } },
      }
      dom.window.localStorage.setItem(draftKey, JSON.stringify(legacyDraft))
      await act(async () => root.render(wrapper(h(Probe))))
      await settle(act)
      assert.equal(composer?.hasUnresolvedAttempt, true)
      let legacyRetry!: Promise<void>
      await act(async () => { legacyRetry = composer!.sendText('ignored legacy retry editor') })
      await settle(act)
      assert.deepEqual(calls[7]?.body, { ...sentBody, creditBudgetIntent: { limitCredits: '4.25' } })
      calls[7]?.response.resolve({
        message: acceptedMessage('legacy-message', 'submitted text'), pendingAgentInvites: [],
      })
      await act(async () => { await legacyRetry })
      assert.equal(dom.window.localStorage.getItem(draftKey), null)

      // Sending an over-limit editor value itself leaves no separate text behind.
      const tooLong = 'x'.repeat(CHAT_MESSAGE_MAX_CHARS + 1)
      await act(async () => composer!.setMessage(tooLong))
      await act(async () => { await composer!.sendText(tooLong) })
      assert.equal(composer?.oversizePaste, tooLong)
      assert.equal(composer?.oversizeDialog.existingLength, 0)
      const shortened = tooLong.slice(0, CHAT_MESSAGE_MAX_CHARS)
      await act(async () => composer!.oversizeDialog.onInsertTrimmed(shortened))
      assert.equal(composer?.message, shortened)
      assert.equal(composer?.oversizeDialog.open, false)
      assert.equal(calls.length, 8, 'shortening a draft does not send it')
      await act(async () => composer!.setMessage(tooLong))
      await act(async () => { await composer!.sendText(tooLong) })
      let typedFile!: Promise<void>
      await act(async () => { typedFile = composer!.sendAsFile(tooLong) })
      await settle(act)
      calls[8]!.response.resolve({
        message: acceptedMessage('typed-file', 'Shared file: pasted-text.txt'), pendingAgentInvites: [],
      })
      await act(async () => { await typedFile })
      assert.equal(composer?.message, '')
      assert.equal(dom.window.localStorage.getItem(draftKey), null)

      // Cancel during upload, reopen with the same paste, then change the
      // conversation before either response arrives. Neither may post.
      const first = deferred<void>()
      uploadPending = first.promise
      await act(async () => composer!.setMessage('original editor'))
      await act(async () => composer!.setOversizePaste(tooLong))
      assert.equal(composer?.oversizeDialog.existingLength, 'original editor'.length)
      let cancelled!: Promise<void>
      await act(async () => { cancelled = composer!.sendAsFile(tooLong) })
      await settle(act)
      await act(async () => composer!.setOversizePaste(null))
      assert.equal(composer?.isSendPending, false)
      const second = deferred<void>()
      uploadPending = second.promise
      await act(async () => composer!.setOversizePaste(tooLong))
      let switched!: Promise<void>
      await act(async () => { switched = composer!.sendAsFile(tooLong) })
      await settle(act)
      await act(async () => { first.resolve() })
      await settle(act)
      assert.equal(calls.length, 9)
      await cancelled
      assert.equal(composer?.isSendPending, true, 'the old response cannot release the second upload')
      assert.equal(composer?.oversizePaste, tooLong)
      editorKey = channelComposerDraftKey('another-thread')!
      await act(async () => root.render(wrapper(h(Probe))))
      await settle(act)
      assert.equal(composer?.isSendPending, false)
      await act(async () => composer!.setMessage('another editor'))
      await act(async () => { second.resolve() })
      await settle(act)
      assert.equal(calls.length, 9)
      await switched
      assert.equal(composer?.message, 'another editor')
      assert.equal(composer?.hasUnresolvedAttempt, false)
      assert.deepEqual(discarded, Array(2).fill(`/api/attachments/${fileAttachmentId}`))
      editorKey = draftKey
      await act(async () => root.render(wrapper(h(Probe))))
      await settle(act)
      assert.equal(composer?.message, 'original editor')
      assert.equal(composer?.hasUnresolvedAttempt, false)

      // Losing access during an upload retires it even if access returns before it finishes.
      const delayed = deferred<void>()
      uploadPending = delayed.promise
      await act(async () => composer!.setAlsoSendToChannel(true))
      await act(async () => composer!.setOversizePaste(tooLong))
      let revoked!: Promise<void>
      await act(async () => { revoked = composer!.sendAsFile(tooLong) })
      await settle(act)
      assert.equal(composer?.isSendPending, true)
      for (canPost of [false, true]) {
        await act(async () => root.render(wrapper(h(Probe))))
        await settle(act)
        assert.equal(composer?.oversizeDialog.open, false)
        assert.equal(composer?.isSendPending, false)
      }
      await act(async () => { delayed.resolve(); await revoked })
      assert.equal(calls.length, 9)
      assert.deepEqual(discarded, Array(3).fill(`/api/attachments/${fileAttachmentId}`))
      assert.equal(composer?.message, 'original editor')
      assert.equal(composer?.alsoSendToChannel, true)

      // A room and two agent panels are different editors even in the same thread.
      const ada = parseAgentId('10000000-0000-4000-8000-000000000001')
      const bo = parseAgentId('10000000-0000-4000-8000-000000000002')
      const openPanel = async (thread: string, agentId: typeof ada) => {
        panel = { thread, agentId, name: agentId === ada ? 'Ada' : 'Bo' }
        editorKey = agentPanelDraftKey(thread, agentId)!
        await act(async () => root.render(wrapper(h(Probe, { key: editorKey }))))
        await settle(act)
      }
      await openPanel('thread-id', ada)
      assert.equal(composer?.message, '')
      let addressed!: Promise<void>
      await act(async () => { addressed = composer!.sendText('Review this') })
      await settle(act)
      const original = calls.at(-1)!
      const body = original.body as Record<string, unknown>
      assert.equal(body.content, '@Ada Review this')
      assert.deepEqual(body.channelMentionUserIds, [])
      assert.deepEqual(body.agentMentions, [{ type: 'agent', agentId: ada }])
      original.response.reject(new TypeError('offline'))
      await act(async () => { await addressed })
      assert.equal(composer?.hasUnresolvedAttempt, true)
      await openPanel('thread-id', bo)
      assert.equal(composer?.message, '')
      assert.equal(composer?.hasUnresolvedAttempt, false)
      await act(async () => composer!.setMessage('For Bo only'))
      await openPanel('another-thread', ada)
      assert.equal(composer?.message, '')
      assert.equal(composer?.hasUnresolvedAttempt, false)
      await openPanel('thread-id', ada)
      assert.equal(composer?.hasUnresolvedAttempt, true)
      await act(async () => { addressed = composer!.sendText('retry') })
      await settle(act)
      const replay = calls.at(-1)!
      assert.notEqual(replay, original)
      assert.deepEqual(replay.body, original.body)
      replay.response.resolve({ message: acceptedMessage('ada', '@Ada Review this'), pendingAgentInvites: [] })
      await act(async () => { await addressed })
      await openPanel('thread-id', bo)
      assert.equal(composer?.message, 'For Bo only')
      assert.equal(JSON.parse(dom.window.localStorage.getItem(draftKey)!).text, 'original editor')
    } finally {
      for (const call of calls) {
        call.response.resolve({ message: acceptedMessage('cleanup', 'cleanup'), pendingAgentInvites: [] })
      }
      await act(async () => root.unmount())
      queryClient.clear()
      container.remove()
    }
  } finally {
    retireTeamContent()
    globalThis.fetch = previousFetch
    restoreDom()
    dom.window.close()
  }
})
