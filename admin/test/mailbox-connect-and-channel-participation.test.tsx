import assert from 'node:assert/strict'
import test from 'node:test'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import {
  parseChannelId,
  parseOrganizationId,
  parseProjectId,
  parseTeamId,
  parseThreadId,
  parseUserId,
  type AccountListResponse,
  type ChannelDirectoryEntry,
  type ChannelRecord,
} from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

import { PrivateChannelDoor } from '../src/components/features/channels/PrivateChannelAccess.js'
import { channelRoomControls } from '../src/components/features/channels/channel-room-controls.js'
import { useAccounts } from '../src/facades/accounts/hooks.js'
import { accountKeys } from '../src/facades/accounts/keys.js'
import { useChannelById, useChannels, useJoinChannel } from '../src/facades/channels/hooks.js'
import { channelKeys } from '../src/facades/channels/keys.js'
import { useConnectMailbox } from '../src/facades/mailbox-connections/hooks.js'
import type { MailboxConnectionRecord } from '../src/lib/api-client.js'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context.js'
import { installLoginRecoveryDom } from './support/login-recovery-dom.js'

const MEMBER_ID = parseUserId('11000000-0000-4000-8000-000000000010')
const ORG_ID = parseOrganizationId('44000000-0000-4000-8000-000000000010')
const PROJECT_ID = parseProjectId('55000000-0000-4000-8000-000000000010')
const TEAM_ID = parseTeamId('66000000-0000-4000-8000-000000000010')
const PUBLIC_CHANNEL_ID = parseChannelId('22000000-0000-4000-8000-000000000010')
const PROTECTED_CHANNEL_ID = parseChannelId('22000000-0000-4000-8000-000000000011')
const MAILBOX_ID = '77000000-0000-4000-8000-000000000010'

const makeChannel = (viewerIsMember: boolean): ChannelRecord => ({
  adminOnlyPosting: false,
  archivedAt: null,
  createdAt: '2026-12-20T00:00:00.000Z',
  dashboardId: null,
  decisionPolicy: null,
  defaultThreadId: parseThreadId('33000000-0000-4000-8000-000000000010'),
  description: null,
  dmUserId: null,
  id: PUBLIC_CHANNEL_ID,
  isGroupDm: false,
  label: 'qa-public',
  lastMessageAt: null,
  mandatoryAnnouncements: false,
  organizationId: ORG_ID,
  projectId: PROJECT_ID,
  projectName: 'Standalone channels',
  scope: 'standalone',
  slug: 'qa-public',
  teamId: TEAM_ID,
  teamName: null,
  topic: null,
  type: 'standard',
  unreadCount: 0,
  updatedAt: '2026-12-20T00:00:00.000Z',
  viewerCanConfigureAnnouncements: false,
  viewerCanManage: viewerIsMember,
  viewerCanManageAgents: false,
  viewerCanPost: viewerIsMember,
  viewerIsMember,
  visibility: 'public',
})

const makeConnectedMailboxAccount = (): AccountListResponse['accounts'][number] => ({
  actions: ['open_mail', 'test', 'disconnect'],
  agents: { canManage: true, count: 0, rule: 'listed' },
  capabilities: ['Read mail', 'Send mail'],
  connectedAt: '2026-12-20T00:00:00.000Z',
  detail: null,
  id: `mailbox:${MAILBOX_ID}`,
  integration: null,
  kind: 'mailbox',
  label: 'support@deeptest.live',
  lastActiveAt: null,
  owner: { displayName: 'Member', isViewer: true, kind: 'person', userId: MEMBER_ID },
  purpose: 'mail',
  scope: 'person',
  service: 'imap',
  serviceName: 'Other email provider',
  status: { remedy: 'none', sentence: 'Connected and ready to use.', word: 'connected' },
})

const mountDom = (t: test.TestContext) => {
  const dom = new JSDOM('<html><body><main></main></body></html>', { url: 'https://nessie.test/' })
  const restore = installLoginRecoveryDom(dom)
  const previousReact = Object.getOwnPropertyDescriptor(globalThis, 'React')
  Object.defineProperty(globalThis, 'React', { configurable: true, value: React })
  const host = dom.window.document.querySelector('main')!
  const root = createRoot(host)
  const cache = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false, staleTime: 5 * 60 * 1000 } },
  })
  t.after(async () => {
    await act(() => root.unmount())
    cache.clear()
    if (previousReact) Object.defineProperty(globalThis, 'React', previousReact)
    else Reflect.deleteProperty(globalThis, 'React')
    restore()
    dom.window.close()
  })
  return { cache, host, root }
}

const session = {
  me: { context: { organizationId: ORG_ID, teamId: TEAM_ID }, user: { id: MEMBER_ID } },
} as unknown as AuthSessionContextValue

test('connecting a mailbox refreshes Connected Accounts before the connect callback fires', async (t) => {
  const { cache, host, root } = mountDom(t)
  let serverAccounts: AccountListResponse['accounts'] = []
  let callbackCountAtSuccess = -1

  const api = {
    get: async (path: string) => {
      if (path.startsWith('/api/v1/identity/accounts')) {
        await new Promise((resolve) => setTimeout(resolve, 15))
        return { accounts: serverAccounts }
      }
      throw new Error(`Unexpected GET ${path}`)
    },
    post: async (path: string) => {
      if (path === '/api/v1/comms/mailbox-connections') {
        serverAccounts = [makeConnectedMailboxAccount()]
        return { address: 'support@deeptest.live', id: MAILBOX_ID, scope: 'user' } as MailboxConnectionRecord
      }
      throw new Error(`Unexpected POST ${path}`)
    },
  } as unknown as ApiClient

  let triggerConnect: (() => Promise<void>) | null = null
  const Harness = () => {
    const accounts = useAccounts('me')
    const connect = useConnectMailbox()
    const rows = accounts.data?.accounts ?? []
    triggerConnect = () => new Promise<void>((resolve, reject) => {
      connect.mutate(
        { address: 'support@deeptest.live', label: 'Support', password: 'secret', scope: 'user' },
        {
          onError: reject,
          onSuccess: () => {
            callbackCountAtSuccess = cache.getQueryData<AccountListResponse>(accountKeys.list('me'))?.accounts.length ?? 0
            resolve()
          },
        },
      )
    })
    return (
      <div data-testid="accounts-list">
        {rows.length === 0 ? 'empty' : rows.map((row) => row.label).join(',')}
      </div>
    )
  }

  await act(async () => {
    root.render(
      <QueryClientProvider client={cache}>
        <ApiClientProvider client={api}>
          <AuthSessionContext.Provider value={session}>
            <Harness />
          </AuthSessionContext.Provider>
        </ApiClientProvider>
      </QueryClientProvider>,
    )
    await new Promise((resolve) => setTimeout(resolve, 30))
  })
  assert.equal(host.querySelector('[data-testid="accounts-list"]')?.textContent, 'empty')

  await act(async () => {
    await triggerConnect!()
  })

  assert.equal(callbackCountAtSuccess, 1, 'accounts query must already hold the new mailbox when onSuccess closes the dialog')
  assert.equal(host.querySelector('[data-testid="accounts-list"]')?.textContent, 'support@deeptest.live')
})

test('joining a public channel updates channelRoomControls immediately without reload', async (t) => {
  const { cache, host, root } = mountDom(t)
  let joined = false

  const api = {
    get: async (path: string) => {
      if (path === '/api/v1/messaging/channels') return [makeChannel(joined)]
      if (path === `/api/v1/messaging/channels/${PUBLIC_CHANNEL_ID}`) {
        return { access: 'full', channel: makeChannel(joined), viewerIsMember: joined }
      }
      if (path === '/api/v1/messaging/channels/locked') return []
      if (path === '/api/v1/identity/users') return []
      throw new Error(`Unexpected GET ${path}`)
    },
    post: async (path: string) => {
      if (path === `/api/v1/messaging/channels/${PUBLIC_CHANNEL_ID}/join`) {
        joined = true
        return makeChannel(true)
      }
      throw new Error(`Unexpected POST ${path}`)
    },
  } as unknown as ApiClient

  let triggerJoin: (() => Promise<ChannelRecord>) | null = null
  const Harness = () => {
    const { data: channels = [] } = useChannels()
    const activeChannel = channels.find((channel) => channel.id === PUBLIC_CHANNEL_ID) ?? null
    const joinChannel = useJoinChannel()
    const controls = channelRoomControls({ activeChannel, isPersonalAssistantConversation: false })
    triggerJoin = () => joinChannel.mutateAsync({ channelId: PUBLIC_CHANNEL_ID })
    return (
      <div>
        <span data-testid="can-post">{String(controls.canPost)}</span>
        <span data-testid="post-refusal">{controls.postRefusal ?? 'none'}</span>
        <span data-testid="should-join">{String(controls.shouldJoin)}</span>
      </div>
    )
  }

  await act(async () => {
    root.render(
      <QueryClientProvider client={cache}>
        <ApiClientProvider client={api}>
          <AuthSessionContext.Provider value={session}>
            <Harness />
          </AuthSessionContext.Provider>
        </ApiClientProvider>
      </QueryClientProvider>,
    )
  })
  assert.equal(host.querySelector('[data-testid="can-post"]')?.textContent, 'false')
  assert.equal(host.querySelector('[data-testid="post-refusal"]')?.textContent, 'join-to-post')

  await act(async () => {
    await triggerJoin!()
  })

  assert.equal(host.querySelector('[data-testid="can-post"]')?.textContent, 'true')
  assert.equal(host.querySelector('[data-testid="post-refusal"]')?.textContent, 'none')
  assert.equal(host.querySelector('[data-testid="should-join"]')?.textContent, 'false')
  assert.equal(cache.getQueryData<ChannelRecord>(channelKeys.detail(PUBLIC_CHANNEL_ID))?.viewerIsMember, true)
})

test('requesting access on a locked protected channel immediately shows disabled confirmation state', async (t) => {
  const { cache, host, root } = mountDom(t)
  let requested = false

  const makeEntry = (accessRequestState: 'available' | 'pending'): Extract<ChannelDirectoryEntry, { access: 'limited' }> => ({
    access: 'limited',
    accessRequestState,
    description: null,
    id: PROTECTED_CHANNEL_ID,
    label: 'qa-protected',
    members: [],
    projectName: 'Standalone channels',
    teamName: 'Fullsend',
    visibility: 'protected',
  })

  const api = {
    get: async (path: string) => {
      if (path === `/api/v1/messaging/channels/${PROTECTED_CHANNEL_ID}`) {
        return makeEntry(requested ? 'pending' : 'available')
      }
      if (path === '/api/v1/messaging/channels/locked') return []
      throw new Error(`Unexpected GET ${path}`)
    },
    post: async (path: string) => {
      if (path === `/api/v1/messaging/channels/${PROTECTED_CHANNEL_ID}/access-requests`) {
        requested = true
        return undefined
      }
      throw new Error(`Unexpected POST ${path}`)
    },
  } as unknown as ApiClient

  const Harness = () => {
    const query = useChannelById(PROTECTED_CHANNEL_ID)
    const entry = query.data && 'access' in query.data ? query.data : makeEntry('available')
    return <PrivateChannelDoor entry={entry} />
  }

  await act(async () => {
    root.render(
      <QueryClientProvider client={cache}>
        <ApiClientProvider client={api}>
          <AuthSessionContext.Provider value={session}>
            <Harness />
          </AuthSessionContext.Provider>
        </ApiClientProvider>
      </QueryClientProvider>,
    )
  })

  const initialButton = host.querySelector('button')
  assert.ok(initialButton)
  assert.equal(initialButton.disabled, false)
  assert.equal(initialButton.textContent, 'Request access')

  await act(async () => {
    initialButton.click()
  })

  const confirmedButton = host.querySelector('button')
  assert.ok(confirmedButton)
  assert.equal(confirmedButton.disabled, true, 'button must be disabled after 204')
  assert.equal(confirmedButton.textContent, 'Access requested')
  assert.equal(
    host.querySelector('[role="status"]')?.textContent,
    'Your request was sent. Any channel member can grant access.',
  )
  const cachedDetail = cache.getQueryData<Extract<ChannelDirectoryEntry, { access: 'limited' }>>(
    channelKeys.detail(PROTECTED_CHANNEL_ID),
  )
  assert.equal(cachedDetail?.accessRequestState, 'pending')
})
