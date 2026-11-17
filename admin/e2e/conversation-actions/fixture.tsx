import { buildSearchResultItems } from '../../src/components/features/search/search-result-items'
import type { GlobalSearchResults } from '../../src/facades/search/hooks'
import { useTranslation } from 'react-i18next'
import mixedCases from './mixed-cases.json'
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

/** The signed-in viewer; the runner's session names the same person. */
const VIEWER = '62000000-0000-4000-8000-000000000004'

const codes = [...AgentFailureNoticeKeySchema.options, 'invalid_key', 'authored', 'provider_details',
  'historical', 'human_notice', 'delegated_notice', ...Object.keys(mixedCases)]
const original = 'Original model output. Česká část.'
const fixtureMessage = (code: string) => {
  if (code === 'historical') return { content: 'The original English stop suffix.', metadata: { runStop: { stopReason: 'paused' } } }
  const mixed = mixedCases[code as keyof typeof mixedCases]
  if (mixed || code === 'human_notice' || code === 'delegated_notice') {
    const notice = mixed ?? { version: 1, key: 'cancelled', partial: true }
    const envelope = notice.key === 'access' ? 'accessNotice'
      : notice.key.startsWith('approval_') || notice.key.startsWith('deepcrm_') ? 'approvalGate' : 'runStop'
    return { content: notice.partial ? original : notice.key, metadata: { [envelope]: { notice },
      ...(code === 'human_notice' ? { authorship: 'person' } : {}),
      ...(code === 'delegated_notice' ? { delegatedByAgentId: '00000000-0000-4000-8000-000000000001',
        delegatedFromRunId: '00000000-0000-4000-8000-000000000002' } : {}) } }
  }
  return { content: code === 'authored' ? 'Original server message.' : code,
    metadata: code === 'authored' ? {} : { agentFailureNotice: { key: code === 'provider_details' ? 'provider_rejected' : code,
      ...(code === 'provider_details' ? { provider: 'openrouter', model: 'example/model' } : {}),
      ...(code === 'work_idle' ? { agent: 'Maxis', subject: 'direct model', minutes: 30 } : {}) },
      ...(code === 'provider_connection_unavailable'
        ? { runRestart: { restartable: true, runId: 'service-recovery-run' } } : {}) } }
}
const FixtureContent = () => {
  useTranslation('channels')
  return (
  <main className="admin-chat-surface min-h-screen p-4 text-[var(--tx)]">
    <button data-switch-locale onClick={() => void i18n.changeLanguage(i18n.language === 'cs' ? 'en-GB' : 'cs')}>
      Switch locale
    </button>
    <p data-search>{buildSearchResultItems({ channels: [], projects: [], tasks: [], knowledge: [], people: [],
      agents: [], apps: [], thoughts: [], messages: [{ id: 'search', threadId: 'fixture', channelId: 'fixture',
        channelLabel: 'Room', snippet: '', createdAt: '2026-10-12T00:52:00Z', authorName: 'Maxis',
        notice: { key: 'local_receipt_missing' } }] } as unknown as GlobalSearchResults, 'receipt', 'fulltext')[0]?.primary}</p>
    <p data-preview>{conversationBodyLine({ activeRun: null, lastMessagePreview: '',
      lastMessageNotice: { key: 'local_receipt_missing' } })}</p>
    <p data-reference>{buildFeedMessageRefs([{ id: 'reference', role: 'assistant', content: 'local_receipt_missing',
      createdAt: '2026-10-12T00:52:00Z', threadId: 'fixture',
      metadata: { agentFailureNotice: { key: 'local_receipt_missing' } } }],
    { agentName: () => 'Maxis', meUserId: VIEWER }).find('reference')?.excerpt}</p>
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
      meUserId={VIEWER}
      message={{ id: code, threadId: 'expiry-fixture',
        role: code === 'human_notice' || code === 'delegated_notice' ? 'user' : 'assistant', attachmentCount: 0,
        ...fixtureMessage(code), createdAt: '2026-10-12T00:52:00Z' }}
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
)
}
const Fixture = () => useAuthSession().me ? <ToastProvider><FixtureContent /></ToastProvider> : null

await initializeLocalization()
const root = document.getElementById('root')
if (!root) throw new Error('Missing fixture root')
const client = createApiClient({ baseUrl: '', token: 'expiry-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
createRoot(root).render(<QueryClientProvider client={queries}>
  <AuthSessionProvider><ApiClientProvider client={client}><BrowserRouter><LocalBackProvider>
    <Fixture />
  </LocalBackProvider></BrowserRouter></ApiClientProvider></AuthSessionProvider>
</QueryClientProvider>)
