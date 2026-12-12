import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import { MemoryRouter } from 'react-router-dom'

import { ChannelHeader } from '../../src/components/features/channels/ChannelHeader'
import { ConversationReminders } from '../../src/components/features/channels/details/ConversationReminders'
import { useConversationReminders } from '../../src/facades/threads/reminders'
import type { ChannelRecord } from '../../src/lib/api-client'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

const threadId = '11111111-1111-4111-8111-111111111111'
const reminderId = '22222222-2222-4222-8222-222222222222'
const agentId = '33333333-3333-4333-8333-333333333333'
let pending = true
let rejectNextCancel = true
const calls: string[] = []
const client = {
  get: async (path: string) => {
    calls.push(`GET ${path}`)
    if (path === `/api/v1/messaging/threads/${threadId}/reminders`) return { nextCursor: null, reminders: pending
      ? [{ id: reminderId, agentId, dueAt: new Date(Date.now() + 30 * 60_000).toISOString(), note: 'Check the report' }]
      : [] }
    throw new Error(`Unexpected fixture GET: ${path}`)
  },
  delete: async (path: string) => {
    calls.push(`DELETE ${path}`)
    if (path !== `/api/v1/messaging/threads/${threadId}/reminders/${reminderId}`) throw new Error(`Unexpected DELETE: ${path}`)
    if (rejectNextCancel) {
      rejectNextCancel = false
      throw new Error('Synthetic cancellation refusal')
    }
    pending = false
    return { cancelled: true }
  },
} as unknown as ApiClient

declare global {
  interface Window { __reminderFixture: { calls: string[]; pending: () => boolean } }
}
window.__reminderFixture = { calls, pending: () => pending }

const channel = {
  id: '44444444-4444-4444-8444-444444444444', label: 'Report chat',
  type: 'dm', visibility: 'private', systemChannelType: null,
} as unknown as ChannelRecord

const Fixture = () => {
  const [details, setDetails] = useState(false)
  const reminders = useConversationReminders(threadId)
  return <main className="min-h-screen bg-[color:var(--main)] text-[color:var(--tx)]">
    <ChannelHeader
      activeCall={false} activeChannel={channel} boundAgents={[]} callEligible={false} callMeetingUri={null}
      callStarting={false} channelUsers={[]} chatToolAgents={[]} hideConversations={true}
      conversation={{ eyebrow: 'Private conversation', title: 'Report chat' }} conversationRename={null}
      conversationAgent={null} onOpenRoute={() => undefined}
      externalAgentIdentity={null} isExternalAgentConversation={false} isPersonalAssistantConversation={false}
      personalAssistantPresenceCount={0} joinPending={false} onCallButton={() => undefined}
      onJoin={() => undefined} onOpenChatTool={() => undefined} onOpenDetails={() => setDetails(true)}
      onOpenMembers={() => undefined} onToggleSearch={() => undefined}
      hasPendingReminders={Boolean(reminders.data?.pages.some((page) => page.reminders.length || page.nextCursor))}
      searchOpen={false} titleFavorite={null} voiceCallActive={false} voiceCallSupported={false}
    />
    {details ? <div className="mx-auto max-w-2xl p-5">
      <h1 className="mb-5 text-lg">Conversation details</h1>
      <ConversationReminders threadId={threadId} />
      <button className="mt-5" onClick={() => setDetails(false)} type="button">Back</button>
    </div> : null}
  </main>
}

const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Fixture root missing')
window.localStorage.setItem('nessie.language', 'en-GB')
void initializeLocalization().then(() => createRoot(root).render(
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ApiClientProvider client={client}><MemoryRouter><Fixture /></MemoryRouter></ApiClientProvider>
  </QueryClientProvider>,
))
