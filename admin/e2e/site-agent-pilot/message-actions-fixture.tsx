import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createPageTools, siteAgentHostRoots } from '@nessie/site-agent-browser'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ChannelMessageRow } from '../../src/components/features/channels/ChannelMessageRow'
import { CommentThread } from '../../src/components/features/knowledge/comments/CommentThread'
import type { KnowledgeAnnotationRecord } from '../../src/facades/knowledge/comment-hooks'
import type { ThreadMessageRecord } from '../../src/lib/api-client'
import { initializeLocalization } from '../../src/i18n/i18n'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'

await initializeLocalization()
const viewer = '78000000-0000-4000-8000-000000000061'
const createdAt = '2026-10-21T10:00:00Z'
const messages: ThreadMessageRecord[] = ['Taylor', 'Sam', 'Private'].map((name, index) => ({
  id: `message-${index}`, threadId: 'practice', role: 'user', userId: viewer,
  content: name === 'Private' ? 'PRIVATE_MESSAGE_SENTINEL' : `A practice message from ${name}.`,
  attachmentCount: 0, createdAt,
}))
const comment: KnowledgeAnnotationRecord = {
  id: 'comment', pageId: 'page', spaceId: 'space', kind: 'comment', state: 'open', parentId: null,
  body: 'A practice comment.', authorType: 'user', authorId: viewer, delegatedByAgentId: null,
  anchor: null, anchorVersionId: null, orphaned: false, resolvedAt: null, editedAt: null,
  createdAt, updatedAt: createdAt, reactions: [], replies: [],
}
const counts = { edit: 0, remove: 0, reply: 0, reaction: 0, commentEdit: 0, resolve: 0 }
let epoch = crypto.randomUUID()
const tools = createPageTools({ document, roots: () => siteAgentHostRoots(document), epoch: () => epoch,
  showHelp: () => false, back: () => undefined, onCapabilitiesChanged: () => { epoch = crypto.randomUUID() } })
Object.assign(window, { __messageActionsSiteAgentFixture: {
  inspect: () => tools.inspect(),
  execute: (name: Parameters<typeof tools.execute>[0], args: unknown) => tools.execute(name, args),
  counts: () => ({ ...counts }),
} })
const Fixture = () => {
  const [active, setActive] = useState<string | null>(null)
  const [readonly, setReadonly] = useState(false)
  const [privateFeed, setPrivateFeed] = useState(false)
  const [dialog, setDialog] = useState(false)
  const [annotation, setAnnotation] = useState(comment)
  const [reactions, setReactions] = useState([
    { id: 'reaction-a', messageId: 'message-0', emoji: '👍', userId: 'ada', createdAt },
    { id: 'reaction-b', messageId: 'message-0', emoji: '👍', userId: 'lin', createdAt },
  ])
  useEffect(() => () => tools.dispose(), [])
  const row = (index: number) => <ChannelMessageRow activeActionMessageId={active} agentMap={new Map()}
    assistantFallbackName="Assistant" editingContent="" editingMessageId={null}
    getPresence={() => null} isDedicatedAgentConversation={false} isExternalAgentConversation={false}
    meAvatar={{}} meDisplayName={['Taylor', 'Sam', 'Private'][index]!} meUserId={viewer}
    message={{ ...messages[index]!, reactions: index === 0 ? reactions : [] }}
    onAddReaction={(_id, emoji) => {
      counts.reaction += 1
      setReactions((current) => current.some((reaction) => reaction.userId === viewer)
        ? current.filter((reaction) => reaction.userId !== viewer)
        : [...current, { id: 'my-reaction', messageId: 'message-0', emoji, userId: viewer, createdAt }])
    }}
    onCancelEdit={() => undefined} onChangeEditingContent={() => undefined}
    onConfirmDelete={() => { counts.remove += 1 }} onOpenThread={() => { counts.reply += 1 }}
    onStartEdit={() => { counts.edit += 1 }} onSubmitEdit={() => undefined} personalAssistantPresence={null}
    readOnly={index === 1 || readonly} renderContent={(text) => <p>{text}</p>}
    resolveReactorName={(reaction) => reaction.userId === 'ada' ? 'Ada' : reaction.userId === 'lin' ? 'Lin' : 'You'}
    setActiveActionMessageId={setActive} token={null} updatePending={false} />
  return <main className="h-dvh overflow-y-auto bg-[var(--main)] p-4 text-[color:var(--tx)]">
    <header className="mb-5 flex flex-wrap items-center gap-2">
      <h1 className="mr-auto font-semibold">Message action practice</h1>
      <button className="admin-button admin-button-secondary" onClick={() => setReadonly((value) => !value)}>
        {readonly ? 'Allow editing' : 'Make Taylor read only'}
      </button>
      <button className="admin-button admin-button-secondary" onClick={() => setDialog(true)}>Open dialog</button>
      <button className="admin-button admin-button-secondary" onClick={() => setPrivateFeed((value) => !value)}>
        {privateFeed ? 'Show feed' : 'Hide feed from agent'}
      </button>
      <button className="admin-button admin-button-secondary" onClick={() => setActive(null)}>Close message actions</button>
    </header>
    <section className="mx-auto grid max-w-3xl gap-6" inert={dialog}
      data-nessie-private={privateFeed ? '' : undefined}>
      <section aria-label="Channel practice">{row(0)}{row(1)}</section>
      <section aria-label="Comment practice">
        <CommentThread annotation={annotation} currentUserId={viewer} canResolve
          authorLabel={() => ({ displayName: 'Morgan', isAgent: false })}
          actions={{ pending: false, reply: async () => { counts.reply += 1 },
            edit: async (_id, body) => { counts.commentEdit += 1; setAnnotation((value) => ({ ...value, body })) },
            setState: (_id, state) => { counts.resolve += 1; setAnnotation((value) => ({ ...value, state })) },
            remove: () => { counts.remove += 1 }, toggleReaction: () => { counts.reaction += 1 } }} />
      </section>
      <section data-nessie-private>{row(2)}</section>
    </section>
    {dialog ? <dialog className="fixed inset-0 m-auto bg-[var(--panel)] p-5 text-[var(--tx)]" open>
      <p>Only this dialog is available.</p>
      <button className="admin-button admin-button-secondary" onClick={() => setDialog(false)}>Close dialog</button>
    </dialog> : null}
  </main>
}
const api = { get: async () => [] } as unknown as ApiClient
const auth = { token: null, me: null } as AuthSessionContextValue
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
createRoot(document.getElementById('root')!).render(<ApiClientProvider client={api}>
  <QueryClientProvider client={queryClient}><AuthSessionContext.Provider value={auth}>
    <BrowserRouter><LocalBackProvider><ToastProvider><Fixture /></ToastProvider></LocalBackProvider></BrowserRouter>
  </AuthSessionContext.Provider></QueryClientProvider>
</ApiClientProvider>)
