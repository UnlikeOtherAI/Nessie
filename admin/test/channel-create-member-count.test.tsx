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
  type ChannelRecord,
} from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { JSDOM } from 'jsdom'
import * as React from 'react'
import { act } from 'react'
import { createRoot } from 'react-dom/client'

import { useChannelParticipants } from '../src/components/features/channels/workspace/useChannelParticipants.js'
import { useCreateChannel, useJoinChannel } from '../src/facades/channels/hooks.js'
import { useUsers } from '../src/facades/users/hooks.js'
import { userKeys } from '../src/facades/users/keys.js'
import type { UserRecord } from '../src/lib/api-client.js'
import { AuthSessionContext, type AuthSessionContextValue } from '../src/providers/auth-session-context.js'
import { installLoginRecoveryDom } from './support/login-recovery-dom.js'

const CREATOR_ID = parseUserId('11000000-0000-4000-8000-000000000001')
const COLLEAGUE_ID = parseUserId('11000000-0000-4000-8000-000000000002')
const CREATED_CHANNEL_ID = parseChannelId('22000000-0000-4000-8000-000000000001')
const PUBLIC_CHANNEL_ID = parseChannelId('22000000-0000-4000-8000-000000000002')

const makeChannel = (id: ChannelRecord['id'], label: string): ChannelRecord => ({
  id,
  defaultThreadId: parseThreadId('33000000-0000-4000-8000-000000000001'),
  dashboardId: null,
  label,
  slug: label,
  type: 'standard',
  dmUserId: null,
  isGroupDm: false,
  visibility: 'public',
  adminOnlyPosting: false,
  mandatoryAnnouncements: false,
  organizationId: parseOrganizationId('44000000-0000-4000-8000-000000000001'),
  scope: 'standalone',
  projectId: parseProjectId('55000000-0000-4000-8000-000000000001'),
  projectName: 'Standalone channels',
  teamId: parseTeamId('66000000-0000-4000-8000-000000000001'),
  teamName: null,
  unreadCount: 0,
  lastMessageAt: null,
  topic: null,
  description: null,
  decisionPolicy: null,
  archivedAt: null,
  viewerIsMember: true,
  viewerCanManage: true,
  viewerCanManageAgents: true,
  viewerCanConfigureAnnouncements: true,
  viewerCanPost: true,
  createdAt: '2026-12-20T00:00:00.000Z',
  updatedAt: '2026-12-20T00:00:00.000Z',
})

const makeUser = (id: UserRecord['id'], displayName: string, channelIds: ChannelRecord['id'][] = []): UserRecord => ({
  id,
  email: `${displayName.toLowerCase()}@example.com`,
  displayName,
  role: 'owner',
  channelIds,
  createdAt: '2026-12-20T00:00:00.000Z',
  updatedAt: '2026-12-20T00:00:00.000Z',
})

test('creating or joining a channel immediately includes the current user in channelUsers and invalidates users', async (t) => {
  const dom = new JSDOM('<html><body><main></main></body></html>', { url: 'https://nessie.test/' })
  const restore = installLoginRecoveryDom(dom)
  const previousReact = Object.getOwnPropertyDescriptor(globalThis, 'React')
  Object.defineProperty(globalThis, 'React', { value: React, configurable: true })
  const host = dom.window.document.querySelector('main')!
  const root = createRoot(host)
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 5 * 60 * 1000, gcTime: Infinity } },
  })
  t.after(async () => {
    await act(() => root.unmount())
    cache.clear()
    if (previousReact) Object.defineProperty(globalThis, 'React', previousReact)
    else Reflect.deleteProperty(globalThis, 'React')
    restore()
    dom.window.close()
  })

  const createdChannel = makeChannel(CREATED_CHANNEL_ID, 'qa-pass1')
  const joinedChannel = makeChannel(PUBLIC_CHANNEL_ID, 'general-public')
  let serverUsers: UserRecord[] = [
    makeUser(CREATOR_ID, 'Alice'),
    makeUser(COLLEAGUE_ID, 'Bob'),
  ]
  let usersFetchCount = 0

  const api = {
    get: async (path: string) => {
      if (path === '/api/v1/identity/users') {
        usersFetchCount += 1
        return serverUsers
      }
      if (path === `/api/v1/messaging/channels/${CREATED_CHANNEL_ID}`) {
        return { access: 'full', channel: createdChannel, viewerIsMember: true }
      }
      throw new Error(`Unexpected GET ${path}`)
    },
    post: async (path: string) => {
      if (path === '/api/v1/messaging/channels') {
        serverUsers = [
          makeUser(CREATOR_ID, 'Alice', [CREATED_CHANNEL_ID]),
          makeUser(COLLEAGUE_ID, 'Bob'),
        ]
        return createdChannel
      }
      if (path === `/api/v1/messaging/channels/${PUBLIC_CHANNEL_ID}/join`) {
        serverUsers = [
          makeUser(CREATOR_ID, 'Alice', [CREATED_CHANNEL_ID, PUBLIC_CHANNEL_ID]),
          makeUser(COLLEAGUE_ID, 'Bob'),
        ]
        return joinedChannel
      }
      throw new Error(`Unexpected POST ${path}`)
    },
  } as unknown as ApiClient

  const session = {
    me: { user: { id: CREATOR_ID }, context: { teamId: '66000000-0000-4000-8000-000000000001' } },
  } as unknown as AuthSessionContextValue

  let triggerCreate: (() => Promise<ChannelRecord>) | null = null
  let triggerJoin: (() => Promise<ChannelRecord>) | null = null

  const Harness = ({ activeChannel }: { activeChannel: ChannelRecord | null }) => {
    const { data: allUsers = [] } = useUsers()
    const { channelUsers } = useChannelParticipants(activeChannel, [], allUsers)
    const createChannel = useCreateChannel()
    const joinChannel = useJoinChannel()
    triggerCreate = () => createChannel.mutateAsync({ label: 'qa-pass1', scope: 'standalone', visibility: 'public' })
    triggerJoin = () => joinChannel.mutateAsync({ channelId: PUBLIC_CHANNEL_ID })
    return (
      <div>
        <span data-testid="member-count">{channelUsers.length}</span>
        <span data-testid="member-names">{channelUsers.map((user) => user.displayName).join(',')}</span>
      </div>
    )
  }

  const render = (activeChannel: ChannelRecord | null) => act(async () => {
    root.render(
      <QueryClientProvider client={cache}>
        <ApiClientProvider client={api}>
          <AuthSessionContext.Provider value={session}>
            <Harness activeChannel={activeChannel} />
          </AuthSessionContext.Provider>
        </ApiClientProvider>
      </QueryClientProvider>,
    )
  })

  // Initial mount caches `/api/v1/identity/users` with 5-minute staleTime (matching production).
  await render(null)
  assert.equal(usersFetchCount, 1)

  // Create a channel and immediately navigate to it.
  await act(async () => {
    await triggerCreate!()
  })
  await render(createdChannel)

  assert.equal(host.querySelector('[data-testid="member-count"]')?.textContent, '1')
  assert.equal(host.querySelector('[data-testid="member-names"]')?.textContent, 'Alice')
  assert.ok(usersFetchCount >= 2, 'creating a channel must invalidate and refetch userKeys.all')
  const cachedCreator = cache.getQueryData<UserRecord[]>(userKeys.all)?.find((u) => u.id === CREATOR_ID)
  assert.ok(cachedCreator?.channelIds.includes(CREATED_CHANNEL_ID))

  // Join another public channel and verify immediate membership update + invalidation.
  const fetchesBeforeJoin = usersFetchCount
  await act(async () => {
    await triggerJoin!()
  })
  await render(joinedChannel)

  assert.equal(host.querySelector('[data-testid="member-count"]')?.textContent, '1')
  assert.equal(host.querySelector('[data-testid="member-names"]')?.textContent, 'Alice')
  assert.ok(usersFetchCount > fetchesBeforeJoin, 'joining a channel must invalidate and refetch userKeys.all')
})
