import { createRoot } from 'react-dom/client'
import { createMemoryRouter, Outlet, RouterProvider, useNavigate } from 'react-router-dom'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { ShellStateProvider } from '../../src/providers/ShellStateContext'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { ChannelComposer } from '../../src/components/features/channels/ChannelComposer'
import { ChannelMessageFeed } from '../../src/components/features/channels/ChannelMessageFeed'
import { ComposerOversizePasteDialog } from '../../src/components/features/channels/ConversationPane'
import { buildFeedItems } from '../../src/components/features/channels/channel-feed'
import { useThreadMessages } from '../../src/facades/threads/hooks'
import { threadKeys } from '../../src/facades/threads/keys'
import { NO_MENTION_INVITE } from '../../src/components/features/channels/useMentionInviteGate'
import { channelComposerDraftKey } from '../../src/components/features/channels/composer-draft'
import { useChannelComposer } from '../../src/components/features/channels/useChannelComposer'
import { ChannelConversationComposePage } from '../../src/pages/ChannelConversationComposePage'
import type { ChannelRecord, ThreadMessageRecord } from '../../src/lib/api-client'
import { ChannelRecordSchema, CHAT_MESSAGE_MAX_CHARS } from '@nessie/schemas'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

const stateKey = 'nessie.e2e.composer-send-recovery'
let directory = new URLSearchParams(window.location.search).get('directory')
let releaseDirectory: () => void
const directoryReady = new Promise<void>(resolve => { releaseDirectory = resolve })
let failStart = new URLSearchParams(window.location.search).has('failStart')
const currentUser = {
  id: 'fixture-viewer',
  displayName: 'Alex Example',
  email: 'alex@example.test',
  role: 'owner',
}
const recipient = {
  id: 'fixture-recipient',
  displayName: 'Taylor Example',
  email: 'taylor@example.test',
  role: 'member',
}
const channel = ChannelRecordSchema.parse({
  createdAt: '2026-10-04T10:00:00.000Z',
  defaultThreadId: '30000000-0000-4000-8000-000000000002',
  id: '30000000-0000-4000-8000-000000000001',
  label: 'New chat',
  organizationId: '30000000-0000-4000-8000-000000000003',
  projectId: '30000000-0000-4000-8000-000000000004',
  projectName: 'Composer recovery',
  scope: 'project',
  teamId: '30000000-0000-4000-8000-000000000005',
  teamName: 'Composer recovery',
  type: 'standard',
  updatedAt: '2026-10-04T10:00:00.000Z',
  viewerCanManage: true,
  viewerCanManageAgents: true,
  viewerIsMember: true,
  visibility: 'public',
}) satisfies ChannelRecord
const existingChannel = ChannelRecordSchema.parse({
  ...channel,
  id: '30000000-0000-4000-8000-000000000006',
  label: 'Existing chat',
  type: 'dm',
})

type StoredFixture = {
  acceptedMessages: Record<string, ThreadMessageRecord>
  channelCreates: Array<{ agentIds: string[]; userIds: string[] }>
  channelsByRecipients: Record<string, { id: string; defaultThreadId: string }>
  messageRequests: Array<{ path: string; body: Record<string, unknown> }>
  nextMessageIsDeferred?: boolean
  acceptedCount: number
}

declare global {
  interface Window {
    __composerRecoveryFixture: {
      messageLimit: number
      readState: () => StoredFixture
      discarded: string[]
      resolvePendingMessage: () => void
      releaseDirectory: () => void
      holdHistory: () => void
      releaseHistory: () => void
      pendingHistoryCount: () => number
      refreshHistory: (threadId: string) => void
    }
  }
}

const readState = (): StoredFixture => {
  try {
    return JSON.parse(localStorage.getItem(stateKey) ?? '') as StoredFixture
  } catch {
    return {
      acceptedCount: 0,
      acceptedMessages: {},
      channelCreates: [],
      channelsByRecipients: {},
      messageRequests: [],
    }
  }
}
const writeState = (state: StoredFixture) => localStorage.setItem(stateKey, JSON.stringify(state))
let pendingMessageResolve: (() => void) | null = null
let historyHeld = false
let pendingHistory: Array<() => void> = []

Object.assign(window, {
  __composerRecoveryFixture: {
    messageLimit: CHAT_MESSAGE_MAX_CHARS,
    readState,
    discarded: [],
    resolvePendingMessage: () => pendingMessageResolve?.(),
    releaseDirectory: () => releaseDirectory(),
    holdHistory: () => { historyHeld = true },
    releaseHistory: () => {
      historyHeld = false
      const reads = pendingHistory
      pendingHistory = []
      reads.forEach((resolve) => resolve())
    },
    pendingHistoryCount: () => pendingHistory.length,
    refreshHistory: (threadId: string) => {
      void queries.invalidateQueries({ queryKey: threadKeys.messages(threadId) })
    },
  },
})

const apiClient = {
  delete: async (path: string) => { window.__composerRecoveryFixture.discarded.push(path) },
  get: async (path: string) => {
    if (path === '/api/v1/billing-platform/billing/capability') return {
      canManageBilling: true, canReadTeamUsage: false, canReadStatement: true,
      scope: { userId: currentUser.id, organisationId: channel.organizationId,
        teamId: channel.teamId, tokenVersion: 7 },
    }
    const source = path === '/api/v1/identity/users' ? 'people'
      : path === '/api/v1/agents?scope=all' ? 'agents' : null
    if (source && directory === `hold-${source}`) await directoryReady
    if (source && directory === source) {
      directory = null
      throw new Error('Directory offline')
    }
    if (path === '/api/v1/identity/users') return [currentUser, directory === 'inactive'
      ? { ...recipient, deactivatedAt: '2026-12-27T00:00:00Z' } : recipient]
    if (path === '/api/v1/agents?scope=all') return []
    return []
  },
  getPage: async (path: string) => {
    const threadId = path.split('/')[5]
    const snapshot = { data: Object.values(readState().acceptedMessages)
      .filter((message) => message.threadId === threadId), meta: { hasMore: false, nextCursor: null } }
    if (!historyHeld) return snapshot
    return new Promise((resolve) => { pendingHistory.push(() => resolve(snapshot)) })
  },
  patch: async () => undefined,
  post: async (path: string, body: unknown) => {
    const state = readState()
    if (path === '/api/v1/messaging/channels/conversations') {
      const input = body as { agentIds?: string[]; userIds?: string[] }
      const request = {
        agentIds: [...(input.agentIds ?? [])].sort(),
        userIds: [...(input.userIds ?? [])].sort(),
      }
      const key = JSON.stringify(request)
      state.channelCreates.push(request)
      if (failStart) {
        failStart = false
        writeState(state)
        throw new TypeError('Conversation lookup unavailable')
      }
      const created = state.channelsByRecipients[key] ?? channel
      state.channelsByRecipients[key] = created
      writeState(state)
      return created
    }
    if (path.endsWith('/messages')) {
      const requestBody = body as Record<string, unknown>
      state.messageRequests.push({ body: requestBody, path })
      const key = String(requestBody.clientMessageId)
      const accepted = state.acceptedMessages[key]
      if (accepted) {
        writeState(state)
        return { message: accepted, pendingAgentInvites: [] }
      }
      const message: ThreadMessageRecord = {
        content: String(requestBody.content), id: `accepted-${state.acceptedCount + 1}`,
        createdAt: new Date().toISOString(), role: 'user', userId: currentUser.id,
        threadId: path.split('/')[5]!, rootMessageId: null, reactions: [], attachmentCount: 0,
      }
      state.acceptedMessages[key] = message
      state.acceptedCount += 1
      const deferred = state.nextMessageIsDeferred === true
      state.nextMessageIsDeferred = false
      writeState(state)
      if (deferred) {
        return new Promise((resolve) => {
          pendingMessageResolve = () => {
            pendingMessageResolve = null
            resolve({ message, pendingAgentInvites: [] })
          }
        })
      }
      // The fixture records acceptance before simulating a lost HTTP response.
      throw new TypeError('simulated offline response after acceptance')
    }
    return undefined
  },
  postPage: async () => ({ data: [], meta: {} }),
  put: async () => undefined,
} as unknown as ApiClient

const session = {
  me: {
    auth: { autoRedirectToSso: false, providerId: 'fixture', providerType: 'local-bootstrap' },
    user: { ...currentUser, roleIds: ['owner'], preferences: {} },
    context: { organizationId: channel.organizationId, teamId: channel.teamId },
    session: { sessionId: 'fixture-session' },
  },
  token: 'fixture-token',
} as unknown as AuthSessionContextValue
const queries = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })
const noAction = () => undefined
const shellState = {
  openDrawer: noAction,
  onLogout: noAction,
  onCreateAgent: noAction,
  onCreateChannel: noAction,
  onSelectAgent: noAction,
  shellItems: { items: [], handlers: {} },
  rootItemsEnabled: false,
  teamLabel: 'Fixture team',
  controls: { team: null, account: null },
} as never

const ExistingComposer = ({ activeChannel = existingChannel, title = 'Existing chat' }: {
  activeChannel?: ChannelRecord; title?: string
}) => {
  const threadId = activeChannel === existingChannel ? 'fixture-existing-thread' : channel.defaultThreadId
  const history = useThreadMessages(threadId)
  const composer = useChannelComposer({
    activeChannel,
    activeThreadId: threadId,
    currentUserId: currentUser.id,
    draftKey: channelComposerDraftKey(activeChannel.id),
  })
  return (
    <main className="min-h-screen bg-[var(--main)] p-5 text-[color:var(--tx)]">
      <h1 className="mb-4 text-xl font-semibold">{title}</h1>
      <div id="fixture-feed">
        <ChannelMessageFeed
          channelId={activeChannel.id} threadId={threadId}
          feedItems={buildFeedItems(history.data)} optimisticMessages={composer.optimisticMessages}
          pendingMessages={[]} agentMap={new Map()} agentById={new Map()}
          meDisplayName={currentUser.displayName} meUserId={currentUser.id} meAvatar={{}}
          token={null} isPersonalAssistantConversation={false} renderContent={(text) => text}
          editingMessageId={null} editingContent="" updatePending={false}
          onStartEdit={noAction} onChangeEditingContent={noAction} onSubmitEdit={noAction}
          onCancelEdit={noAction} onAddReaction={noAction} onConfirmDelete={noAction}
          onSelectAgent={noAction} onSelectUser={noAction} resolveThreadParticipant={() => null}
        />
      </div>
      <ChannelComposer
        canSetGoal
        attachments={composer.attachments}
        hasUnresolvedAttempt={composer.hasUnresolvedAttempt}
        inviteErrors={composer.inviteErrors}
        invitingAgentId={composer.invitingAgentId}
        isSendPending={composer.isSendPending}
        mentionEntities={[{ type: 'agent', trigger: '@', name: 'Goal helper',
          id: '30000000-0000-4000-8000-000000000007',
          principalUserId: '30000000-0000-4000-8000-000000000008' }]}
        mentionInvite={NO_MENTION_INVITE}
        mentionRef={composer.mentionRef}
        message={composer.message}
        onChangeMessage={composer.setMessage}
        onDismissPendingAgent={composer.dismissPendingAgent}
        onDismissSecretCapture={composer.dismissSecretCapture}
        onInsertAtSign={() => composer.mentionRef.current?.insertAtSign()}
        onInsertEmoji={composer.insertEmoji}
        onInsertHashSign={() => composer.mentionRef.current?.insertHashSign()}
        onInvitePendingAgent={composer.invitePendingAgent}
        onOversizePaste={composer.setOversizePaste}
        onSubmitForm={composer.sendMessageSubmit}
        onSubmitText={(text, mentions) => { void composer.sendText(text, mentions) }}
        onConfirmSecretCapture={composer.confirmSecretCapture}
        pendingAgentInvites={composer.pendingAgentInvites}
        placeholder="Write a message"
        secretCapture={composer.secretCapture}
        sendError={composer.sendError}
      />
      <ComposerOversizePasteDialog composer={composer} />
    </main>
  )
}

const Home = () => {
  const navigate = useNavigate()
  return (
    <main className="min-h-screen bg-[var(--main)] p-5 text-[color:var(--tx)]">
      <h1 className="mb-4 text-xl font-semibold">Channels</h1>
      <button className="admin-button admin-button-primary" onClick={() => navigate('/channels/new')}>
        New message
      </button>
      <button className="admin-button admin-button-secondary ml-2" onClick={() => navigate('/existing')}>
        Existing chat
      </button>
    </main>
  )
}

const router = createMemoryRouter([
  {
    element: (
      <ShellStateProvider value={shellState}>
        <LocalBackProvider>
          <PhoneNavigationProvider><Outlet /></PhoneNavigationProvider>
        </LocalBackProvider>
      </ShellStateProvider>
    ),
    children: [
      { element: <Home />, path: '/channels' },
      { element: <ChannelConversationComposePage />, path: '/channels/new' },
      { element: <ExistingComposer />, path: '/existing' },
      { element: <ExistingComposer activeChannel={channel} title="Message delivered" />,
        path: '/channels/:channelId/threads/:threadId' },
      { element: <main><h1>Outside conversation</h1></main>, path: '/away' },
    ],
  },
], { initialEntries: [new URLSearchParams(window.location.search).get('path') ?? '/channels/new'] })

activateTeamContent({
  apiOrigin: 'http://fixture.example',
  organizationId: 'fixture-org',
  teamId: 'fixture-team',
  userId: currentUser.id,
})

await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <AuthSessionContext.Provider value={session}>
    <QueryClientProvider client={queries}>
      <ApiClientProvider client={apiClient}>
        <ToastProvider><RouterProvider router={router} /></ToastProvider>
      </ApiClientProvider>
    </QueryClientProvider>
  </AuthSessionContext.Provider>,
)
