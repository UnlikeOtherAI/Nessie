import { useRef, useState } from 'react'
import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { KelpieAccountDevice, KelpieJobSummary } from '@nessie/schemas'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ChannelComposer } from '../../src/components/features/channels/ChannelComposer'
import { NO_MENTION_INVITE } from '../../src/components/features/channels/useMentionInviteGate'
import type { MentionInputHandle } from '../../src/components/shared/MentionInput'
import type { ComposerAttachments } from '../../src/components/features/channels/useComposerAttachments'
import { useKelpieComposer } from '../../src/components/features/kelpie/useKelpieComposer'

const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
const session = { me: { user: { id: 'fixture-user' },
  auth: { uoaSubject: 'fixture-person-uoa' }, context: {
  organizationId: 'fixture-org', teamId: 'fixture-team',
} } } as unknown as AuthSessionContextValue
const noop = () => undefined
const emptyAttachments = { staged: [], attachmentIds: [], isUploading: false, error: null,
  addFiles: noop, remove: noop, clearError: noop } as unknown as ComposerAttachments
const Composer = () => {
  const ref = useRef<MentionInputHandle | null>(null)
  const [message, setMessage] = useState('Read this page in my browser, please.')
  const [sent, setSent] = useState('')
  const kelpie = useKelpieComposer('dddddddd-0000-4000-8000-000000000001')
  return <section data-testid="actual-composer" className="space-y-3">
    <ChannelComposer mentionRef={ref} mentionEntities={[]} placeholder="Message the agent" message={message}
      isSendPending={false} hasUnresolvedAttempt={false} sendError={null} attachments={emptyAttachments}
      onChangeMessage={setMessage} onOversizePaste={noop} onSubmitText={noop}
      onSubmitForm={event => { event?.preventDefault(); setSent(JSON.stringify({ content: message,
        ...kelpie.getSendExtras() })) }} onInsertHashSign={noop} onInsertAtSign={noop} onInsertEmoji={noop}
      pendingAgentInvites={[]} invitingAgentId={null} inviteErrors={{}} onInvitePendingAgent={noop}
      onDismissPendingAgent={noop} secretCapture={null} onConfirmSecretCapture={async () => undefined}
      onDismissSecretCapture={noop} mentionInvite={NO_MENTION_INVITE} kelpieControl={kelpie.button} />
    {kelpie.dialog}
    <output className="sr-only" data-testid="sent-context">{sent}</output>
  </section>
}
export const KelpieComposerFixture = ({ devices, jobs }: {
  devices: KelpieAccountDevice[]; jobs: KelpieJobSummary[]
}) => {
  const fail = useRef(new URLSearchParams(location.search).get('state') === 'error')
  const api = { get: async (path: string) => {
    if (!path.startsWith('/api/v1/integrations/kelpie/devices')) return jobs
    if (fail.current) {
      fail.current = false
      throw new ApiClientError('Browser read refused', 'FORBIDDEN', 403)
    }
    return devices
  },
    post: async () => ({}), delete: async () => ({}) } as unknown as ApiClient
  return <QueryClientProvider client={queries}><AuthSessionContext.Provider value={session}>
    <ApiClientProvider client={api}><Composer /></ApiClientProvider>
  </AuthSessionContext.Provider></QueryClientProvider>
}
