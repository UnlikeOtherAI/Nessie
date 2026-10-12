import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ReactionPills } from '../../src/components/features/channels/ReactionPills'
import { useThoughtProcessDialog } from '../../src/components/features/channels/useThoughtProcessDialog'
import { ChannelLiveStreamTail } from '../../src/components/features/channels/ChannelLiveStreamTail'
import { useThreadMessage, useThreadMessages, useThreadReplies, useThreadStream } from '../../src/facades/threads/hooks'
import { threadKeys } from '../../src/facades/threads/keys'
import { AuthSessionProvider, useAuthSession } from '../../src/providers/AuthSessionProvider'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { initializeLocalization } from '../../src/i18n/i18n'
import type { ThreadMessageRecord } from '../../src/lib/api-client'
import '../../src/styles.css'
import { MessageActionsFixture } from './message-actions-fixture'

const THREAD = '50000000-0000-4000-8000-000000000001'
const ROOT = '50000000-0000-4000-8000-000000000002'
const AGENT = '50000000-0000-4000-8000-000000000003'
const client = createApiClient({ baseUrl: '', token: 'reaction-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })

const Message = ({ message }: { message: ThreadMessageRecord }) => <article className="p-3">
  <p>{message.content}</p>
  <ReactionPills reactions={message.reactions ?? []} currentUserId="viewer"
    resolveReactorName={(reaction) => reaction.agentId ? 'Morning Joke' : 'Colleague'}
    onToggle={() => undefined} />
</article>

const Feedback = () => {
  const { token } = useAuthSession()
  const queryClient = useQueryClient()
  const messages = useThreadMessages(THREAD)
  const replies = useThreadReplies(THREAD, ROOT)
  const root = useThreadMessage(THREAD, ROOT)
  const { pendingMessages } = useThreadStream(THREAD)
  const identity = () => ({ agent: { id: AGENT, name: 'Morning Joke', role: 'Jokes' }, name: 'Morning Joke' })
  const { openThoughtProcess, thoughtProcessDialog } = useThoughtProcessDialog(pendingMessages, identity, THREAD, token)
  return <main className="min-h-screen bg-[var(--bg)] p-6 text-[var(--tx)]">
    <h1>Live reaction feedback</h1>
    <button onClick={() => {
      void queryClient.invalidateQueries({ queryKey: threadKeys.messages(THREAD) })
      void queryClient.invalidateQueries({ queryKey: threadKeys.replies(THREAD) })
      void queryClient.invalidateQueries({ queryKey: threadKeys.message(THREAD, ROOT) })
    }}>Refresh messages</button>
    <div className="grid grid-cols-2 gap-6">
      <section aria-label="Channel" className="rounded border p-3">
        {(messages.data ?? []).map((message) => <Message key={message.id} message={message} />)}
      </section>
      <section aria-label="Reply panel" className="rounded border p-3">
        <div data-testid="root">{root.data ? <Message message={root.data.message} /> : null}</div>
        <div data-testid="replies">{(replies.data ?? []).map((message) => <Message key={message.id} message={message} />)}</div>
        <ChannelLiveStreamTail isDedicatedAgentConversation={false} onOpenThoughtProcess={openThoughtProcess}
          pendingMessages={pendingMessages} renderContent={(text) => text} token={token} thinkingSurface="thread"
          resolveAgentIdentity={identity} />
      </section>
    </div>
    <MessageActionsFixture />
    {thoughtProcessDialog}
  </main>
}

const Session = () => useAuthSession().me ? <Feedback /> : <p>Loading session</p>
await initializeLocalization()
const root = document.getElementById('root')
if (!root) throw new Error('Missing fixture root')
createRoot(root).render(<QueryClientProvider client={queries}>
  <AuthSessionProvider><ApiClientProvider client={client}><BrowserRouter><LocalBackProvider>
    <Session />
  </LocalBackProvider></BrowserRouter></ApiClientProvider></AuthSessionProvider>
</QueryClientProvider>)
