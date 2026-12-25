import { useTranslation } from 'react-i18next'
import type { AgentRecord, ChannelRecord, ThreadMessageRecord, UserRecord } from '../../../lib/api-client'
import type { PendingStreamMessage } from '../../../facades/threads/thinking'
import { useLocateThreadMessage } from '../../../facades/threads/hooks'
import { notifyMutationError } from '../../../providers/ToastProvider'
import { useComposerPolicy } from './composer-policy'
import type { FeedSteering, ThoughtSteerHandlers } from './feed-steering'
import { steeringReach, steeringSubLineMessage, steersFromThoughtProcess } from './steering-reach'
import { ThoughtProcessComposer } from './ThoughtProcessComposer'
import type { OpenThreadOptions } from './useReplyThread'

type FeedSteeringInput = {
  activeChannel: ChannelRecord | null
  activeThreadId: string | null | undefined
  /** The room's agents: the ones a composer may name. */
  agents: readonly AgentRecord[]
  /** This surface draws a composer the viewer may send from. */
  canPost: boolean
  currentUserId: string | undefined
  /** The exchange this surface writes to: null for the main chat, its root for a reply thread. */
  exchangeRootId: string | null
  idlePlaceholder: string
  /** Scrolls this surface to a message it holds and flashes it. */
  jumpHere?: (messageId: string) => void
  /** The messages this surface renders. */
  messages: readonly ThreadMessageRecord[]
  openThread: (rootId: string, options?: OpenThreadOptions) => void
  pending: readonly PendingStreamMessage[]
  users: readonly UserRecord[]
}

const inExchange = (message: ThreadMessageRecord, rootId: string | null): boolean =>
  rootId === null ? !message.rootMessageId : message.id === rootId || message.rootMessageId === rootId

/**
 * One message surface's steering, from the one predicate (`steering-reach.ts`):
 * what its composer promises, the slim row above it when the agent answers in
 * a thread, the quiet line under the viewer's own newest message, and what the
 * bubble's thought process may do — take a thought steer from its requester
 * and open a chat message the run read. The channel feed and a reply thread
 * differ only in the exchange they write to.
 */
export const useFeedSteering = (input: FeedSteeringInput) => {
  const { t } = useTranslation('channels')
  const locate = useLocateThreadMessage()
  const { workingPlaceholder } = useComposerPolicy()
  const { activeChannel, activeThreadId, currentUserId, exchangeRootId, openThread } = input
  const room = { agents: input.agents, channel: activeChannel, currentUserId, users: input.users }
  const reach = steeringReach({ ...room, pending: input.pending, rootMessageId: exchangeRootId })
  const exchange = input.messages.filter((message) => inExchange(message, exchangeRootId))
  const marked = steeringSubLineMessage({ currentUserId, messages: exchange, reach })
  // The run answers in a thread while this is the main chat: the row above
  // the composer says so and opens it, and the placeholder stays plain.
  const runThread = reach?.reach === 'after_finish' && exchangeRootId === null ? reach.runRoot : null
  const agent = reach?.agent.name ?? ''
  const placeholder = !reach ? input.idlePlaceholder
    : reach.reach === 'next_step' ? workingPlaceholder ?? t('channels.messageWorkingAgent', { recipient: agent })
      : runThread ? t('compose.messagePlaceholder') : t('steering.composer.afterFinish', { agent })

  const onJumpToMessage = (messageId: string) => {
    if (!activeThreadId) return
    void locate(activeThreadId, messageId).then(({ message }) => {
      const root = message.rootMessageId ?? null
      if (input.jumpHere && inExchange(message, exchangeRootId)) input.jumpHere(message.id)
      else openThread(root ?? message.id, { messageId: message.id })
    }, () => notifyMutationError(t('messageFeed.linkUnavailable')))
  }

  const feed: FeedSteering = {
    onJumpToMessage,
    ...(activeChannel && activeThreadId && currentUserId ? {
      renderComposer: (entry: PendingStreamMessage, agentName: string, steers: ThoughtSteerHandlers) =>
        steersFromThoughtProcess(entry, currentUserId, true) ? (
          <ThoughtProcessComposer activeChannel={activeChannel} activeThreadId={activeThreadId} agentName={agentName}
            currentUserId={currentUserId} key={entry.runId} runId={entry.runId} steers={steers} />
        ) : null,
    } : {}),
    subLine: marked ? {
      messageId: marked.messageId,
      text: t(marked.reach.reach === 'next_step' ? 'steering.readsAtNextStep' : 'steering.seesAfterFinish', {
        agent: marked.reach.agent.name,
      }),
    } : null,
  }

  const threadLink = runThread && input.canPost ? (
    <div className="flex flex-wrap items-center gap-x-1.5 px-5 pb-1 text-xs text-[color:var(--tx3)]"
      data-testid="steering-thread-row">
      <span>{t('steering.composer.inThread', { agent })}</span>
      <span aria-hidden="true">·</span>
      <button
        className="text-[var(--accent)] hover:underline pointer-coarse:min-h-11"
        data-testid="steering-thread-link"
        onClick={() => openThread(runThread, { focusComposer: true })}
        type="button"
      >
        {/* A button inherits the body font (styles.css), so the size sits on the label. */}
        <span className="text-xs font-semibold">{t('steering.composer.openThread')}</span>
      </button>
    </div>
  ) : null

  return { feed, placeholder, threadLink }
}
