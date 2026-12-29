import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import type { AgentCardPresenter } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, Outlet, RouterProvider, useLocation, useNavigate } from 'react-router-dom'
import { AlertRow } from '../../src/components/shared/AlertRow'
import { navigateToAlert, type UserAlertRecord } from '../../src/facades/alerts/hooks'
import { useTrackLocationKey } from '../../src/navigation/redirect'
import { AgentPageHeader } from '../../src/components/features/agents/page/AgentPageHeader'
import { AgentCardMessage } from '../../src/components/features/channels/AgentCardMessage'
import { ThreadReplyPanel } from '../../src/components/features/channels/thread-panel/ThreadReplyPanel'
import { useReplyThread } from '../../src/components/features/channels/useReplyThread'
import type { AgentRecord, ChannelRecord, ThreadMessageRecord } from '../../src/lib/api-client'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import '../../src/providers/notifications.css'

const id = (tail: string) => `00000000-0000-4000-8000-${tail.padStart(12, '0')}`
const channel = { id: id('1'), defaultThreadId: id('2'), label: 'Hotel Researcher', type: 'dm', visibility: 'private',
  viewerCanPost: true, personalAssistantPresences: [] } as unknown as ChannelRecord
const agent = { id: id('3'), name: 'Packaging Scout', role: 'Packaging research', visibility: 'team',
  channelIds: [], systemManaged: false, status: 'active' } as unknown as AgentRecord
const laundryRoot = id('10')
const secretRoot = id('11')
const refusedRoot = id('12')
const laundryCard = id('20')
const secretCard = id('21')
const baseCard: AgentCardPresenter = {
  action: 'respond', actions: [{ key: 'send', label: 'Send', style: 'primary', submits: true },
    { key: 'cancel', label: 'Cancel', style: 'secondary', submits: false }],
  agentId: agent.id, agentName: 'Hotel Researcher', blocks: [], browserLogin: null, cardId: laundryCard,
  expiresAt: null, messageId: laundryRoot, resolution: null, service: null, status: 'open',
  threadId: channel.defaultThreadId, title: 'Laundry requirements', waitingFor: [],
}
const laundry: AgentCardPresenter = { ...baseCard, blocks: [
  { type: 'input', input: 'text', key: 'hotel', label: 'Hotel name', required: true },
  { type: 'input', input: 'number', key: 'rooms', label: 'Room count', required: true },
  { type: 'input', input: 'textarea', key: 'needs', label: 'Laundry needs', required: true },
] }
const secret: AgentCardPresenter = { ...baseCard, cardId: secretCard, messageId: secretRoot,
  title: 'Save a service credential', threadId: id('4'), blocks: [{ type: 'secret', key: 'api-key', label: 'Service API key',
    delivery: 'store', destinationLabel: 'Your Secrets' }] as AgentCardPresenter['blocks'] }
const messages = new Map([laundry, secret].map((card) => [card.messageId, {
  id: card.messageId, threadId: card.threadId, agentId: agent.id, role: 'assistant',
  content: '', createdAt: '2026-10-07T12:00:00Z', reactions: [], attachmentCount: 0,
  metadata: { agentCard: { cardId: card.cardId, schemaVersion: 1 } },
} as ThreadMessageRecord]))
const served = new Map([laundry, secret].map((card) => [card.cardId, card]))
const mentionRoot = id('30')
const mentionReply = id('31')
const plainMessage = (messageId: string, content: string, createdAt: string, rootMessageId: string | null) => ({
  id: messageId, threadId: channel.defaultThreadId, agentId: agent.id, role: 'assistant', content,
  createdAt, rootMessageId, reactions: [], attachmentCount: 0, metadata: {},
} as ThreadMessageRecord)
messages.set(mentionRoot, plainMessage(mentionRoot, 'Morning Joke needs your attention.', '2026-10-09T10:00:00Z', null))
const oldReply = plainMessage(mentionReply, 'Ondrej, please choose a new model.', '2026-10-10T10:00:00Z', mentionRoot)
const recentReplies = Array.from({ length: 45 }, (_, index) => plainMessage(id(String(100 + index)),
  `Later reply ${index + 1}: conversation context after the mention.`, '2026-10-11T10:00:00Z', mentionRoot))
const mentionAlert: UserAlertRecord = { id: id('40'), kind: 'mention', channelId: channel.id, channelLabel: 'random',
  threadId: channel.defaultThreadId, messageId: mentionReply, rootMessageId: mentionRoot,
  actorDisplayName: 'Morning Joke', actorAgentId: agent.id, actorUserId: null,
  createdAt: '2026-10-10T10:00:00Z', readAt: null, projectId: null, taskId: null, knowledgePageId: null,
  triggerId: null, boardSourceId: null, workflowRunId: null, callId: null, metadata: null }
let failOlder = false
Object.assign(window, { __mentionFailOlder: (value: boolean) => { failOlder = value } })
const historyReads: string[] = []
Object.assign(window, { __mentionHistoryReads: historyReads })
const calls: Array<{ path: string; body: unknown }> = []
let delay = false
let denyDm = false
Object.assign(window, { __conversationCalls: calls, __conversationDelay: (value: boolean) => { delay = value },
  __conversationDenyDm: (value: boolean) => { denyDm = value } })
const wait = () => new Promise((resolve) => setTimeout(resolve, delay ? 650 : 0))
const client = {
  get: async (path: string) => {
    if (path.includes('/messages/')) {
      await wait()
      const root = path.split('/').at(-1) ?? ''
      if (root === refusedRoot) throw new ApiClientError('Unavailable', 'MESSAGE_NOT_FOUND', 404)
      return { message: messages.get(root) }
    }
    if (path.startsWith('/api/v1/agents/agent-cards/')) return served.get(path.split('/').at(-1) ?? '')
    if (path.includes('/integrations/')) return []
    if (path.includes('/settings')) return { settings: [] }
    return []
  },
  getPage: async (path: string) => {
    if (!path.includes(mentionRoot)) return { data: [], meta: { hasMore: false } }
    historyReads.push(path)
    await new Promise((resolve) => setTimeout(resolve, 150))
    const older = new URL(path, 'http://fixture').searchParams.has('before')
    if (older && failOlder) throw new ApiClientError('Offline', 'NETWORK_ERROR', 503)
    return { data: older ? [oldReply] : recentReplies,
      meta: { hasMore: !older, nextCursor: older ? null : 'older-mentions' } }
  },
  post: async (path: string, body: unknown) => {
    calls.push({ path, body })
    if (path === '/api/v1/messaging/channels/conversations') {
      await wait()
      if (denyDm) throw new ApiClientError('Denied', 'INVALID_CONVERSATION_RECIPIENTS', 403)
      return channel
    }
    return { status: 'resolved' }
  },
  patch: async () => ({}), delete: async () => ({}), put: async () => ({}),
} as unknown as ApiClient
const session = { token: null, me: null, sessionState: 'authenticated' } as AuthSessionContextValue
const RootSwitch = () => {
  const navigate = useNavigate()
  const location = useLocation()
  useTrackLocationKey()
  return <><p data-testid="conversation-location">{location.pathname}</p>
    <div data-testid="mention-alerts">
      <AlertRow alert={mentionAlert} onOpen={() => { navigateToAlert(navigate, mentionAlert) }} />
      <AlertRow alert={{ ...mentionAlert, messageId: mentionRoot, createdAt: '2026-10-09T10:00:00Z' }}
        onOpen={() => { navigateToAlert(navigate, { ...mentionAlert, messageId: mentionRoot }) }} />
      <AlertRow alert={{ ...mentionAlert, messageId: id('99'), createdAt: '2026-10-08T10:00:00Z' }}
        onOpen={() => { navigateToAlert(navigate, { ...mentionAlert, messageId: id('99') }) }} />
    </div>
    <div data-testid="background-root" data-message-id={mentionRoot}>Morning Joke needs your attention.</div>
    <nav aria-label="Fixture conversations" className="flex flex-wrap gap-3 p-3">
      {[[laundryRoot, 'Laundry'], [secretRoot, 'Secret'], [refusedRoot, 'Unavailable']].map(([root, label]) =>
        <button key={root} onClick={() => void navigate(`/channels/${channel.id}/threads/${id(root === laundryRoot ? '2' : '4')}/replies/${root}`)}
          type="button">{label}</button>)}
      <button onClick={() => void navigate(`/admin/agents/${agent.id}`)} type="button">Agent page</button>
    </nav></>
}
const Reply = () => {
  const location = useLocation()
  const mentioning = location.pathname.endsWith(mentionRoot)
  const room = mentioning ? { ...channel, label: 'random' } : channel
  const author = mentioning ? { ...agent, name: 'Morning Joke' } : agent
  const thread = useReplyThread({ activeChannel: room, agents: [author], channelUsers: [] })
  return <ThreadReplyPanel key={`${thread.activeThreadId}:${thread.openRootMessageId}`}
    activeChannel={room} agentMap={new Map([[author.id, author]])} channelUsers={[]} conversationPendingMessages={[]}
    hasRespondingAgent={false}
    isPersonalAssistantConversation={false} isExternalAgentConversation={false}
    meAvatar={{}} meDisplayName="Employee" meUserId={id('5')} mentionEntities={[]} pendingMessages={[]}
    renderContent={(text) => text} thread={thread} token={null} />
}
const Frame = () => {
  const location = useLocation()
  const mentioning = location.pathname.endsWith(mentionRoot)
  return <LocalBackProvider><ToastProvider>
  <main className={`h-screen bg-[var(--main)] text-[var(--tx)] ${mentioning ? 'flex flex-col' : ''}`}>
    <RootSwitch /><Outlet />
    {!mentioning && <div data-testid="standalone-form" className="max-w-lg p-4">
      <AgentCardMessage metadata={{ agentCard: { cardId: laundryCard, schemaVersion: 1 } }} />
    </div>}
  </main>
</ToastProvider></LocalBackProvider>
}
const router = createMemoryRouter([{ element: <Frame />, children: [
  { path: '/admin/agents/:agentId', element: <AgentPageHeader agent={agent} builtIn={false} canEdit={false} onBack={() => undefined} /> },
  { path: '/channels/:channelId/threads/:threadId/replies/:rootMessageId', element: <Reply /> },
  { path: '/channels/:channelId/threads/:threadId', element: <p>Selected conversation</p> },
  { path: '/channels/:channelId', element: <p>Agent conversation home</p> },
] }], { initialEntries: [`/admin/agents/${agent.id}`] })
export const mountConversationUi = () => createRoot(document.getElementById('root')!).render(
  <AuthSessionContext.Provider value={session}><QueryClientProvider client={new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity }, mutations: { retry: false } },
  })}><ApiClientProvider client={client}><RouterProvider router={router} />
  </ApiClientProvider></QueryClientProvider></AuthSessionContext.Provider>,
)
