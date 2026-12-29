import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import type { ApiClient } from '@nessie/client-core'
import type { ComposerDelivery } from '../src/components/features/channels/composer-delivery'
import type { AgentRecord, ChannelRecord } from '../src/lib/api-client'

const THREAD = '6d1f4a52-6a0b-4c55-9a58-7c9f0f2b3d11'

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

/**
 * The agent home's box is the conversation composer with its send handed to a
 * `deliver` route (`useAgentSessionHome`). This drives the composer's side of
 * that contract: what the route is handed, what a failed start and a lost
 * answer each leave in the box, and when the route's continuation runs.
 */
test('a first message keeps its words through a failed start and a lost answer, and opens once', async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    pretendToBeVisual: true,
    url: 'https://app.example/',
  })
  const restoreDom = installDom(dom)
  const { activateTeamContent, retireTeamContent } = await import('../src/lib/team-content-context')
  activateTeamContent({ apiOrigin: 'https://api.example', organizationId: 'org', teamId: 'team', userId: 'user' })

  try {
    const React = await import('react')
    const { act, createElement: h } = React
    const { createRoot } = await import('react-dom/client')
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
    const { ApiClientProvider } = await import('@nessie/client-core')
    const { I18nextProvider } = await import('react-i18next')
    const { AuthSessionContext } = await import('../src/providers/auth-session-context')
    const localization = await import('../src/i18n/i18n')
    const i18n = localization.default
    await localization.initializeLocalization()
    const { MessageNotSentError } = await import('../src/components/features/channels/composer-delivery')
    const { agentHomeComposerDraftKey } = await import('../src/components/features/channels/composer-draft')
    const { useChannelComposer } = await import('../src/components/features/channels/useChannelComposer')

    const posts: unknown[] = []
    const apiClient = {
      delete: async () => undefined,
      get: async (path: string) => path === '/api/v1/billing-platform/billing/capability'
        ? { scope: { organisationId: 'org', teamId: 'team', tokenVersion: 1, userId: 'user' } }
        : [],
      patch: async () => undefined,
      post: async (_path: string, body: unknown) => { posts.push(body) },
      put: async () => undefined,
    } as unknown as ApiClient
    const queryClient = new QueryClient({
      defaultOptions: { mutations: { gcTime: Infinity }, queries: { gcTime: Infinity, retry: false } },
    })
    const draftKey = agentHomeComposerDraftKey('channel-id') as string
    const stored = () => JSON.parse(dom.window.localStorage.getItem(draftKey) ?? 'null')
    const activeChannel = {
      adminOnlyPosting: false, id: 'channel-id', isGroupDm: false, label: 'Scout', projectId: null,
      scope: 'standalone', systemChannelType: null, type: 'dm',
    } as ChannelRecord

    // The route under test: each call is scripted by the step that makes it.
    const deliveries: ComposerDelivery[] = []
    const opened: string[] = []
    let route: (attempt: ComposerDelivery) => Promise<void> = async () => undefined
    const deliver = async (attempt: ComposerDelivery) => {
      deliveries.push(attempt)
      await route(attempt)
      return () => { opened.push(`${attempt.threadId ?? THREAD}:${dom.window.localStorage.getItem(draftKey)}`) }
    }
    let composer: ReturnType<typeof useChannelComposer> | undefined
    const Probe = () => {
      composer = useChannelComposer({
        activeChannel, activeThreadId: 'general-thread', currentUserId: 'user', deliver, draftKey,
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
      await act(async () => composer?.setMessage('What is in this file?'))
      await act(async () => composer?.attachments.restoreStaged([{
        attachmentId: 'uploaded-file', clientId: 'local-upload', filename: 'revenue.csv',
        pct: 100, sizeBytes: 24, status: 'done',
      }]))
      await settle(act)

      // ---- the conversation could not be opened: nothing was said anywhere ----
      route = async () => { throw new MessageNotSentError('Could not start a conversation. Please try again.') }
      await act(async () => { await composer!.sendText('What is in this file?') })
      await settle(act)
      assert.equal(deliveries.length, 1)
      assert.equal(deliveries[0]?.content, 'What is in this file?')
      assert.deepEqual(deliveries[0]?.attachmentIds, ['uploaded-file'], 'the first message carries its file')
      assert.equal(deliveries[0]?.threadId, undefined)
      assert.equal(composer?.message, 'What is in this file?', 'the words stay in the box')
      assert.equal(composer?.sendError, 'Could not start a conversation. Please try again.')
      assert.equal(composer?.hasUnresolvedAttempt, false, 'and it is not locked: there is nothing to replay')
      assert.equal(composer?.isSendPending, false)
      assert.deepEqual(composer?.attachments.attachmentIds, ['uploaded-file'])
      // The stored copy follows the draft after its local write's debounce.
      await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)) })
      assert.equal(stored().sendAttempt, undefined, 'a reload would not find an attempt to retry')
      assert.equal(stored().text, 'What is in this file?')
      assert.deepEqual(opened, [])

      // ---- opened, then the message's answer is lost ---------------------------
      route = async (attempt) => {
        await attempt.rememberThread(THREAD)
        assert.equal(stored().sendAttempt.threadId, THREAD, 'remembered before the message is sent')
        throw new TypeError('offline')
      }
      await act(async () => { await composer!.sendText('What is in this file?') })
      await settle(act)
      assert.equal(deliveries.length, 2)
      assert.notEqual(deliveries[1]?.clientMessageId, deliveries[0]?.clientMessageId, 'a refused attempt’s key is spent')
      assert.equal(composer?.hasUnresolvedAttempt, true)
      assert.equal(composer?.sendError, null)
      assert.equal(composer?.message, 'What is in this file?')
      assert.equal(stored().sendAttempt.threadId, THREAD)
      assert.deepEqual(opened, [])

      // ---- a reload, then Retry: the same message, to the same conversation ----
      await act(async () => root.render(null))
      composer = undefined
      await act(async () => root.render(wrapper(h(Probe))))
      await settle(act)
      assert.equal(composer?.hasUnresolvedAttempt, true)
      route = async () => undefined
      let duplicate!: Promise<void>
      let retry!: Promise<void>
      await act(async () => {
        retry = composer!.sendText('ignored editor value')
        duplicate = composer!.sendText('ignored editor value')
      })
      await act(async () => { await Promise.all([retry, duplicate]) })
      await settle(act)
      assert.equal(deliveries.length, 3, 'one delivery for a double press')
      assert.equal(deliveries[2]?.threadId, THREAD, 'the retry goes to the conversation the first try opened')
      assert.equal(deliveries[2]?.clientMessageId, deliveries[1]?.clientMessageId, 'under the same key')
      assert.equal(deliveries[2]?.content, 'What is in this file?')
      assert.deepEqual(deliveries[2]?.attachmentIds, ['uploaded-file'])
      // The conversation is opened once, after the home's draft is gone — so
      // coming back to the home never finds the sent message waiting to resend.
      assert.deepEqual(opened, [`${THREAD}:null`])
      assert.equal(composer?.message, '')
      assert.equal(composer?.hasUnresolvedAttempt, false)
      assert.deepEqual(composer?.attachments.attachmentIds, [])
      assert.deepEqual(posts, [], 'nothing was posted to the thread on screen')

      // Leave while opening. The delayed conversation must not take the reader back or send the draft.
      let release!: () => void
      let requested = 0
      route = async (attempt) => {
        await new Promise<void>(resolve => { release = resolve })
        await attempt.rememberThread(THREAD)
        requested++
      }
      let delayed!: Promise<void>
      await act(async () => { delayed = composer!.sendText('Keep this for later') })
      await settle(act)
      await act(async () => root.render(null))
      await act(async () => { release(); await delayed })
      assert.equal(requested, 0)
      assert.deepEqual(opened, [`${THREAD}:null`])
      assert.equal(stored().text, 'Keep this for later')
      assert.equal(stored().sendAttempt, undefined)

      // Leave after the post. A confirmed answer can retire its own stored attempt, but cannot navigate.
      await act(async () => root.render(wrapper(h(Probe))))
      await settle(act)
      route = async (attempt) => {
        await attempt.rememberThread(THREAD)
        requested++
        await new Promise<void>(resolve => { release = resolve })
      }
      await act(async () => { delayed = composer!.sendText(composer!.message) })
      await settle(act)
      assert.equal(requested, 1)
      await act(async () => root.render(null))
      await act(async () => { release(); await delayed })
      assert.deepEqual(opened, [`${THREAD}:null`])
      assert.equal(stored(), null)
    } finally {
      await act(async () => root.unmount())
      queryClient.clear()
    }
  } finally {
    retireTeamContent()
    restoreDom()
    dom.window.close()
  }
})

test('a delayed suggested question cannot follow the reader into another agent or a later visit', async () => {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'https://app.example/' })
  const restoreDom = installDom(dom)
  const { activateTeamContent, retireTeamContent } = await import('../src/lib/team-content-context')
  activateTeamContent({ apiOrigin: 'https://api.example', organizationId: 'org', teamId: 'team', userId: 'user' })
  try {
    const { act, createElement: h } = await import('react')
    const { createRoot } = await import('react-dom/client')
    const { MemoryRouter, useLocation } = await import('react-router-dom')
    const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
    const { ApiClientProvider } = await import('@nessie/client-core')
    const { I18nextProvider } = await import('react-i18next')
    const { AuthSessionContext } = await import('../src/providers/auth-session-context')
    const { default: i18n, initializeLocalization } = await import('../src/i18n/i18n')
    const { useAgentSessionHome } = await import('../src/components/features/channels/workspace/useAgentSessionHome')
    await initializeLocalization()
    const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false, gcTime: Infinity },
      queries: { retry: false, gcTime: Infinity } } })
    const requests: Array<{ path: string; accept: () => void; fail: () => void }> = []
    const api = {
      post: (path: string) => new Promise((resolve, reject) => {
        requests.push({
          path,
          accept: () => resolve(path.endsWith('/conversations')
            ? { conversation: { id: THREAD }, message: null, reused: false }
            : { message: { id: `row-${requests.length}`, threadId: THREAD, createdAt: new Date().toISOString() } }),
          fail: () => reject(new Error('Synthetic failure')),
        })
      }),
    } as unknown as ApiClient
    const auth = { me: { auth: {}, user: { id: 'user' }, context: { organizationId: 'org', teamId: 'team' } } } as never
    let home!: NonNullable<ReturnType<typeof useAgentSessionHome>>
    const Probe = ({ agent, visible }: { agent: string; visible: boolean }) => {
      home = useAgentSessionHome({
        activeChannel: { id: `dm-${agent}`, type: 'dm' } as ChannelRecord,
        conversationAgent: { id: agent } as AgentRecord,
        messagesVisible: visible, holdsConversations: true, threadRoute: false,
      })!
      return h('p', null, useLocation().pathname)
    }
    const container = dom.window.document.createElement('div')
    const root = createRoot(container)
    const show = async (agent: string, visible = true) => {
      await act(async () => root.render(h(QueryClientProvider, { client: queryClient },
        h(ApiClientProvider, { client: api }, h(AuthSessionContext.Provider, { value: auth },
          h(I18nextProvider, { i18n }, h(MemoryRouter, { initialEntries: ['/channels'] },
            h(Probe, { agent, visible }))))))))
      await settle(act)
    }
    const ask = async () => {
      await act(async () => home.onAsk('Co ještě zbývá ověřit?'))
      await settle(act)
      assert.equal(home.busy, true)
      assert.ok(requests.at(-1)?.path.endsWith('/conversations'))
      return requests.at(-1)!
    }
    const finish = async (done: () => void) => {
      await act(async () => done())
      await settle(act)
    }
    try {
      await show('ada')
      const opening = await ask()
      await show('ada', false)
      await show('ada')
      assert.equal(home.busy, false)
      const second = await ask()
      await finish(opening.accept)
      assert.equal(requests.length, 2, 'the retired lookup must not post')
      assert.equal(home.busy, true, 'the new visit still has a pending question')
      await finish(second.accept)
      const posted = requests.at(-1)!
      assert.ok(posted.path.endsWith(`/threads/${THREAD}/messages`))
      await show('scout')
      assert.equal(home.busy, false)
      await finish(posted.accept)
      assert.equal(container.textContent, '/channels', 'the accepted question cannot reopen Ada')
      const failed = await ask()
      await show('ada')
      await finish(failed.fail)
      assert.equal(home.error, null)
      assert.equal(home.busy, false)
      const current = await ask()
      await finish(current.accept)
      await finish(requests.at(-1)!.accept)
      assert.equal(container.textContent, `/channels/dm-ada/threads/${THREAD}`)
    } finally {
      await act(async () => root.unmount())
      queryClient.clear()
    }
  } finally {
    retireTeamContent()
    restoreDom()
    dom.window.close()
  }
})
