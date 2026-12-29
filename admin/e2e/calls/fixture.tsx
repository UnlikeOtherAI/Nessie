import { ApiClientError, ApiClientProvider, createApiClient, type ApiClient } from '@nessie/client-core'
import { CallRecordSchema } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, MemoryRouter } from 'react-router-dom'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { FocusModeContext } from '../../src/providers/FocusModeProvider'
import { IncomingCallProvider } from '../../src/providers/IncomingCallProvider'
import { ChannelMessageBody } from '../../src/components/features/channels/ChannelMessageBody'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { AuthSessionProvider } from '../../src/providers/AuthSessionProvider'
import { AgentIdentityProvider } from '../../src/providers/AgentIdentityProvider'
import { CallBanner } from '../../src/components/shared/CallBanner'
import { ResponsivePageHeader } from '../../src/components/shared/ResponsivePageHeader'
import { pageHeaderRenderProps } from '../../src/components/shared/screen-bar-actions'
import { channelCallHeaderAction } from '../../src/components/features/channels/channel-header-presentation'
import { CallerCallDialog, StartCallFailureDialog } from '../../src/components/features/channels/CallerCallDialog'
import { useChannelCall } from '../../src/components/features/channels/workspace/useChannelCall'
import { initializeLocalization } from '../../src/i18n/i18n'
import type { CallRecord, ChannelRecord } from '../../src/lib/api-client'
import '../../src/styles.css'

const call = CallRecordSchema.parse({
  id: '11111111-1111-4111-8111-111111111111', channelId: '22222222-2222-4222-8222-222222222222',
  channelName: 'Design', roomId: null, provider: 'jitsi', meetingUri: 'https://meet.example/room',
  startedById: '33333333-3333-4333-8333-333333333333', startedByDisplayName: null,
  startedAt: new Date().toISOString(), ringExpiresAt: new Date(Date.now() + 45_000).toISOString(),
  endedAt: null, revision: 1, status: 'ringing', participants: [],
  invites: [{ userId: '44444444-4444-4444-8444-444444444444', displayName: null,
    respondedAt: null, state: 'ringing' }],
})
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
// Caller and recipient actions stay in this tab. Delay the read after a
// completed call so that showing an obsolete Join link is observable.
const scenario = new URLSearchParams(location.search).get('scenario')
const invitee = scenario === 'start-accepted' || scenario === 'start-declined'
let live: CallRecord | null = invitee ? {
  ...call, status: 'active', invites: [{
    ...call.invites[0]!, state: scenario === 'start-accepted' ? 'accepted' : 'declined',
  }],
} : null
let finishes = 0
const finish = (status: 'ended' | 'cancelled') => {
  if (!live || (status === 'cancelled') !== (live.status === 'ringing')) throw new Error('Wrong call action')
  if (++finishes === 1) throw new TypeError('Synthetic refusal')
  const completed = { ...live, status, revision: live.revision + 1, endedAt: new Date().toISOString() }
  live = null
  return completed
}
const startClient = {
  get: async () => {
    if (scenario === 'start-refresh' && (live || finishes)) throw new ApiClientError('Unavailable', undefined, 503)
    if (finishes > 1 && !live) await new Promise(resolve => window.setTimeout(resolve, 15_000))
    return live
  },
  post: async (path: string) => {
    if (path === `/api/v1/messaging/calls/${call.id}/cancel`) return finish('cancelled')
    if (scenario === 'start-refresh' && path === `/api/v1/messaging/calls/${call.id}/end`) {
      live = null
      finishes++
      throw new ApiClientError('Call is no longer active', 'CALL_NOT_ACTIVE', 409)
    }
    if (scenario === 'start-replaced' && path === `/api/v1/messaging/calls/${call.id}/end`) {
      live = {
        ...call, id: '88888888-8888-4888-8888-888888888888', status: 'active',
        meetingUri: 'https://meet.example/replacement',
      }
      throw new ApiClientError('Call is no longer active', 'CALL_NOT_ACTIVE', 409)
    }
    if (path === `/api/v1/messaging/calls/${call.id}/end`) return finish('ended')
    if (path !== `/api/v1/messaging/channels/${call.channelId}/call`) throw new Error('Unexpected meeting target')
    if (['start-cancel', 'start-end', 'start-replaced', 'start-refresh'].includes(scenario ?? '')) {
      live = { ...call, status: scenario === 'start-cancel' ? 'ringing' : 'active' }
      return live
    }
    if (scenario === 'start-teams') throw new ApiClientError('Refused', 'TEAMS_LINK_FAILED', 502)
    if (scenario === 'start-google') throw new ApiClientError('Refused', 'GOOGLE_ACCOUNT_AMBIGUOUS', 409)
    if (scenario === 'start-microsoft') throw new ApiClientError('Refused', 'MICROSOFT_ACCOUNT_AMBIGUOUS', 409)
    if (scenario === 'start-google-missing') throw new ApiClientError('Refused', 'GOOGLE_NOT_CONNECTED', 409)
    if (scenario === 'start-microsoft-missing') throw new ApiClientError('Refused', 'MICROSOFT_NOT_CONNECTED', 409)
    throw new TypeError('Offline')
  },
} as unknown as ApiClient
const StartFixture = () => {
  const { t } = useTranslation('channels')
  const activeChannel = { id: call.channelId, type: 'standard' } as ChannelRecord
  const state = useChannelCall({ activeChannel, callEligible: true })
  const action = channelCallHeaderAction({
    activeCall: state.activeCall, activeChannel, callEligible: true, callStarting: state.callStarting,
    isExternalAgentConversation: false, isPersonalAssistantConversation: false, onCallButton: state.onCallButton,
    t, viewerUserId: invitee ? call.invites[0]!.userId : call.startedById,
    voiceCallActive: false, voiceCallSupported: false,
  })
  return (
    <main className="p-4">
      <ResponsivePageHeader title="Design" {...pageHeaderRenderProps(action ? [action] : [], () => undefined)} />
      {state.activeCall?.meetingUri ? (
        <CallBanner callerName={state.activeCall.startedByDisplayName} meetingUri={state.activeCall.meetingUri} />
      ) : null}
      {state.callerDialogCall ? (
        <CallerCallDialog actionError={state.callActionError} actionPending={state.callActionPending}
          call={state.callerDialogCall} channelLabel="Design" onCancel={state.onFinishCall}
          onClose={state.onCloseCallerDialog} onEnd={state.onFinishCall} />
      ) : null}
      <StartCallFailureDialog code={state.startCallFailureCode} existingCall={state.activeCall}
        onClose={state.onCloseStartCallFailure} open={Boolean(state.startCallFailureCode)} />
    </main>
  )
}
const recipient = { token: null, me: { user: { id: call.invites[0]!.userId, preferences: {} },
  auth: { providerType: 'local-bootstrap' } } } as unknown as AuthSessionContextValue
let attempts = 0
const recipientClient = {
  get: async () => ({ ...call, ringExpiresAt: new Date(Date.now() + (scenario === 'expires' ? 8000 : 600_000)).toISOString() }),
  post: async () => {
    if (++attempts === 1) throw new TypeError('Synthetic response lost')
    return call
  },
} as unknown as ApiClient
const intent = scenario === 'accept' ? 'acceptCall' : 'incomingCall'
const Recipient = () => (
  <AuthSessionContext.Provider value={recipient}>
    <ApiClientProvider client={scenario?.startsWith('start-') ? startClient : recipientClient}>
      <FocusModeContext.Provider value={{ focusModeEnabled: true, updating: false,
        setFocusModeEnabled: () => undefined, toggleFocusMode: () => undefined }}>
        <MemoryRouter initialEntries={[`/channels/${call.channelId}?${intent}=${call.id}`]}>
          {scenario?.startsWith('start-') ? <StartFixture /> : (
            <IncomingCallProvider><main>Design</main></IncomingCallProvider>
          )}
        </MemoryRouter>
      </FocusModeContext.Provider>
    </ApiClientProvider>
  </AuthSessionContext.Provider>
)
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Call fixture root missing')
const client = createApiClient({ baseUrl: '', token: null })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
void initializeLocalization().then(() => createRoot(root).render(
  <QueryClientProvider client={queries}>{scenario ? <Recipient /> : <AuthSessionProvider><ApiClientProvider client={client}>
    <AgentIdentityProvider>
    <BrowserRouter><ToastProvider><Fixture /></ToastProvider></BrowserRouter>
  </AgentIdentityProvider></ApiClientProvider></AuthSessionProvider>}</QueryClientProvider>,
))
