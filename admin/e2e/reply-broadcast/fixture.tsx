import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { ChannelRecordSchema } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRef } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { ThreadInboxCard } from '../../src/pages/channels/ThreadInboxCard'
import { ThreadReplyPanel } from '../../src/components/features/channels/thread-panel/ThreadReplyPanel'
import { useReplyThread } from '../../src/components/features/channels/useReplyThread'
import type { ThreadActivity } from '../../src/facades/threads/activity-hooks'
import type { ThreadMessageRecord } from '../../src/lib/api-client'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { PhoneNavigationProvider } from '../../src/layouts/admin-shell/PhoneNavigationProvider'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { activateTeamContent } from '../../src/lib/team-content-context'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

// These are the production consumers, composer, feed, query hooks and draft
// store. Only the remote API is substituted; send extras are observed there.
const id = (n: number) => `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const scenario = new URLSearchParams(location.search).get('scenario')
const viewer = { id: id(6), displayName: 'Alex Example', channelIds: [id(1)] }
const channel = ChannelRecordSchema.parse({
  id: id(1), defaultThreadId: id(2), label: 'design', type: 'standard', visibility: 'public',
  organizationId: id(3), projectId: id(4), teamId: id(5), projectName: 'Nessie', teamName: 'Design',
  viewerCanPost: scenario !== 'read-only', adminOnlyPosting: scenario === 'read-only',
  viewerCanManage: true, viewerCanManageAgents: true, viewerIsMember: true,
  createdAt: '2026-10-23T09:00:00Z', updatedAt: '2026-10-23T09:00:00Z',
})
const root: ThreadMessageRecord = {
  id: id(7), threadId: id(2), userId: viewer.id, role: 'user',
  content: 'The shared controls are ready for review. Can you check the reply flow?',
  createdAt: '2026-10-23T09:00:00Z', reactions: [], attachmentCount: 0, metadata: {},
  author: { id: viewer.id, displayName: viewer.displayName },
}
const reply = { ...root, id: id(8), rootMessageId: root.id,
  content: 'I will check both the inbox and the channel thread.', createdAt: '2026-10-23T09:01:00Z' }
const activity: ThreadActivity = {
  rootMessageId: root.id, threadId: id(2), threadTitle: null, threadAgentId: null,
  channelId: channel.id, channelLabel: channel.label,
  root: { id: root.id, content: root.content, createdAt: root.createdAt },
  latestReply: { id: reply.id, content: reply.content, createdAt: reply.createdAt }, replyCount: 1, unread: false,
}
const delivered: ThreadMessageRecord[] = [reply]
if (scenario === 'deleted') root.deletedAt = '2026-10-23T09:02:00Z'
if (scenario === 'announcement') root.requiresConfirmation = true
const reads = { root: 0, replies: 0 }
const deletions: string[] = []
const delivery = new URLSearchParams(location.search).get('delivery')
const requests: Array<Record<string, unknown>> = []
const reactionRequests: Array<{ messageId: string; emoji: string }> = []
let release: (() => void) | undefined
let reject: (() => void) | undefined
Object.assign(window, { __replyBroadcast: {
  requests, reactionRequests, reads, deletions, release: () => release?.(), fail: () => reject?.(),
} })
const client = {
  get: async (path: string) => {
    if (path === `/api/v1/messaging/messages/${root.id}/confirmation-status`) {
      return {
        canRemind: true, seen: [], unseen: [],
        acknowledged: [{
          id: id(20), displayName: 'Morgan Example', seenAt: '2026-10-23T09:05:00Z',
          acknowledgedAt: '2026-10-23T09:06:00Z', reminderSent: false, reminderPending: false, reminderError: null,
        }],
      }
    }
    if (path.endsWith(`/messages/${root.id}`)) {
      reads.root += 1
      if (scenario === 'root-error' && reads.root === 1) throw new Error('Synthetic root read failure')
      return { message: structuredClone(root) }
    }
    if (path === '/api/v1/identity/users') return [viewer]
    return []
  },
  getPage: async (path: string) => {
    if (path.includes(`rootMessageId=${root.id}`)) {
      reads.replies += 1
      if (scenario === 'replies-error' && reads.replies === 1) throw new Error('Synthetic reply read failure')
      return { data: structuredClone(delivered), meta: { hasMore: false, nextCursor: null } }
    }
    return { data: [], meta: { hasMore: false, nextCursor: null } }
  },
  post: async (path: string, body: Record<string, unknown>) => {
    if (path.endsWith('/reactions')) {
      const messageId = path.split('/').at(-2)
      const message = [root, ...delivered].find(entry => entry.id === messageId)
      if (!message) throw new Error('Unknown reaction target')
      const emoji = String(body.emoji)
      reactionRequests.push({ messageId: message.id, emoji })
      const existing = message.reactions?.find(entry => entry.emoji === emoji && entry.userId === viewer.id)
      message.reactions = existing ? message.reactions!.filter(entry => entry.id !== existing.id)
        : [...(message.reactions ?? []), { id: id(50), messageId: message.id, emoji, userId: viewer.id,
          agentId: null, onBehalfOfUserId: null, createdAt: '2026-10-23T10:00:00Z' }]
      return { ok: true }
    }
    if (!path.endsWith('/messages')) return {}
    requests.push(body)
    if (delivery === 'retry' && requests.length === 1) throw new TypeError('Synthetic response lost')
    if (delivery !== 'retry') await new Promise<void>((resolve, refuse) => {
      release = resolve
      reject = () => refuse(new TypeError('Synthetic response lost'))
    })
    const message = { ...reply, id: id(9 + requests.length), content: String(body.content),
      createdAt: new Date().toISOString(), metadata: { clientMessageId: body.clientMessageId } }
    delivered.push(message)
    return { message, pendingAgentInvites: [] }
  },
  patch: async (path: string, body: { content: string }) => {
    const message = [root, ...delivered].find(entry => path.endsWith(`/messages/${entry.id}`))
    if (!message) return {}
    message.content = body.content
    return structuredClone(message)
  },
  put: async () => ({}),
  delete: async (path: string) => {
    const message = [root, ...delivered].find(entry => path.endsWith(`/messages/${entry.id}`))
    if (!message) throw new Error('Unknown deletion target')
    deletions.push(message.id)
    message.content = ''
    message.deletedAt = new Date().toISOString()
    return structuredClone(message)
  },
} as unknown as ApiClient
const queries = new QueryClient({ defaultOptions: {
  queries: { retry: false }, mutations: { retry: false },
} })
const session = { token: 'fixture-token', sessionState: 'authenticated', me: {
  auth: { autoRedirectToSso: false, providerId: 'fixture', providerType: 'local-bootstrap' },
  user: { ...viewer, role: 'owner', roleIds: ['owner'], preferences: {} },
  context: { organizationId: channel.organizationId, teamId: channel.teamId },
  session: { sessionId: 'fixture' },
} } as unknown as AuthSessionContextValue
const ReplyPanel = () => {
  const thread = useReplyThread({ activeChannel: channel, agents: [], channelUsers: [] })
  return <ThreadReplyPanel activeChannel={channel} agentMap={new Map()} channelUsers={[]}
    conversationPendingMessages={[]} hasRespondingAgent={false} isPersonalAssistantConversation={false}
    isExternalAgentConversation={false} meAvatar={{}} meDisplayName={viewer.displayName} meUserId={viewer.id}
    mentionEntities={[]} pendingMessages={[]} renderContent={text => text} thread={thread} token={null} />
}
const surface = new URLSearchParams(location.search).get('surface') ?? 'inbox'
const listViewport = createRef<HTMLDivElement>()
const Frame = () => <LocalBackProvider><PhoneNavigationProvider><ToastProvider>
  <main className="flex h-dvh min-h-0 bg-[var(--main)] text-[var(--tx)]">
    <section ref={listViewport} className="min-w-0 flex-1 overflow-auto p-4 sm:p-6">
      <h1 className="mb-5 text-xl font-semibold">{surface === 'inbox' ? 'Threads' : '#design'}</h1>
      {surface === 'inbox' ? <ThreadInboxCard activity={activity} agents={[]} channels={[channel]}
        currentUser={viewer} first listViewport={listViewport} token={null} users={[]} onOpen={() => undefined} />
        : <p className="text-sm text-[var(--tx2)]">The shared controls are ready for review.</p>}
    </section>
    {surface === 'panel' ? <ReplyPanel /> : null}
  </main>
</ToastProvider></PhoneNavigationProvider></LocalBackProvider>
const router = createMemoryRouter([{ path: '/channels/:channelId/threads/:threadId/replies/:rootMessageId',
  element: <Frame /> }], { initialEntries: [`/channels/${channel.id}/threads/${id(2)}/replies/${root.id}`] })
activateTeamContent({ apiOrigin: 'http://fixture.example', organizationId: channel.organizationId,
  teamId: channel.teamId, userId: viewer.id })
document.documentElement.dataset.theme = 'nessie'
await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <AuthSessionContext.Provider value={session}><QueryClientProvider client={queries}>
    <ApiClientProvider client={client}><RouterProvider router={router} /></ApiClientProvider>
  </QueryClientProvider></AuthSessionContext.Provider>,
)
