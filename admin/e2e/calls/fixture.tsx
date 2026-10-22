import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { ChannelMessageBody } from '../../src/components/features/channels/ChannelMessageBody'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import { CallBanner } from '../../src/components/shared/CallBanner'
import { CallerCallDialog } from '../../src/components/features/channels/CallerCallDialog'
import { initializeLocalization } from '../../src/i18n/i18n'
import type { CallRecord } from '../../src/lib/api-client'
import '../../src/styles.css'

const call: CallRecord = {
  id: '11111111-1111-4111-8111-111111111111', channelId: '22222222-2222-4222-8222-222222222222',
  channelName: 'Design', roomId: null, provider: 'jitsi', meetingUri: 'https://meet.example/room',
  startedById: '33333333-3333-4333-8333-333333333333', startedByDisplayName: null,
  startedAt: new Date().toISOString(), ringExpiresAt: new Date(Date.now() + 45_000).toISOString(),
  endedAt: null, revision: 1, status: 'ringing', participants: [],
  invites: [{ userId: '44444444-4444-4444-8444-444444444444', displayName: null,
    respondedAt: null, state: 'ringing' }],
}
const Fixture = () => {
  const [open, setOpen] = useState(true)
  return <><CallBanner callerName={call.startedByDisplayName} meetingUri={call.meetingUri!} />
    <main className="p-4"><ChannelMessageBody readOnly message={{ id: call.id, threadId: call.channelId,
      role: 'assistant', content: 'Missed call from Historical copied name', attachmentCount: 0,
      metadata: { kind: 'call_missed' }, createdAt: call.startedAt }} canDelete={false} canEdit={false}
      meUserId={call.startedById} token={null} isExternalAgentConversation={false} renderContent={text => text}
      isEditingMessage={false} editingContent="" updatePending={false}
      onStartEdit={() => undefined} onChangeEditingContent={() => undefined} onSubmitEdit={() => undefined}
      onCancelEdit={() => undefined} onAddReaction={() => undefined} onConfirmDelete={() => undefined}
      resolveReactorName={() => 'Unknown user'} /></main>
    {open ? <CallerCallDialog call={call} channelLabel="Design" actionPending={false} actionError={null}
    onClose={() => setOpen(false)} onCancel={() => setOpen(false)} onEnd={() => setOpen(false)} /> : null}</>
}
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Call fixture root missing')
const client = createApiClient({ baseUrl: '', token: null })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
void initializeLocalization().then(() => createRoot(root).render(
  <QueryClientProvider client={queries}><AuthSessionProvider><ApiClientProvider client={client}>
    <AgentIdentityProvider>
    <BrowserRouter><ToastProvider><Fixture /></ToastProvider></BrowserRouter>
  </AgentIdentityProvider></ApiClientProvider></AuthSessionProvider></QueryClientProvider>,
))
