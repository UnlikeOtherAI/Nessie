import type { KeyboardEvent, MouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { AgentIdentity } from '../../../lib/agent-identity'
import {
  toThinkingLines,
  type PendingStreamMessage,
} from '../../../facades/threads/thinking'
import { AgentAvatar } from '../../shared/AgentAvatar'
import { RunPauseButton, RunStopButton } from '../../shared/RunStopButton'
import { useNavigationLayout } from '../../../navigation/mobile-shell'
import { InFlightCard } from './InFlightCard'
import { useRunProgress } from './run-progress'
import { thinkingLineLabel } from './thinking-line-label'

// The ticker is lossy: only this many trailing lines stay in the DOM, and the
// viewport clips whatever no longer fits. The full record lives in the dialog.
const TICKER_MAX_LINES = 6

type ThinkingBubbleProps = {
  agent: AgentIdentity | null
  agentName: string
  entry: PendingStreamMessage
  onOpen: (runId: string) => void
  token: string | null
  // `full` sits where the reply will land (bottom of the channel or of the
  // reply list); `compact` is the marker under a thread's root row.
  variant: 'compact' | 'full'
}

const containerClass = (variant: ThinkingBubbleProps['variant'], oneLine: boolean): string =>
  [
    'my-1 flex rounded-xl border border-dashed border-[color:var(--sep)]',
    'bg-[var(--overlay-weak)] transition-colors hover:bg-[color:var(--main-hover)]',
    // Compact sits under a root row, indented to the message text; full spans
    // the feed like a message row does.
    variant === 'compact' ? 'ml-16 mr-5' : 'mx-5',
    oneLine ? 'items-center' : 'items-start',
  ].join(' ')

// The open affordance fills the bubble, so the padding is its own and a click
// anywhere but Stop still opens the thought process.
const openClass = (variant: ThinkingBubbleProps['variant'], oneLine: boolean): string =>
  [
    'min-w-0 flex-1 cursor-pointer rounded-xl',
    'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]',
    oneLine ? 'flex items-center gap-2' : '',
    variant === 'compact' ? 'px-2.5 py-1' : oneLine ? 'px-3 py-1.5' : 'px-3 py-2',
  ].join(' ')

// "A reply is coming": a dashed, full-width bubble — never a message row — that
// shows the tail of an agent's live thought process while its run is in flight.
//
// It is one line — name, dots, the latest thought, its controls — wherever
// there is room: on `split`, and always for the compact marker. On a phone
// (`single`) the full bubble takes a second row, two lines of the ticker under
// the name.
//
// It carries the run's Pause and Stop and nothing else: the composer already
// on screen writes to the run, and a compact marker's thread opens from the
// root row it hangs under. The bubble itself opens the thought process, where
// a thought steer is written.
//
// The bubble exists exactly while the run streams
// (`stream.start` to `stream.done`, which a suspension and a cancel both
// publish), so its presence is the live state Stop needs and its removal is
// what ends "Stopping…". Stop is a sibling of the open affordance rather than
// inside it: a button nested in a `role="button"` is two controls in one.
export const ThinkingBubble = ({
  agent,
  agentName,
  entry,
  onOpen,
  token,
  variant,
}: ThinkingBubbleProps) => {
  const { t } = useTranslation('channels')
  const layout = useNavigationLayout()
  const compact = variant === 'compact'
  const oneLine = layout === 'split' || compact
  const progress = useRunProgress()
  const lines = progress ? [] : toThinkingLines(entry.thinking, TICKER_MAX_LINES)
  const open = (event: KeyboardEvent<HTMLDivElement> | MouseEvent<HTMLDivElement>) => {
    // The feed's rows toggle their hover actions on click; the bubble is its
    // own affordance and must not trigger them.
    event.stopPropagation()
    onOpen(entry.runId)
  }

  const ticker = (
    <div
      className={[
        'thinking-ticker min-w-0 text-xs leading-4 text-[color:var(--tx3)]',
        oneLine ? 'thinking-ticker-line h-4 flex-1' : 'mt-1 h-8',
      ].join(' ')}
    >
      {lines.length === 0 ? (
        <div className={progress ? 'truncate' : 'italic opacity-80'}>{progress ?? t('thinking.loading')}</div>
      ) : (
        lines.map((line) => (
          <div className={oneLine ? 'truncate' : 'whitespace-pre-wrap break-words'} key={line.key}>
            {line.kind === 'tool' ? (
              <span aria-hidden="true" className="mr-1 opacity-70">
                ⚙
              </span>
            ) : null}
            {thinkingLineLabel(line, t)}
          </div>
        ))
      )}
    </div>
  )

  const bubble = (
    <div
      className={containerClass(variant, oneLine)}
      data-one-line={oneLine ? 'true' : undefined}
      data-testid="thinking-bubble"
      data-variant={variant}
    >
      <div
        aria-label={t('thinking.viewProcess', { name: agentName })}
        className={openClass(variant, oneLine)}
        onClick={open}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault()
            open(event)
          }
        }}
        role="button"
        tabIndex={0}
      >
        <div className={oneLine ? 'flex flex-shrink-0 items-center gap-2' : 'flex items-center gap-2'}>
          <AgentAvatar agent={agent} size="xs" token={token} />
          {progress ? null : <span className="text-xs font-semibold text-[var(--tx2)]">{agentName}</span>}
          <span className="thinking-dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
        </div>
        {ticker}
      </div>
      <div className={`flex items-center ${oneLine ? (compact ? 'pr-1' : 'pr-1.5') : 'pr-1.5 pt-1.5'}`}>
        <RunPauseButton agentName={agentName} runId={entry.runId} />
        <RunStopButton agentName={agentName} runId={entry.runId} />
      </div>
    </div>
  )
  return (
    <>
      {entry.cardPreviews?.map((event) => <InFlightCard key={event.cardId} event={event} compact={compact} />)}
      {bubble}
    </>
  )
}
