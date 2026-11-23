import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import type { PendingStreamMessage } from '../../../facades/threads/thinking'
import { lazyDoorway } from '../../../hooks/lazy-doorway'
import type { AgentIdentity } from '../../shared/agent-identity'
import type { ThoughtDialogSteering } from './feed-steering'
import type { PostedRun } from './posted-run'

// The record's code (the timeline, the run's timing, its screenshots) loads
// when a feed first has a way into it (docs/standards/admin/first-load.md).
const ThoughtProcessDialog = lazyDoorway(() =>
  import('./ThoughtProcessDialog').then((module) => module.ThoughtProcessDialog))

/** Starts loading the dialog, for a surface that is about to show one of its doorways. */
export const preloadThoughtProcessDialog = (): void => ThoughtProcessDialog.preload()

// What the feed resolved for a run's agent: its identity (which the agent
// identity directory answers for system-managed agents too) plus the label
// this surface should use.
type ResolvedAgentIdentity = {
  agent: AgentIdentity | null
  name: string
}

// What the reader asked to open: a live run from its bubble, or a run from a
// message it posted.
type Opened = { posted: PostedRun | null; runId: string }

/**
 * Owns the thought-process dialog for a feed. The dialog outlives the bubble on
 * purpose: `stream.done` removes the pending entry (and its bubble), but a
 * reader who opened the record keeps it until they close it, so the last known
 * entry is retained here rather than in the bubble.
 *
 * A run opened from a message it posted (`postedRunOf`) is the same dialog:
 * live, with its composer, while the run still streams here, and otherwise its
 * finished record, every row of it read from the full log through the thread
 * the message is in.
 */
export const useThoughtProcessDialog = (
  pendingMessages: PendingStreamMessage[],
  resolveAgentIdentity: (agentId: string) => ResolvedAgentIdentity,
  threadId: string | undefined,
  token: string | null,
  // The surface decides whether a run takes a thought steer and where a
  // message it read lives.
  steering?: ThoughtDialogSteering,
) => {
  const [opened, setOpened] = useState<Opened | null>(null)
  const [retained, setRetained] = useState<PendingStreamMessage | null>(null)
  const runId = opened?.runId ?? null
  const posted = opened?.posted ?? null
  const live = runId
    ? pendingMessages.find((message) => message.runId === runId) ?? null
    : null

  // A working run draws a bubble whose press opens the dialog, so the code
  // starts loading with the first one rather than with the press.
  const hasLiveRun = pendingMessages.length > 0
  useEffect(() => {
    if (hasLiveRun) ThoughtProcessDialog.preload()
  }, [hasLiveRun])

  useEffect(() => {
    if (!runId) {
      setRetained(null)
      return
    }
    if (live) {
      setRetained(live)
    }
  }, [live, runId])

  // Nothing of a run that ended before the dialog opened is held here: its
  // whole record comes from the full log.
  const ended = useMemo<PendingStreamMessage | null>(() => posted
    ? { agentId: posted.agentId, content: '', rootMessageId: null, runId: posted.runId, thinking: [] }
    : null, [posted])
  const entry = live ?? (retained && retained.runId === runId ? retained : null) ?? ended
  const identity = entry ? resolveAgentIdentity(entry.agentId) : null
  const openThoughtProcess = useCallback((nextRunId: string) => setOpened({ posted: null, runId: nextRunId }), [])
  const openPostedRun = useCallback((run: PostedRun) => setOpened({ posted: run, runId: run.runId }), [])

  return {
    openPostedRun,
    openThoughtProcess,
    thoughtProcessDialog:
      entry && identity ? (
        <Suspense fallback={null}>
          <ThoughtProcessDialog
            agent={identity.agent}
            agentName={identity.name}
            composer={steering?.renderComposer
              ? (steers) => steering.renderComposer?.(entry, identity.name, steers) : undefined}
            entry={entry}
            // One record per run: another run's log is never shown under this one.
            key={entry.runId}
            onJumpToMessage={steering?.onJumpToMessage}
            streaming={Boolean(live)}
            threadId={posted?.threadId ?? threadId}
            token={token}
            onClose={() => setOpened(null)}
          />
        </Suspense>
      ) : null,
  }
}
