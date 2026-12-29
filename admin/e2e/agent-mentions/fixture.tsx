import { ApiClientError, ApiClientProvider, type ApiClient } from '@nessie/client-core'
import { ChannelRecordSchema } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState, type RefObject } from 'react'
import { createRoot } from 'react-dom/client'

import { ChannelComposer } from '../../src/components/features/channels/ChannelComposer'
import type { MentionInputHandle } from '../../src/components/shared/MentionInput'
import { useChannelComposer } from '../../src/components/features/channels/useChannelComposer'
import { channelComposerDraftKey } from '../../src/components/features/channels/composer-draft'
import { AuthSessionContext, type AuthSessionContextValue } from '../../src/providers/auth-session-context'
import { ToastProvider } from '../../src/providers/ToastProvider'
import type { ChannelRecord, ThreadMessageRecord } from '../../src/lib/api-client'
import { initializeLocalization } from '../../src/i18n/i18n'
import { activateTeamContent } from '../../src/lib/team-content-context'
import '../../src/styles.css'

const stateKey = 'nessie.e2e.agent-mentions'
const channelId = '50000000-0000-4000-8000-000000000001'
const threadId = '50000000-0000-4000-8000-000000000002'
const agentId = '50000000-0000-4000-8000-000000000003'
const triggerMessageId = '50000000-0000-4000-8000-000000000004'
const userId = '50000000-0000-4000-8000-000000000005'
const agentName = 'Project Manager'
const direct = new URLSearchParams(window.location.search).has('dm')
const pair = new URLSearchParams(window.location.search).has('pair')
const agents = [{ id: agentId, name: agentName }]
if (pair) agents.push({ id: '50000000-0000-4000-8000-000000000012', name: 'Review Helper' })
const pendingBindings: Array<() => void> = []
const otherChannelId = '50000000-0000-4000-8000-000000000010'
const otherThreadId = '50000000-0000-4000-8000-000000000011'

type FixtureState = {
  acceptedCount: number
  acceptedMessages: Record<string, ThreadMessageRecord>
  agentBindingRequests: Array<{ path: string; body: Record<string, unknown> }>
  messageRequests: Array<{ path: string; body: Record<string, unknown> }>
  nextBindingRefusal?: { code: string; status: number }
  nextMessageRefusal?: { code: string; status: number }
}

declare global {
  interface Window {
    __agentMentionsFixture: {
      readState: () => FixtureState
      openOtherChannel: () => void
      releaseBinding: () => void
      pendingWrites: () => number
      setCanManageAgents: (canManage: boolean) => void
      setNextBindingRefusal: (refusal: FixtureState['nextBindingRefusal']) => void
      setNextMessageRefusal: (refusal: FixtureState['nextMessageRefusal']) => void
    }
  }
}

const initialState = (): FixtureState => ({
  acceptedCount: 0,
  acceptedMessages: {},
  agentBindingRequests: [],
  messageRequests: [],
})

const readState = (): FixtureState => {
  try {
    return JSON.parse(localStorage.getItem(stateKey) ?? '') as FixtureState
  } catch {
    return initialState()
  }
}

const writeState = (state: FixtureState) => localStorage.setItem(stateKey, JSON.stringify(state))
if (!localStorage.getItem(stateKey)) writeState(initialState())

let setCanManageAgentsState: ((value: boolean) => void) | undefined
const fixtureApiClient = {
  delete: async () => undefined,
  get: async (path: string) => direct && path === '/api/v1/identity/users'
    ? [{ id: '50000000-0000-4000-8000-000000000009', displayName: agentName, channelIds: [channelId] }]
    : [],
  getPage: async () => ({ data: [], meta: { hasMore: false, nextCursor: null } }),
  patch: async () => undefined,
  post: async (path: string, body: unknown) => {
    const state = readState()
    if (path.startsWith('/api/v1/agents/') && path.endsWith('/bindings')) {
      state.agentBindingRequests.push({ path, body: body as Record<string, unknown> })
      const refusal = state.nextBindingRefusal
      state.nextBindingRefusal = undefined
      writeState(state)
      if (pair) await new Promise<void>(resolve => { pendingBindings.push(resolve) })
      if (refusal) throw new ApiClientError('synthetic refusal', refusal.code, refusal.status)
      return { id: agentId }
    }

    if (path.endsWith('/messages')) {
      const requestBody = body as Record<string, unknown>
      state.messageRequests.push({ path, body: requestBody })
      const refusal = state.nextMessageRefusal
      state.nextMessageRefusal = undefined
      if (refusal) {
        writeState(state)
        throw new ApiClientError('synthetic refusal', refusal.code, refusal.status)
      }

      const message: ThreadMessageRecord = {
        content: String(requestBody.content),
        id: path.includes(otherThreadId) ? '50000000-0000-4000-8000-000000000013' : triggerMessageId,
        createdAt: '2026-10-30T08:00:00.000Z',
        role: 'user',
        userId,
        threadId: path.includes(otherThreadId) ? otherThreadId : threadId,
        rootMessageId: null,
        reactions: [],
        attachmentCount: 0,
      }
      state.acceptedMessages[message.id] = message
      state.acceptedCount += 1
      writeState(state)
      const mentions = requestBody.agentMentions as Array<{ agentId?: string }> | undefined
      const pendingAgentInvites = direct ? [] : agents.filter(agent =>
        mentions?.some(mention => mention.agentId === agent.id))
      return { message, pendingAgentInvites }
    }

    return undefined
  },
  postPage: async () => ({ data: [], meta: {} }),
  put: async () => undefined,
} as unknown as ApiClient

const channelFor = (canManageAgents: boolean, other: boolean): ChannelRecord => ChannelRecordSchema.parse({
  createdAt: '2026-10-30T08:00:00.000Z',
  defaultThreadId: other ? otherThreadId : threadId,
  id: other ? otherChannelId : channelId,
  label: other ? 'review' : 'sales',
  organizationId: '50000000-0000-4000-8000-000000000006',
  projectId: '50000000-0000-4000-8000-000000000007',
  projectName: 'Agent mentions',
  scope: 'project',
  teamId: '50000000-0000-4000-8000-000000000008',
  teamName: 'Agent mentions',
  type: direct ? 'dm' : 'standard',
  isGroupDm: direct,
  updatedAt: '2026-10-30T08:00:00.000Z',
  viewerCanManage: true,
  viewerCanManageAgents: canManageAgents,
  viewerIsMember: true,
  visibility: direct ? 'private' : 'public',
})

const currentUser = { id: userId, displayName: 'Alex Example', email: 'alex@example.test', role: 'owner' }
const session = {
  me: {
    user: { ...currentUser, roleIds: ['owner'], preferences: {} },
    context: { organizationId: '50000000-0000-4000-8000-000000000006', teamId: '50000000-0000-4000-8000-000000000008' },
    session: { sessionId: 'fixture-session' },
  },
  token: 'fixture-token',
} as unknown as AuthSessionContextValue
const queries = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })

const Fixture = () => {
  const [canManageAgents, setCanManageAgents] = useState(true)
  const [other, setOther] = useState(false)
  setCanManageAgentsState = setCanManageAgents
  const activeChannel = channelFor(canManageAgents, other)
  const composer = useChannelComposer({
    activeChannel,
    activeThreadId: other ? otherThreadId : threadId,
    currentUserId: userId,
    draftKey: channelComposerDraftKey(activeChannel.id),
  })
  const mentionEntities = agents.map(agent => ({ ...agent, type: 'agent' as const, trigger: '@' as const }))

  useEffect(() => {
    window.__agentMentionsFixture = {
      readState,
      openOtherChannel: () => setOther(true),
      releaseBinding: () => pendingBindings.shift()?.(),
      pendingWrites: () => queries.isMutating(),
      setCanManageAgents: (value) => setCanManageAgentsState?.(value),
      setNextBindingRefusal: (refusal) => {
        const state = readState()
        state.nextBindingRefusal = refusal
        writeState(state)
      },
      setNextMessageRefusal: (refusal) => {
        const state = readState()
        state.nextMessageRefusal = refusal
        writeState(state)
      },
    }
  }, [])

  return (
    <main className="min-h-screen bg-[var(--main)] p-4 text-[color:var(--tx)] sm:p-6">
      <h1 className="mb-4 text-xl font-semibold">{other ? 'Review channel' : 'Sales channel'}</h1>
      <div className="mx-auto grid w-full max-w-4xl gap-3">
        <ChannelComposer
          attachments={composer.attachments}
          hasUnresolvedAttempt={composer.hasUnresolvedAttempt}
          inviteErrors={composer.inviteErrors}
          invitingAgentId={composer.invitingAgentId}
          isSendPending={composer.isSendPending}
          mentionEntities={mentionEntities}
          mentionInvite={composer.mentionInvite}
          mentionRanges={composer.mentionRanges}
          mentionRef={composer.mentionRef as RefObject<MentionInputHandle | null>}
          message={composer.message}
          onChangeMessage={composer.setMessage}
          onConfirmSecretCapture={composer.confirmSecretCapture}
          onDismissPendingAgent={composer.dismissPendingAgent}
          onDismissSecretCapture={composer.dismissSecretCapture}
          onInsertAtSign={() => composer.mentionRef.current?.insertAtSign()}
          onInsertEmoji={composer.insertEmoji}
          onInsertHashSign={() => composer.mentionRef.current?.insertHashSign()}
          onInvitePendingAgent={(id) => void composer.invitePendingAgent(id)}
          onOversizePaste={composer.setOversizePaste}
          onSubmitForm={composer.sendMessageSubmit}
          onSubmitText={(text, mentions) => { void composer.sendText(text, mentions) }}
          pendingAgentInvites={composer.pendingAgentInvites}
          placeholder="Write a message"
          secretCapture={composer.secretCapture}
          sendError={composer.sendError}
        />
      </div>
    </main>
  )
}

activateTeamContent({
  apiOrigin: 'http://fixture.example',
  organizationId: '50000000-0000-4000-8000-000000000006',
  teamId: '50000000-0000-4000-8000-000000000008',
  userId,
})
await initializeLocalization()
createRoot(document.getElementById('root')!).render(
  <AuthSessionContext.Provider value={session}>
    <QueryClientProvider client={queries}>
      <ApiClientProvider client={fixtureApiClient}>
        <ToastProvider><Fixture /></ToastProvider>
      </ApiClientProvider>
    </QueryClientProvider>
  </AuthSessionContext.Provider>,
)
