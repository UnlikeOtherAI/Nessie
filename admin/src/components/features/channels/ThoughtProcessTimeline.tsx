import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUpRight, Check } from 'lucide-react'
import type { ViewableAttachment } from '../../shared/AttachmentViewer'
import { ToolScreenshots } from '../../shared/ToolScreenshots'
import { thinkingLineLabel } from './thinking-line-label'
import type { SteerOutcome, ThoughtTimelineItem } from './thought-timeline'
import { ThoughtPersonRow } from './ThoughtPersonRow'
import type { SteerToChatState } from './useThoughtSteers'

type ThoughtProcessTimelineProps = {
  agentName: string
  chat: Record<string, SteerToChatState>
  emptyLabel: string
  items: ThoughtTimelineItem[]
  onJumpToMessage?: (messageId: string) => void
  onOpenScreenshot: (attachment: ViewableAttachment) => void
  onSendToChat: (steer: { content: string; id: string }) => void
  token: string | null
  viewerUserId: string | null
}

const OUTCOME_COPY: Record<Exclude<SteerOutcome, 'waiting'>, string> = {
  finished: 'steering.thought.finished',
  not_steerable: 'steering.thought.notSteerable',
  paused: 'steering.thought.paused',
  stopped: 'steering.thought.stopped',
  suspended: 'steering.thought.suspended',
}

const ThinkingDots = () => (
  <span aria-hidden="true" className="thinking-dots"><span /><span /><span /></span>
)

/**
 * The run's record in order: its thinking, each message it read where it read
 * it — a person's row, picture and name — and at the foot the viewer's thought
 * steers it has not read, saying whether it still will.
 */
export const ThoughtProcessTimeline = ({
  agentName, chat, emptyLabel, items, onJumpToMessage, onOpenScreenshot, onSendToChat, token, viewerUserId,
}: ThoughtProcessTimelineProps): ReactNode => {
  const { t } = useTranslation('channels')
  if (items.length === 0) {
    return <p className="text-sm text-[color:var(--tx3)]">{emptyLabel}</p>
  }

  const sendToChat = (steer: { content: string; id: string; sentToChatAt: string | null }) => {
    const state = chat[steer.id]
    if (steer.sentToChatAt || state === 'sent') {
      return (
        <span className="flex items-center gap-1" data-testid="thought-steer-sent">
          <Check aria-hidden="true" className="h-3.5 w-3.5" />
          {t('steering.thought.sentToChat')}
        </span>
      )
    }
    return (
      <>
        {state === 'failed' ? (
          <span className="text-[color:var(--danger-text)]" role="alert">{t('steering.thought.sendToChatFailed')}</span>
        ) : null}
        <button
          className="admin-button admin-button-secondary admin-button-compact"
          data-testid="thought-steer-send-to-chat"
          disabled={state === 'sending'}
          onClick={() => onSendToChat(steer)}
          type="button"
        >
          {state === 'sending' ? t('steering.thought.sendingToChat') : t('steering.thought.sendToChat')}
        </button>
      </>
    )
  }

  return (
    <>
      {items.map((item) => {
        if (item.kind === 'read') {
          const { messageId } = item
          return (
            <ThoughtPersonRow
              action={messageId && onJumpToMessage ? (
                <button
                  className="flex shrink-0 items-center gap-1 rounded font-semibold text-[var(--accent)] hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] pointer-coarse:-my-2.5 pointer-coarse:min-h-11"
                  data-testid="thought-person-jump"
                  onClick={() => onJumpToMessage(messageId)}
                  type="button"
                >
                  {/* A button inherits the body font (styles.css), so the size sits on the label. */}
                  <span className="text-xs">{t('steering.thought.jump')}</span>
                  <ArrowUpRight aria-hidden="true" className="h-3.5 w-3.5" />
                </button>
              ) : undefined}
              authorUserId={item.authorUserId}
              authorAgentId={item.authorAgentId}
              content={item.content}
              key={item.key}
              token={token}
            />
          )
        }
        if (item.kind === 'steer') {
          return (
            <ThoughtPersonRow
              authorUserId={viewerUserId}
              content={item.content}
              key={item.key}
              pending
              status={item.outcome === 'waiting' ? (
                <span className="flex items-center gap-2" data-testid="thought-steer-waiting">
                  <ThinkingDots />
                  {t('steering.readsAtNextStep', { agent: agentName })}
                </span>
              ) : (
                <>
                  <span data-testid="thought-steer-unread">{t(OUTCOME_COPY[item.outcome], { agent: agentName })}</span>
                  {sendToChat(item)}
                </>
              )}
              token={token}
            />
          )
        }
        const { block } = item
        return block.kind === 'tool' ? (
          <div
            className="mt-2 rounded-lg bg-[var(--overlay-weak)] px-3 py-1.5 text-xs text-[color:var(--tx2)]"
            data-testid="thought-process-tool"
            key={item.key}
          >
            <div className="flex items-start gap-2">
              <span aria-hidden="true">⚙</span>
              <span className="min-w-0 break-words">{block.text}</span>
            </div>
            {block.attachments ? (
              // What the call returned, under the line that made it.
              <ToolScreenshots
                attachments={block.attachments}
                className="mb-1 mt-2 pl-5"
                onOpen={onOpenScreenshot}
                token={token}
              />
            ) : null}
          </div>
        ) : (
          <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-[color:var(--tx2)]" key={item.key}>
            {thinkingLineLabel(block, t)}
          </p>
        )
      })}
    </>
  )
}
