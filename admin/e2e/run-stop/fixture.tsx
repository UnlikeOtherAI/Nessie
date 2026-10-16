import { ApiClientProvider, createApiClient } from '@nessie/client-core'
import { parseAgentId, parseThreadId } from '@nessie/schemas'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'

import { AgentIdentityBlock } from '../../src/components/features/agents/AgentIdentityBlock'
import { ChannelLiveStreamTail } from '../../src/components/features/channels/ChannelLiveStreamTail'
import { AgentLivenessHint } from '../../src/components/features/channels/AgentLivenessHint'
import { useAgentLivenessHint } from '../../src/components/features/channels/useAgentLivenessHint'
import { ToastProvider } from '../../src/providers/ToastProvider'
import { ChannelComposer } from '../../src/components/features/channels/ChannelComposer'
import { NO_MENTION_INVITE } from '../../src/components/features/channels/useMentionInviteGate'
import { steeringReach } from '../../src/components/features/channels/steering-reach'
import type { MentionInputHandle } from '../../src/components/shared/MentionInput'
import { RunStopContinue } from '../../src/components/features/channels/RunStopContinue'
import { ThinkingBubble } from '../../src/components/features/channels/ThinkingBubble'
import type { AgentIdentity } from '../../src/components/shared/agent-identity'
import { agentKeys } from '../../src/facades/agents/keys'
import type { PendingStreamMessage } from '../../src/facades/threads/thinking'
import type { AgentRecord, ThreadMessageRecord } from '../../src/lib/api-client'
import { LocalBackProvider } from '../../src/navigation/LocalBackContext'
import { initializeLocalization } from '../../src/i18n/i18n'
import '../../src/styles.css'

/**
 * Stop where a person watches a run: the thinking bubble at the tail of a
 * channel, the compact one under a thread's root, and the agent page's status
 * pill — all real components over the real API client, with the runner
 * answering `/api/**` so the cancel it asserts is the request on the wire.
 *
 * The run's live state is driven the way the product drives it: a bubble
 * leaves when `stream.done` would remove it, and the agent header re-reads
 * its status when `run.updated` would invalidate it. Both are exposed on
 * `window.__runStopFixture` for the runner.
 */

const RUN_CHANNEL = '00000000-0000-4000-8000-0000000000a1'
const RUN_THREAD = '00000000-0000-4000-8000-0000000000a2'
const RUN_REPLY = '00000000-0000-4000-8000-0000000000a7'
const AGENT_PAGE_ID = '00000000-0000-4000-8000-0000000000b3'

const cto: AgentIdentity = { id: '00000000-0000-4000-8000-0000000000b1', name: 'CTO', role: 'Chief technology officer' }
const researcher: AgentIdentity = { id: '00000000-0000-4000-8000-0000000000b2', name: 'Researcher', role: 'Web researcher' }
const designer: AgentIdentity = { id: '00000000-0000-4000-8000-0000000000b4', name: 'Agent Designer', role: 'Agent designer' }

const initialEntries: PendingStreamMessage[] = [
  {
    agentId: cto.id,
    content: '',
    rootMessageId: null,
    runId: RUN_CHANNEL,
    // The person the working composer is drawn for started this run.
    steeringRequesterUserId: 'fixture-person',
    thinking: [
      { content: 'Reading the open tickets on the board.', id: '1', kind: 'reasoning' },
      { content: 'executor_mcp_call kelpie navigate', id: '2', kind: 'tool' },
    ],
  },
  {
    agentId: researcher.id,
    content: '',
    rootMessageId: '00000000-0000-4000-8000-0000000000c1',
    runId: RUN_THREAD,
    thinking: [{ content: 'Searching for the release notes.', id: '3', kind: 'reasoning' }],
  },
  {
    agentId: designer.id,
    content: '',
    rootMessageId: '00000000-0000-4000-8000-0000000000c2',
    runId: RUN_REPLY,
    thinking: [],
  },
]

type AgentStatus = AgentRecord['status']

const agentRecord = (status: AgentStatus) => ({
  id: AGENT_PAGE_ID,
  lastActivityAt: '2026-09-23T09:00:00.000Z',
  name: 'Release manager',
  provider: 'openai',
  role: 'Ships the weekly release',
  status,
  systemManaged: false,
  visibility: 'team',
}) as unknown as AgentRecord

const client = createApiClient({ baseUrl: '', token: 'run-stop-fixture' })
const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })

const LivenessFixture = () => {
  const [messages, setMessages] = useState<ThreadMessageRecord[]>([])
  const [pending, setPending] = useState<PendingStreamMessage[]>([])
  const { markSent, visible } = useAgentLivenessHint({
    hasRespondingAgent: true, meUserId: 'me', messages, pendingMessages: pending, surfaceKey: 'liveness',
  })
  const react = (emoji: string) => setMessages([{
    content: 'ahoj, mrkneš na to?', createdAt: '2026-09-27T10:00:00Z', id: 'message',
    role: 'user', threadId: parseThreadId(RUN_THREAD), userId: 'me',
    reactions: [{ agentId: parseAgentId(cto.id), createdAt: '2026-09-27T10:00:00Z', emoji, id: 'reaction', messageId: 'message' }],
  }])
  return <section aria-label="Immediate feedback" className="grid gap-1">
    <button onClick={markSent}>Send message</button>
    <button onClick={() => react('👀')}>Agent starts working</button>
    <button onClick={() => react('👍')}>Agent acknowledges</button>
    <button onClick={() => setPending([initialEntries[0]!])}>Run starts</button>
    {visible ? <AgentLivenessHint /> : null}
    <ChannelLiveStreamTail
      isDedicatedAgentConversation={false} onOpenThoughtProcess={() => undefined}
      pendingMessages={pending} renderContent={(text) => text}
      resolveAgentIdentity={() => ({ agent: cto, name: cto.name })} thinkingSurface="channel" token={null}
    />
  </section>
}

const WorkingComposerFixture = ({ pending }: { pending: PendingStreamMessage[] }) => {
  const { t } = useTranslation('channels')
  const mentionRef = useRef<MentionInputHandle | null>(null)
  const [message, setMessage] = useState('')
  const reach = steeringReach({
    channel: { type: 'dm' }, users: [{ id: 'fixture-person' }], currentUserId: 'fixture-person',
    agents: [cto], pending, rootMessageId: null,
  })
  const recipient = reach?.reach === 'next_step' ? reach.agent.name : null
  return <section aria-label="Working composer">
    <ChannelComposer
      attachments={{ staged: [], error: null, isUploading: false, attachmentIds: [],
        addFiles: () => undefined, removeStaged: () => undefined, clearStaged: () => undefined,
        restoreStaged: () => undefined }}
      mentionRef={mentionRef} mentionEntities={[]} mentionInvite={NO_MENTION_INVITE}
      placeholder={recipient
        ? t('channels.messageWorkingAgent', { recipient }) : t('channels.messageRecipient', { recipient: cto.name })}
      message={message} onChangeMessage={setMessage} isSendPending={false} hasUnresolvedAttempt={false}
      sendError={null} pendingAgentInvites={[]} invitingAgentId={null} inviteErrors={{}} secretCapture={null}
      onConfirmSecretCapture={async () => undefined} onDismissSecretCapture={() => undefined}
      onInvitePendingAgent={() => undefined} onDismissPendingAgent={() => undefined}
      onOversizePaste={() => undefined} onSubmitText={() => undefined}
      onSubmitForm={(event) => event?.preventDefault()}
      onInsertHashSign={() => mentionRef.current?.insertHashSign()}
      onInsertAtSign={() => mentionRef.current?.insertAtSign()} onInsertEmoji={() => undefined}
    />
  </section>
}

const Fixture = () => {
  const [entries, setEntries] = useState(initialEntries)
  const [agentStatus, setAgentStatus] = useState<AgentStatus>('thinking')
  const [opened, setOpened] = useState<string[]>([])

  useEffect(() => {
    ;(window as typeof window & { __runStopFixture: unknown }).__runStopFixture = {
      streamText: (runId: string, delta: string) => {
        setEntries((current) => current.map((entry) => entry.runId === runId
          ? { ...entry, content: entry.content + delta } : entry))
      },
      // `stream.done` for that run: the bubble is removed.
      streamDone: (runId: string) => {
        setEntries((current) => current.filter((entry) => entry.runId !== runId))
      },
      // `run.updated`: the agent caches are invalidated and re-read.
      runUpdated: (status: AgentStatus) => {
        setAgentStatus(status)
        void queries.invalidateQueries({ queryKey: agentKeys.status(AGENT_PAGE_ID) })
      },
    }
  }, [])

  const open = (runId: string) => setOpened((current) => [...current, runId])
  const threadEntry = entries.find((entry) => entry.runId === RUN_THREAD)

  return (
    <main className="grid min-h-screen content-start gap-6 bg-[color:var(--bg)] py-6 text-[color:var(--tx)]">
      <section aria-label="Channel" className="grid gap-1">
        <h1 className="px-5 text-lg font-semibold">Project channel</h1>
        <article className="admin-msg-row relative py-1">
          <div className="min-w-0 flex-1 text-sm">
            <span className="font-bold">Ondrej</span>
            <p>Find the release notes for 0.1.12, please.</p>
          </div>
        </article>
        {threadEntry ? (
          <ThinkingBubble
            agent={researcher}
            agentName={researcher.name}
            entry={threadEntry}
            onOpen={open}
            token={null}
            variant="compact"
          />
        ) : null}
        <ChannelLiveStreamTail
          isDedicatedAgentConversation={false}
          onOpenThoughtProcess={open}
          pendingMessages={entries.filter((entry) => entry.rootMessageId === null)}
          renderContent={(text) => text}
          resolveAgentIdentity={() => ({ agent: cto, name: cto.name })}
          thinkingSurface="channel"
          token={null}
        />
      </section>

      <section aria-label="Reply thread" className="grid gap-1">
        <h2 className="px-5 text-lg font-semibold">Reply thread</h2>
        <article className="admin-msg-row relative py-1">
          <div className="min-w-0 flex-1 text-sm">
            <span className="font-bold">Ondrej</span>
            <p>Can you see the model now?</p>
          </div>
        </article>
        <ChannelLiveStreamTail
          isDedicatedAgentConversation={false}
          onOpenThoughtProcess={open}
          pendingMessages={entries.filter((entry) => entry.runId === RUN_REPLY)}
          renderContent={(text) => text}
          resolveAgentIdentity={() => ({ agent: designer, name: designer.name })}
          thinkingSurface="thread"
          token={null}
        />
      </section>

      <section aria-label="Paused run" className="px-5">
        <p>Paused. Continue, or reply to carry on.</p>
        <RunStopContinue metadata={{ runStop: {
          runId: RUN_THREAD, stopReason: 'paused',
          checkpointId: '00000000-0000-4000-8000-0000000000c1', continuable: true,
        } }} />
      </section>

      <WorkingComposerFixture pending={entries} />

      <LivenessFixture />

      <section aria-label="Agent page" className="flex items-start gap-3 px-5">
        <AgentIdentityBlock
          agent={agentRecord(agentStatus)}
          avatar={false}
          canEditAvatar={false}
          headingLevel="h2"
        />
      </section>

      <p className="px-5 text-xs text-[color:var(--tx3)]" data-testid="opened">
        {opened.length > 0 ? `Opened: ${opened.join(', ')}` : 'Nothing opened'}
      </p>
    </main>
  )
}

await initializeLocalization()
const root = document.querySelector('#root')
if (!(root instanceof HTMLElement)) throw new Error('Run stop fixture root is missing.')
createRoot(root).render(
  <QueryClientProvider client={queries}>
    <ApiClientProvider client={client}>
      <BrowserRouter>
        <LocalBackProvider>
          <ToastProvider><Fixture /></ToastProvider>
        </LocalBackProvider>
      </BrowserRouter>
    </ApiClientProvider>
  </QueryClientProvider>,
)
