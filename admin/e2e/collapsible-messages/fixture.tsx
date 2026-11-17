import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'

import { ChannelMessageRow } from '../../src/components/features/channels/ChannelMessageRow'
import type { ThreadMessageRecord } from '../../src/lib/api-client'
import { initializeLocalization } from '../../src/i18n/i18n'
import { AuthSessionProvider, useAuthSession } from '../../src/providers/AuthSessionProvider'
import { ToastProvider } from '../../src/providers/ToastProvider'
import '../../src/styles.css'

/** The signed-in viewer; the runner's session names the same person. */
const VIEWER = '61000000-0000-4000-8000-000000000004'

/**
 * A conversation that loads with a long story as its newest message, then a
 * second story that arrives while the viewer watches, then a reply, then the
 * conversation opened again. The real row decides the fold from the rule
 * ChannelMessageFeed passes it — only an older message folds.
 * `window.__collapsibleFixture` lets the runner deliver the new story (as the
 * stream would), post the reply (as the composer would) and reopen the
 * conversation (every row drawn afresh).
 */

const paragraph = 'Maren had spent her career mapping liminal zones. Not coastlines, exactly. Moments. '
  + 'She called her discipline temporal cartography, which her colleagues called a polite way of '
  + 'saying she was unemployable.'
const story = ['# The Cartographer of Vanishing Places', ...Array.from({ length: 14 }, () => paragraph)]
  .join('\n\n')

const message = (id: string, role: 'user' | 'assistant', content: string, minute: number): ThreadMessageRecord => ({
  agentId: role === 'assistant' ? 'agent' : undefined,
  attachmentCount: 0,
  content,
  createdAt: `2026-10-12T12:${String(minute).padStart(2, '0')}:00Z`,
  id,
  role,
  threadId: 'collapsible-fixture',
  userId: role === 'user' ? VIEWER : undefined,
} as ThreadMessageRecord)

const initial = [
  message('ask', 'user', 'give me a long story', 11),
  message('old-story', 'assistant', story, 12),
]

declare global {
  interface Window { __collapsibleFixture?: { arrive: () => void; reopen: () => void; reply: () => void } }
}

const Feed = () => {
  const [messages, setMessages] = useState(initial)
  const [opened, setOpened] = useState(0)
  const [active, setActive] = useState<string | null>(null)
  window.__collapsibleFixture = {
    arrive: () => setMessages((current) => [...current, message('story', 'assistant', story, 14)]),
    reopen: () => setOpened((current) => current + 1),
    reply: () => setMessages((current) => [...current, message('reply', 'user', 'Lovely, thanks!', 15)]),
  }
  return (
    <section aria-label="Feed" className="admin-chat-surface" key={opened} style={{ maxWidth: 900 }}>
      {messages.map((entry, index) => (
        <ChannelMessageRow
          key={entry.id}
          activeActionMessageId={active}
          agentMap={new Map()}
          assistantFallbackName="Maxis"
          editingContent=""
          editingMessageId={null}
          getPresence={() => null}
          isDedicatedAgentConversation={false}
          isExternalAgentConversation={false}
          meAvatar={{}}
          meDisplayName="Viewer"
          meUserId={VIEWER}
          message={entry}
          folded={index < messages.length - 1}
          onAddReaction={() => undefined}
          onCancelEdit={() => undefined}
          onChangeEditingContent={() => undefined}
          onConfirmDelete={() => undefined}
          onStartEdit={() => undefined}
          onSubmitEdit={() => undefined}
          personalAssistantPresence={null}
          renderContent={(text) => text}
          resolveReactorName={() => 'Viewer'}
          setActiveActionMessageId={setActive}
          token={null}
          updatePending={false}
        />
      ))}
    </section>
  )
}

const Session = () => useAuthSession().me ? <Feed /> : <p>Loading session</p>

await initializeLocalization()
const root = document.getElementById('root')
if (!root) throw new Error('Missing fixture root')
createRoot(root).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <AuthSessionProvider><ApiClientProvider client={createApiClient({ baseUrl: '', token: 'collapsible-fixture' })}>
      <BrowserRouter><ToastProvider><Session /></ToastProvider></BrowserRouter>
    </ApiClientProvider></AuthSessionProvider>
  </QueryClientProvider>,
)
