import { useTranslation } from 'react-i18next'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type { AgentIdentity } from '../../shared/agent-identity'
import { useRunThinkingLog } from '../../../facades/threads/hooks'
import {
  countSettledToolLines,
  mergeThinkingEntries,
  toThinkingBlocks,
  toThinkingEntries,
  type PendingStreamMessage,
} from '../../../facades/threads/thinking'
import { useOptionalAuthSession } from '../../../providers/AuthSessionProvider'
import { OverlayPortal } from '../../overlays/OverlayPortal'
import { useOverlay } from '../../overlays/useOverlay'
import { AgentAvatar } from '../../shared/AgentAvatar'
import { useAttachmentViewer } from '../../shared/AttachmentViewer'
import { RunTimingSection } from '../usage/RunTimingSection'
import type { ThoughtDialogSteering, ThoughtSteerHandlers } from './feed-steering'
import { toThoughtTimeline } from './thought-timeline'
import { ThoughtProcessTimeline } from './ThoughtProcessTimeline'
import { useThoughtLogRefresh } from './useThoughtLogRefresh'
import { useThoughtSteers } from './useThoughtSteers'

type ThoughtProcessDialogProps = {
  agent: AgentIdentity | null
  agentName: string
  /** Shown while the run works, when it takes a thought steer from the viewer (`ThoughtProcessComposer`). */
  composer?: (steers: ThoughtSteerHandlers) => ReactNode
  entry: PendingStreamMessage
  onClose: () => void
  /** Opens a chat message the run read; the dialog closes first. */
  onJumpToMessage?: (messageId: string) => void
  /** Somebody besides the viewer can open this room, and so this record. */
  sharedRoom?: boolean
  // The run is still publishing; false once `stream.done` removed it and the
  // reply landed in the feed.
  streaming: boolean
  threadId?: string
  token: string | null
}

// Below this distance from the bottom the reader is treated as following the
// stream, and new thought is scrolled into view.
const PIN_THRESHOLD_PX = 24

export const ThoughtProcessDialog = ({
  agent,
  agentName,
  composer,
  entry,
  onClose,
  onJumpToMessage,
  sharedRoom = false,
  streaming,
  threadId,
  token,
}: ThoughtProcessDialogProps) => {
  const { t } = useTranslation('channels')
  const me = useOptionalAuthSession()?.me ?? null
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [pinned, setPinned] = useState(true)
  const close = useCallback(() => onClose(), [onClose])
  const overlay = useOverlay({
    id: `thought-process-${entry.runId}`,
    kind: 'modal',
    label: `${t('child.thoughtProcess.closeThought')}: ${agentName}`,
    onClose: close,
    open: true,
  })

  // The full record is read from the API and merged under the live chunks:
  // a bubble seeded from the bootstrap only holds a tail of the log, only the
  // full log carries a tool line's screenshots — a live line is published
  // before its call has returned anything — and only it carries the words of a
  // message the run read and the viewer's thought steers with their outcome.
  const logQuery = useRunThinkingLog(threadId, entry.runId)
  const liveBlocks = toThinkingBlocks(entry.thinking)
  const inputs = logQuery.data?.steeringInputs
  useThoughtLogRefresh(logQuery.refetch, logQuery.dataUpdatedAt, {
    readMessages: liveBlocks.filter((block) => block.kind === 'message').length,
    settledToolLines: countSettledToolLines(liveBlocks, streaming),
    streaming,
    waitingAfterEnd: !streaming && (inputs ?? []).some((input) => input.state === 'waiting'),
  })
  // Opened from inside this modal, so the viewer takes the blocking layer.
  const { attachmentViewer, openAttachment } = useAttachmentViewer(token, { blocking: true })
  const { chat, local, sendToChat, steers } = useThoughtSteers(threadId, entry.rootMessageId)
  const items = useMemo(() => toThoughtTimeline({
    blocks: toThinkingBlocks(mergeThinkingEntries(entry.thinking, toThinkingEntries(logQuery.data?.entries))),
    inputs: inputs ?? [],
    local,
    logEntries: logQuery.data?.entries ?? [],
  }), [entry.thinking, inputs, local, logQuery.data?.entries])
  const tail = items[items.length - 1]
  const tailLength = !tail ? 0 : tail.kind === 'thought' ? tail.block.text.length : tail.content?.length ?? 0
  const steerComposer = streaming ? composer?.(steers) ?? null : null

  useLayoutEffect(() => {
    const container = scrollRef.current
    if (!pinned || !container) {
      return
    }
    container.scrollTop = container.scrollHeight
  }, [items.length, pinned, tailLength])

  return (
    <>
      <OverlayPortal>
        {/* Not the shared `Dialog`: a fixed-header + independently-scrolling log +
           fixed-footer flex column at `max-w-3xl` with a `text-base` heading —
           none of the shell's four panel geometries express that split, and a
           scrim that stops Escape from also closing the reply panel underneath.
           `useOverlay` still gives it the Back registration, focus trap,
           drag-safe scrim and layer every other overlay gets
           (docs/navigation/overview.md §7). */}
        <div
          {...overlay.scrimProps}
          className="fixed inset-0 flex items-center justify-center bg-[var(--scrim-strong)] p-4 backdrop-blur-sm"
          onKeyDown={(event) => {
            // The dialog can be opened from inside the reply panel, which closes
            // itself on a window-level Escape. Its own Escape must not close both.
            if (event.key === 'Escape') {
              event.stopPropagation()
            }
          }}
          style={overlay.layerStyle}
        >
          <div
            aria-labelledby="thought-process-title"
            aria-modal="true"
            className={[
              'flex max-h-[calc(100dvh-2rem)] w-full max-w-3xl flex-col overflow-hidden',
              'admin-dialog-panel',
            ].join(' ')}
            data-testid="thought-process-dialog"
            ref={overlay.panelRef}
            role="dialog"
            tabIndex={-1}
          >
            <header className="flex flex-shrink-0 items-center justify-between gap-4 border-b border-[var(--sep)] px-5 py-4">
              <div className="flex min-w-0 items-center gap-3">
                <AgentAvatar agent={agent} size="sm" token={token} />
                <div className="min-w-0">
                  <h2 className="truncate text-base font-semibold text-[var(--tx)]" id="thought-process-title">
                    {agentName}
                  </h2>
                  <p className="text-xs text-[color:var(--tx3)]">{t('child.thoughtProcess.thoughtTitle')}</p>
                </div>
              </div>
              <button
                aria-label={t('child.thoughtProcess.closeThought')}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded text-[var(--tx3)] hover:bg-[var(--overlay)] hover:text-[var(--tx)]"
                onClick={close}
                type="button"
              >
                ×
              </button>
            </header>

            <div
              className="min-h-0 flex-1 overflow-y-auto px-5 py-4"
              data-testid="thought-process-log"
              onScroll={() => {
                const container = scrollRef.current
                if (!container) {
                  return
                }
                const distance =
                  container.scrollHeight - container.scrollTop - container.clientHeight
                setPinned(distance <= PIN_THRESHOLD_PX)
              }}
              ref={scrollRef}
            >
              {logQuery.data?.truncated ? (
                <p className="mb-3 rounded-lg border border-dashed border-[color:var(--sep)] px-3 py-2 text-xs text-[color:var(--tx3)]">
                  {t('child.thoughtProcess.truncated')}
                </p>
              ) : null}
              <ThoughtProcessTimeline
                agentName={agentName}
                chat={chat}
                emptyLabel={t('child.thoughtProcess.noThought')}
                items={items}
                onJumpToMessage={onJumpToMessage ? (messageId) => {
                  close()
                  onJumpToMessage(messageId)
                } : undefined}
                onOpenScreenshot={openAttachment}
                onSendToChat={sendToChat}
                token={token}
                viewerUserId={me?.user.id ?? null}
              />
              {/* Recorded when the run ends, so it joins the finished record only. */}
              {streaming ? null : (
                <RunTimingSection className="mt-5 border-t border-[var(--sep)] pt-4" runId={entry.runId} />
              )}
            </div>

            <footer className="flex-shrink-0 border-t border-[var(--sep)] px-5 py-3">
              <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-xs text-[color:var(--tx3)]">
                <span className="flex items-center gap-2">
                  {streaming ? (
                    <>
                      <span className="thinking-dots" aria-hidden="true">
                        <span />
                        <span />
                        <span />
                      </span>
                      {t('child.thoughtProcess.stillThinking')}
                    </>
                  ) : (
                    <>{t('child.thoughtProcess.replyPosted')}</>
                  )}
                </span>
                {/* Beside the composer for as long as it is there, never in a
                    placeholder the first keystroke would take away. */}
                {steerComposer && sharedRoom ? (
                  <span className="text-balance" data-testid="thought-process-audience">{t('steering.thought.audience', { agent: agentName })}</span>
                ) : null}
              </div>
              {steerComposer ? <div className="mt-3">{steerComposer}</div> : null}
            </footer>
          </div>
        </div>
      </OverlayPortal>
      {attachmentViewer}
    </>
  )
}

// What the feed resolved for a run's agent: its identity (which the agent
// identity directory answers for system-managed agents too) plus the label
// this surface should use.
type ResolvedAgentIdentity = {
  agent: AgentIdentity | null
  name: string
}

/**
 * Owns the thought-process dialog for a feed. The dialog outlives the bubble on
 * purpose: `stream.done` removes the pending entry (and its bubble), but a
 * reader who opened the record keeps it until they close it, so the last known
 * entry is retained here rather than in the bubble.
 */
export const useThoughtProcessDialog = (
  pendingMessages: PendingStreamMessage[],
  resolveAgentIdentity: (agentId: string) => ResolvedAgentIdentity,
  threadId: string | undefined,
  token: string | null,
  // The surface decides whether a run takes a thought steer, who else can read
  // its record, and where a message it read lives.
  steering?: ThoughtDialogSteering,
) => {
  const [runId, setRunId] = useState<string | null>(null)
  const [retained, setRetained] = useState<PendingStreamMessage | null>(null)
  const live = runId
    ? pendingMessages.find((message) => message.runId === runId) ?? null
    : null

  useEffect(() => {
    if (!runId) {
      setRetained(null)
      return
    }
    if (live) {
      setRetained(live)
    }
  }, [live, runId])

  const entry = live ?? (retained && retained.runId === runId ? retained : null)
  const identity = entry ? resolveAgentIdentity(entry.agentId) : null
  const openThoughtProcess = useCallback((nextRunId: string) => setRunId(nextRunId), [])

  return {
    openThoughtProcess,
    thoughtProcessDialog:
      entry && identity ? (
        <ThoughtProcessDialog
          agent={identity.agent}
          agentName={identity.name}
          composer={steering?.renderComposer
            ? (steers) => steering.renderComposer?.(entry, identity.name, steers) : undefined}
          entry={entry}
          onJumpToMessage={steering?.onJumpToMessage}
          sharedRoom={steering?.sharedRoom}
          streaming={Boolean(live)}
          threadId={threadId}
          token={token}
          onClose={() => setRunId(null)}
        />
      ) : null,
  }
}
