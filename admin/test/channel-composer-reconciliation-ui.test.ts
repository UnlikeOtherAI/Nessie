import assert from 'node:assert/strict'
import test from 'node:test'
import { JSDOM } from 'jsdom'
import type { ApiClient } from '@nessie/client-core'
import type { ChannelRecord, ThreadMessageRecord } from '../src/lib/api-client'
import { channelComposerDraftKey } from '../src/components/features/channels/composer-draft'
import { installLoginRecoveryDom } from './support/login-recovery-dom.js'

const message = (overrides: Partial<ThreadMessageRecord> = {}): ThreadMessageRecord => ({
  attachmentCount: 0,
  content: 'hello thread',
  createdAt: '2026-12-20T18:00:05.000Z',
  id: 'msg-1',
  role: 'user',
  rootMessageId: null,
  threadId: 'thread-1',
  userId: 'user-1',
  ...overrides,
})

test('useChannelComposer clears a stale unconfirmed-send banner after reload once loaded messages contain it', async (t) => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    pretendToBeVisual: true,
    url: 'https://app.example/',
  })
  const restoreDom = installLoginRecoveryDom(dom)
  dom.window.localStorage.setItem('nessie.language', 'en-GB')
  const { activateTeamContent, retireTeamContent } = await import('../src/lib/team-content-context')
  activateTeamContent({
    apiOrigin: 'https://api.example',
    organizationId: 'org',
    teamId: 'team',
    userId: 'user-1',
  })

  const React = await import('react')
  const { act, createElement: h } = React
  const { createRoot } = await import('react-dom/client')
  const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query')
  const { ApiClientProvider } = await import('@nessie/client-core')
  const { I18nextProvider } = await import('react-i18next')
  const { AuthSessionContext } = await import('../src/providers/auth-session-context')
  const localization = await import('../src/i18n/i18n')
  await localization.initializeLocalization()
  const { useChannelComposer } = await import('../src/components/features/channels/useChannelComposer')

  const queryClient = new QueryClient({
    defaultOptions: { mutations: { gcTime: Infinity }, queries: { gcTime: Infinity, retry: false } },
  })
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  t.after(async () => {
    await act(async () => root.unmount())
    queryClient.clear()
    container.remove()
    retireTeamContent()
    restoreDom()
    dom.window.close()
  })

  const draftKey = channelComposerDraftKey('channel-1') as string
  dom.window.localStorage.setItem(draftKey, JSON.stringify({
    attachments: [],
    sendAttempt: {
      agentMentions: [],
      clientMessageId: 'client-key-1',
      content: 'hello thread',
      extras: {},
      startedAt: '2026-12-20T18:00:00.000Z',
    },
    text: 'hello thread',
  }))
  const activeChannel = {
    adminOnlyPosting: false,
    id: 'channel-1',
    isGroupDm: false,
    label: 'General',
    projectId: null,
    scope: 'standalone',
    systemChannelType: null,
    type: 'channel',
  } as ChannelRecord
  const apiClient = {
    delete: async () => undefined,
    get: async () => [],
    patch: async () => undefined,
    post: async () => undefined,
    put: async () => undefined,
  } as unknown as ApiClient
  const auth = {
    me: {
      context: { organizationId: 'org', teamId: 'team' },
      session: { sessionId: 'session' },
      user: { id: 'user-1', roleIds: [] },
    },
    token: null,
  } as never

  let composer: ReturnType<typeof useChannelComposer> | undefined
  const Probe = ({ loadedMessages }: { loadedMessages?: ThreadMessageRecord[] }) => {
    composer = useChannelComposer({
      activeChannel,
      activeThreadId: 'thread-1',
      currentUserId: 'user-1',
      draftKey,
      loadedMessages,
    })
    return h('p', null, composer.message)
  }
  const renderWith = (loadedMessages?: ThreadMessageRecord[]) => h(
    QueryClientProvider,
    { client: queryClient },
    h(ApiClientProvider, { client: apiClient },
      h(AuthSessionContext.Provider, { value: auth },
        h(I18nextProvider, { i18n: localization.default }, h(Probe, { loadedMessages })))),
  )

  // Before messages arrive containing the sent message, the retry banner stays active.
  await act(async () => root.render(renderWith([message({ content: 'unrelated', id: 'msg-0' })])))
  assert.equal(composer?.hasUnresolvedAttempt, true)
  assert.notEqual(dom.window.localStorage.getItem(draftKey), null)

  // Once the loaded thread includes the message with matching clientMessageId, the banner clears automatically.
  await act(async () => root.render(renderWith([message({ clientMessageId: 'client-key-1' })])))
  assert.equal(composer?.hasUnresolvedAttempt, false)
  assert.equal(composer?.message, '')
  assert.equal(dom.window.localStorage.getItem(draftKey), null)
})
