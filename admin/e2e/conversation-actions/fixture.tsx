import { buildFeedMessageRefs } from '../../src/components/features/channels/feed-message-refs'
import { conversationBodyLine } from '../../src/components/features/agents/conversations/conversation-status'
import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { AgentFailureNoticeKeySchema } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ChannelMessageRow } from '../../src/components/features/channels/ChannelMessageRow'
import { AuthSessionProvider, useAuthSession } from '../../src/providers/AuthSessionProvider'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import i18n, { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

const codes = [...AgentFailureNoticeKeySchema.options, 'invalid_key', 'authored', 'provider_details']
const Fixture = () => useAuthSession().me ? (
  <main className="admin-chat-surface min-h-screen p-4 text-[var(--tx)]">
    <button data-switch-locale onClick={() => void i18n.changeLanguage(i18n.language === 'cs' ? 'en-GB' : 'cs')}>
      Switch locale
    </button>
    <p data-preview>{conversationBodyLine({ activeRun: null, lastMessagePreview: '',
      lastMessageNotice: { key: 'local_receipt_missing' } })}</p>
    <p data-reference>{buildFeedMessageRefs([{ id: 'reference', role: 'assistant', content: 'local_receipt_missing',
      createdAt: '2026-10-12T00:52:00Z', threadId: 'fixture',
      metadata: { agentFailureNotice: { key: 'local_receipt_missing' } } }],
    { agentName: () => 'Maxis', meUserId: 'viewer' }).find('reference')?.excerpt}</p>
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
        content: code === 'authored' ? 'Original server message.' : code, createdAt: '2026-10-12T00:52:00Z',
        metadata: code === 'authored' ? {} : { agentFailureNotice: { key: code === 'provider_details' ? 'provider_rejected' : code,
          ...(code === 'provider_details' ? { provider: 'openrouter', model: 'example/model' } : {}) } } }}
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
