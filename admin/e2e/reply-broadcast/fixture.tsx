import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { ChannelRecordSchema } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRef, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { ThreadInboxCard } from '../../src/pages/channels/ThreadInboxCard'
import { ThreadReplyPanel } from '../../src/components/features/channels/thread-panel/ThreadReplyPanel'
import { useReplyThread } from '../../src/components/features/channels/useReplyThread'
import type { ThreadActivity } from '../../src/facades/threads/activity-hooks'
import { threadKeys } from '../../src/facades/threads/keys'
import type { ThreadMessageRecord } from '../../src/lib/api-client'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { useOpenRoute } from '../../src/navigation/useOpenRoute'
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
const earlier = scenario === 'earlier'
const named = earlier || scenario === 'ticket-reader' || scenario === 'ticket-retry'
const threadId = named ? id(22) : id(2)
const root: ThreadMessageRecord = {
  id: id(7), threadId, userId: viewer.id, role: 'user',
  content: 'The shared controls are ready for review. Can you check the reply flow?',
  createdAt: '2026-10-23T09:00:00Z', reactions: [], attachmentCount: 0, metadata: {},
  author: { id: viewer.id, displayName: viewer.displayName },
}
const reply = { ...root, id: id(8), rootMessageId: root.id,
  content: 'I will check both the inbox and the channel thread.', createdAt: '2026-10-23T09:01:00Z' }
const delivered: ThreadMessageRecord[] = [reply]
if (scenario === 'similar') delivered.push({
  ...reply, id: id(41), content: 'Ready to review the shared controls.', createdAt: new Date().toISOString(),
})
if (earlier) for (const n of [2, 3, 4]) {
  delivered.push({ ...reply, id: id(40 + n), createdAt: `2026-10-23T09:0${n}:00Z`, content: `Review update ${n}` })
}
const latest = delivered.at(-1)!
const activity: ThreadActivity = {
  rootMessageId: root.id, threadId, threadTitle: named ? 'Review plan' : null, threadAgentId: named ? id(23) : null,
  channelId: channel.id, channelLabel: channel.label,
  root: { id: root.id, content: root.content, createdAt: root.createdAt },
  latestReply: { id: latest.id, content: latest.content, createdAt: latest.createdAt },
  replyCount: delivered.length, unread: false,
}
if (scenario === 'deleted') root.deletedAt = '2026-10-23T09:02:00Z'
if (scenario === 'announcement') root.requiresConfirmation = true
if (scenario === 'nested') root.rootMessageId = id(33)
const ticketReads: string[] = []
const reads = { root: 0, replies: 0 }
const deletions: string[] = []
const delivery = new URLSearchParams(location.search).get('delivery')
const requests: Array<Record<string, unknown>> = []
const reactionRequests: Array<{ messageId: string; emoji: string }> = []
let release: (() => void) | undefined
let reject: (() => void) | undefined
let updateRoom: ((room: typeof channel) => void) | undefined
let releaseAudience: (() => void) | undefined
let changeSurface: (() => void) | undefined
Object.assign(window, { __replyBroadcast: {
  requests, reactionRequests, reads, ticketReads, deletions, release: () => release?.(), fail: () => reject?.(),
  setCanPost: (viewerCanPost: boolean) => updateRoom?.({ ...channel, viewerCanPost, adminOnlyPosting: !viewerCanPost }),
  get checkingAudience() { return Boolean(releaseAudience) },
  releaseAudience: () => releaseAudience?.(),
  switchSurface: () => changeSurface?.(),
  refreshHistory: () => queries.invalidateQueries({ queryKey: threadKeys.repliesOf(threadId, root.id) }),
  get posting() { return queries.isMutating() > 0 },
} })
const client = {
  get: async (path: string) => {
    if (path.startsWith('/api/v1/tasks/threads/')) {
      ticketReads.push(path)
      if (path !== `/api/v1/tasks/threads/${threadId}/ticket-work?channelId=${channel.id}`) {
        throw new Error('Ticket check must match the conversation and room')
      }
      if (scenario === 'ticket-retry' && ticketReads.length === 1) throw new Error('Synthetic ticket read failure')
      if (earlier) return null
      return { taskId: id(30), projectId: id(4), taskTitle: 'Review plan',
        viewerCanPost: scenario === 'ticket-retry', messageOutcome: 'wakes' }
    }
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
    if (path === '/api/v1/identity/users') return scenario === 'access'
      ? [viewer, { id: id(44), displayName: 'Morgan Example' }] : [viewer]
    if (scenario === 'access' && path.includes('/mention-audience?')) {
      await new Promise<void>(resolve => { releaseAudience = resolve })
      releaseAudience = undefined
      return { outsiderUserIds: [], unavailable: false }
    }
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
    if (delivery !== 'retry' && delivery !== 'handoff') await new Promise<void>((resolve, refuse) => {
      release = resolve
      reject = () => refuse(new TypeError('Synthetic response lost'))
    })
    const message = { ...reply, id: id(9 + requests.length), content: String(body.content),
      createdAt: new Date().toISOString(), clientMessageId: String(body.clientMessageId) }
    delivered.push(message)
    if (delivery === 'handoff') await new Promise<void>(resolve => { release = resolve })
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
const ReplyPanel = ({ room }: { room: typeof channel }) => {
  const thread = useReplyThread({ activeChannel: room, agents: [], channelUsers: [] })
  return <ThreadReplyPanel activeChannel={room} agentMap={new Map()} channelUsers={[]}
    conversationPendingMessages={[]} hasRespondingAgent={false} isPersonalAssistantConversation={false}
    isExternalAgentConversation={false} meAvatar={{}} meDisplayName={viewer.displayName} meUserId={viewer.id}
    mentionEntities={[]} pendingMessages={[]} renderContent={text => text} thread={thread} token={null} />
}
const surface = new URLSearchParams(location.search).get('surface') ?? 'inbox'
const listViewport = createRef<HTMLDivElement>()
const Frame = ({ inbox }: { inbox: boolean }) => {
  const navigate = useOpenRoute()
  const [room, setRoom] = useState(channel)
  useEffect(() => {
    updateRoom = setRoom
    return () => { updateRoom = undefined }
  }, [])
  useEffect(() => {
    changeSurface = () => void navigate(inbox ? `${conversationPath}/replies/${root.id}` : '/channels/inbox/threads')
    return () => { changeSurface = undefined }
  }, [inbox, navigate])
  return <ReplySurface inbox={inbox} room={room} />
}
const ReplySurface = ({ inbox, room }: { inbox: boolean; room: typeof channel }) => <LocalBackProvider><PhoneNavigationProvider><ToastProvider>
  <main className="flex h-dvh min-h-0 bg-[var(--main)] text-[var(--tx)]">
    <section ref={listViewport} className="min-w-0 flex-1 overflow-auto p-4 sm:p-6">
      <h1 className="mb-5 text-xl font-semibold">{inbox ? 'Threads' : '#design'}</h1>
      {inbox ? <ThreadInboxCard activity={activity} agents={[]} channels={[room]}
        currentUser={viewer} first listViewport={listViewport} token={null} users={[]} />
        : <p className="text-sm text-[var(--tx2)]">The shared controls are ready for review.</p>}
    </section>
    {!inbox ? <ReplyPanel room={room} /> : null}
  </main>
</ToastProvider></PhoneNavigationProvider></LocalBackProvider>
const roomPath = `/channels/${channel.id}`
const conversationPath = `${roomPath}/threads/${threadId}`
const router = createMemoryRouter([
  { path: '/channels/inbox/threads', element: <Frame inbox /> },
  { path: '/channels/:channelId/threads/:threadId/replies/:rootMessageId', element: <Frame inbox={false} /> },
  { path: conversationPath, element: <h1>Review plan conversation</h1> },
  { path: roomPath, element: <h1>Design channel</h1> },
], { initialEntries: [surface === 'panel' ? `${conversationPath}/replies/${root.id}` : '/channels/inbox/threads'] })
activateTeamContent({ apiOrigin: 'http://fixture.example', organizationId: channel.organizationId,
  teamId: channel.teamId, userId: viewer.id })
document.documentElement.dataset.theme = 'nessie'
await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <AuthSessionContext.Provider value={session}><QueryClientProvider client={queries}>
    <ApiClientProvider client={client}><RouterProvider router={router} /></ApiClientProvider>
  </QueryClientProvider></AuthSessionContext.Provider>,
)
