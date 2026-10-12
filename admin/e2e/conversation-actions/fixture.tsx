import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { LocalInferenceExpiryCodeSchema } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ChannelMessageRow } from '../../src/components/features/channels/ChannelMessageRow'
import { AuthSessionProvider, useAuthSession } from '../../src/providers/AuthSessionProvider'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

const codes = [...LocalInferenceExpiryCodeSchema.options, 'unknown']
const Fixture = () => useAuthSession().me ? (
  <main className="admin-chat-surface min-h-screen p-4 text-[var(--tx)]">
    {codes.map((code) => <ChannelMessageRow
      key={code}
      readOnly
      activeActionMessageId={null}
      agentMap={new Map()}
      assistantFallbackName="Maxis"
      editingContent=""
      editingMessageId={null}
      getPresence={() => null}
      isDedicatedAgentConversation
      isExternalAgentConversation={false}
      meAvatar={{}}
      meDisplayName="Viewer"
      meUserId="viewer"
      message={{ id: code, threadId: 'expiry-fixture', role: 'assistant', attachmentCount: 0,
        content: 'Original server message.', createdAt: '2026-10-12T00:52:00Z',
        metadata: { localInferenceExpiry: { code } } }}
      onAddReaction={() => undefined}
      onCancelEdit={() => undefined}
      onChangeEditingContent={() => undefined}
      onConfirmDelete={() => undefined}
      onStartEdit={() => undefined}
      onSubmitEdit={() => undefined}
      personalAssistantPresence={null}
      renderContent={(text) => text}
      resolveReactorName={() => 'Viewer'}
      setActiveActionMessageId={() => undefined}
      token={null}
      updatePending={false}
    />)}
  </main>
) : null

await initializeLocalization()
const root = document.getElementById('root')
if (!root) throw new Error('Missing fixture root')
const client = createApiClient({ baseUrl: '', token: 'expiry-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
createRoot(root).render(<QueryClientProvider client={queries}>
  <AuthSessionProvider><ApiClientProvider client={client}><BrowserRouter><LocalBackProvider><ToastProvider>
    <Fixture />
  </ToastProvider></LocalBackProvider></BrowserRouter></ApiClientProvider></AuthSessionProvider>
</QueryClientProvider>)
