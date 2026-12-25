import { CommsConversationDetailSchema } from '@nessie/schemas'
import { createElement as h, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider } from '@nessie/client-core'
import { AuthSessionContext } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { initializeLocalization } from '../../src/i18n/i18n'
import { ChannelMessageFeed } from '../../src/components/features/channels/ChannelMessageFeed'
import { buildFeedItems } from '../../src/components/features/channels/channel-feed'
import { useStickToBottom } from '../../src/hooks/useStickToBottom'
import { useMessageJump } from '../../src/components/features/channels/useMessageJump'
import { DesignerChat } from '../../src/components/features/agents/designer/DesignerChat'
import { BriefConversation } from '../../src/components/features/deep-water/BriefConversation'
import { MailConversation } from '../../src/components/features/mailbox/MailConversation'
import { ConnectedMailConversationView } from '../../src/components/features/connected-mail/ConnectedMailConversation'
import { CommsTimeline } from '../../src/components/features/comms/CommsTimeline'
import { CommsSenderReader } from '../../src/components/features/comms/CommsSenderReader'
import VoiceCallDialog from '../../src/components/features/channels/VoiceCallDialog'
import { AppOwnClientForm } from '../../src/components/features/apps/AppOwnClientForm'
import { VirtualTranscript } from '../../src/components/primitives/VirtualTranscript'
import { virtualTranscriptFor } from '../../src/lib/virtual-transcript'
import '../../src/styles.css'

const callStartedAt = Date.now() - 34_000
const mode = new URLSearchParams(location.search).get('mode') ?? 'channel'
const uuid = (index) => `10000000-0000-4000-8000-${String(index).padStart(12, '0')}`
const noop = () => undefined
const text = (index) => `Message ${index}. ` + 'We can keep this conversation readable while the history grows. '.repeat(3)
const initialCount = Number(new URLSearchParams(location.search).get('count') ?? 1000)
const initialTailId = uuid(initialCount + 99)
const initial = Array.from({ length: initialCount }, (_, index) => ({ id: uuid(index + 100), content: text(index) }))
const commsMessage = (entry, index) => ({ id: entry.id, conversationId: uuid(1), kind: 'inbound',
  body: entry.content, streamId: uuid(2), occurredAt: new Date(Date.UTC(2026, 9, 1, 0, 0, index)).toISOString(),
  authorLabel: 'Maren', authorUserId: null, deliveryState: null, replyDisposition: 'needs_reply',
  authorKind: 'customer', attachments: [], deletedByCustomer: false, deliveryErrorCode: null,
})
const source = CommsConversationDetailSchema.shape.conversation.parse({
  id: uuid(1), topic: 'Launch questions', state: 'needs_reply', endpointId: uuid(3), provider: 'sms',
  customerLabel: 'Maren', contactId: null, customerSeed: 'maren', pictureUrl: null, latestMessage: null,
  assignedUserId: null, assignedUserLabel: null, latestMessageAt: null, oldestNeedsReplyAt: null,
  resolutionOutcome: null, revision: 1, sendFenceRevision: 1, contact: null,
  streams: [{ id: uuid(2), endpointId: uuid(3), subject: 'Launch questions', customerAddress: '+420123456789',
    identityId: uuid(4), provider: 'sms' }],
  permissions: { canRead: true, canReply: true, canManage: true, canUpdateState: true, canNote: true,
    canClaim: true, canAssign: true },
})
const designerSlots = new WeakMap()
const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } })
let current = initial
const api = { get: async (path) => {
  if (path.includes('/sender?')) return { identityId: uuid(4), emailCount: current.length,
    messages: current.map(commsMessage), sources: [source], replyTargets: [], activities: [] }
  if (path.includes('crm-suggestions')) return { suggestions: [], reviewStatus: 'done' }
  if (path.includes('/endpoints')) return { endpoints: [] }
  if (path.includes('/messages')) return { messages: [], nextCursor: undefined }
  return []
}, post: async () => ({}), patch: async () => ({}), delete: async () => ({}) }
const session = { token: null, me: { user: { id: 'viewer', displayName: 'Ondrej', roleIds: ['member'] },
  auth: { autoRedirectToSso: false, providerId: 'local', providerType: 'local' },
  context: { organizationId: null, teamId: null } }, sessionMode: 'local', sessionState: 'signed_in',
  admission: {}, refreshAccessToken: async () => null }

const App = () => {
  const [messages, setMessages] = useState(initial)
  const [scope, setScope] = useState('first')
  const [mailAccount, setMailAccount] = useState('account-first')
  const [editing, setEditing] = useState(null)
  const [input, setInput] = useState('')
  const [pending, setPending] = useState([])
  const [mediaShown, setMediaShown] = useState(true)
  const [mediaPath, setMediaPath] = useState('/api/virtualization/video')
  const history = { failed: false, hasMore: false, isLoading: false, itemCount: messages.length,
    pageCount: 1, loadMore: async () => {} }
  const scroll = useStickToBottom(scope, true, history)
  const jump = useMessageJump({ container: scroll.container, enabled: true, loaded: true,
    messages, history, releasePin: scroll.releasePin, scopeKey: scope })
  current = messages
  const channelMessages = messages.map((entry, index) => ({ ...entry, role: index % 2 ? 'assistant' : 'user',
    userId: index % 2 ? undefined : 'viewer', agentId: index % 2 ? 'agent' : undefined,
    threadId: 'fixture', attachmentCount: 0, createdAt: entry.createdAt ?? new Date(Date.UTC(2026, 9, 1, 0, 0, index)).toISOString(),
  }))
  const mail = messages.map((entry) => ({ id: entry.id, direction: 'inbound', fromName: 'Maren',
    fromAddress: 'maren@example.test', toAddresses: ['ondrej@example.test'], occurredAt: '2026-10-01T12:00:00Z',
    body: `<p>${entry.content}</p><a href="https://example.test">Read details</a>${entry.id === uuid(100)
      ? '<img data-blocked-src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==" alt="Illustration">'
      : ''}`, bodyFormat: 'html', attachments: [],
  }))
  window.__adapterFixture = {
    scope: setScope,
    prependEarlier: () => setMessages((rows) => [...Array.from({ length: 5 }, (_, index) =>
      ({ id: uuid(index + 1), content: text(index), createdAt: '2026-09-30T12:00:00Z' })), ...rows]),
    leadingDate: () => buildFeedItems(channelMessages)[0].key,
    account: () => setMailAccount('account-second'),
    dropFirst: () => setMessages((rows) => rows.slice(1)),
    media: (shown, path) => { setMediaShown(shown); if (path) setMediaPath(path) },
    append: () => setMessages((rows) => [...rows, { id: uuid(rows.length + 100), content: text(rows.length) }]),
    trim: (count) => setMessages((rows) => rows.slice(0, count)),
    prepend: (amount = 50) => setMessages((rows) => [...Array.from({ length: amount }, (_, index) =>
      ({ id: uuid(index + 1), content: text(index) })), ...rows]),
    jump: (id) => { jump.jumpToMessage(id)
      document.querySelectorAll('[data-virtual-transcript]').forEach((node) => {
        let owner = node.parentElement
        while (owner && !/(auto|scroll)/.test(getComputedStyle(owner).overflowY)) owner = owner.parentElement
        virtualTranscriptFor(owner)?.scrollToKey(id)
      }) },
    stream: () => setMessages((rows) => rows.map((row, index) => index === rows.length - 1
      ? { ...row, content: row.content + '\nA streamed paragraph.\n'.repeat(12) } : row)),
    long: (id) => setMessages((rows) => rows.map((row) => row.id === id
      ? { ...row, content: 'A long line in this message.\n'.repeat(70) } : row)),
    reset: () => { setScope('second'); setMessages(initial.map((row) => ({ ...row }))) },
    pending: () => setPending([{ clientId: 'optimistic', content: 'A reply being sent.', status: 'sending',
      createdAt: '2026-10-01T12:01:00Z' }]),
  }
  const feed = (feedItems, overrides = {}) => h(ChannelMessageFeed, {
    channelId: 'channel', threadId: scope, feedItems, agentMap: new Map(),
    agentById: new Map(), meDisplayName: 'Ondrej', meUserId: 'viewer', meAvatar: {}, token: null,
    optimisticMessages: pending, pendingMessages: [], isPersonalAssistantConversation: false,
    renderContent: (value) => value, editingMessageId: editing, editingContent: input, updatePending: false,
    onStartEdit: (id, content) => { setEditing(id); setInput(content) }, onChangeEditingContent: setInput,
    onCancelEdit: () => setEditing(null), onSubmitEdit: () => setEditing(null), onAddReaction: noop,
    onConfirmDelete: noop, revealMessageId: jump.revealMessageId, onJumpToMessage: jump.jumpToMessage,
    ...overrides,
  })
  let surface
  if (mode === 'channel') surface = h('div', { 'data-testid': 'adapter-history', ref: scroll.containerRef,
    className: 'min-h-0 flex-1 overflow-y-auto' }, h('div', { ref: scroll.contentRef }, feed(buildFeedItems(channelMessages))))
  else if (mode === 'preview') surface = h('div', { 'data-testid': 'adapter-history',
    className: 'min-h-0 flex-1 overflow-y-auto' }, Array.from({ length: 3 }, (_, index) =>
    h('article', { key: index, className: 'mb-4 border border-[var(--sep)]' },
      feed(buildFeedItems(channelMessages.slice(index * 4, index * 4 + 1)),
        { bounded: true, follow: false, initialPosition: 'preserve', scopeKey: `root-${index}`, optimisticMessages: [] }),
      feed(buildFeedItems(channelMessages.slice(index * 4 + 1, index * 4 + 4)),
        { bounded: true, follow: false, initialPosition: 'preserve', scopeKey: `replies-${index}`, optimisticMessages: [] }))))
  else if (mode === 'designer') surface = h('div', { className: 'min-h-0 flex-1' }, h(DesignerChat, { messages: messages.map((entry, index) =>
    designerSlots.get(entry) ?? (() => {
      const slot = { role: index % 2 ? 'assistant' : 'user', content: entry.content }
      designerSlots.set(entry, slot); return slot
    })()), error: null, input, onInputChange: setInput,
    identity: { agent: null, name: 'Designer', placeholder: 'Message', send: 'Send' }, onSend: noop,
    onStop: noop, status: null, streaming: true, thinking: false }))
  else if (mode === 'brief') surface = h(BriefConversation, { brief: { id: scope, status: 'drafting',
    messages: messages.map((entry) => ({ ...entry, author: { kind: 'person', userId: 'viewer' } })),
    planner: { displayName: 'Research planner' }, plannerTurn: { status: 'idle' }, openQuestions: [] },
    canCompose: true, canSend: true, meUserId: 'viewer', message: input, onMessageChange: setInput,
    onSend: noop, sendAgain: null, sending: false, error: null })
  else if (mode === 'mail') surface = h(MailConversation, { scopeKey: JSON.stringify([mailAccount, scope]), messages: mail, thread: { subject: 'Launch questions' } })
  else if (mode === 'connected') surface = h(ConnectedMailConversationView, {
    scopeKey: JSON.stringify(['imap', mailAccount, 'INBOX', scope]), conversation: { id: scope,
    messages: mail.map((entry) => ({ id: entry.id, from: 'Maren <maren@example.test>', to: ['ondrej@example.test'],
      cc: [], htmlBody: entry.body, textBody: '', receivedAt: entry.occurredAt, attachments: [] })),
    earlierMessagesMayExist: false }, ownAddress: 'ondrej@example.test', onReply: noop })
  else if (mode === 'clients' || mode === 'media') surface = h(CommsTimeline, { conversation: source,
    latestMessages: messages.map((entry, index) => ({ ...commsMessage(entry, index),
      ...(mode === 'media' && mediaShown && entry.id === initialTailId ? { attachments: [{
        id: uuid(4000), downloadUrl: mediaPath, contentType: 'video/webm', name: 'fixture.webm', thumbnailUrl: null,
      }] } : {}),
    })) })
  else if (mode === 'sender') surface = h(CommsSenderReader, { anchorId: uuid(1), identityId: uuid(4) })
  else if (mode === 'form') surface = h('div', { 'data-testid': 'adapter-history', className: 'min-h-0 flex-1 overflow-y-auto' },
    h(VirtualTranscript, { items: messages, scopeKey: scope, itemKey: (row) => row.id,
      renderItem: (entry) => h('article', { 'data-message-id': entry.id, className: 'p-4' },
        entry.id === initialTailId ? h(AppOwnClientForm, { agentName: 'Designer', appName: 'Xero', pending: false, onSubmit: noop })
          : h('p', null, entry.content)) }))
  else if (mode === 'voice') surface = h(VoiceCallDialog, { open: true, onClose: noop, onEnd: noop,
    onRetry: noop, onToggleMute: noop, state: { phase: 'live', startedAt: callStartedAt, agentName: 'Maren', muted: false,
      transcript: messages.map((entry, index) => ({ speaker: index % 2 ? 'user' : 'assistant', text: entry.content,
        atMs: index * 1000 })), liveUserText: '', liveAssistantText: 'A thought arriving now.',
      assistantSpeaking: true, error: null } })
  return h('main', { style: { height: '100dvh', display: 'flex', flexDirection: 'column', background: 'var(--main)' } },
    h('header', { className: 'border-b border-[var(--sep)] p-3 font-semibold' }, 'Conversation'), surface)
}
await initializeLocalization()
createRoot(document.getElementById('root')).render(h(QueryClientProvider, { client },
  h(AuthSessionContext.Provider, { value: session }, h(ApiClientProvider, { client: api },
    h(RouterProvider, { router: createMemoryRouter([{ path: '*', element: h(ToastProvider, null, h(App)) }]) })))))
