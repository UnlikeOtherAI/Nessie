import type { ReactNode } from 'react'
import type { PendingStreamMessage } from '../../../facades/threads/thinking'

/**
 * How the thought-process dialog's composer tells the dialog about a thought
 * steer it is sending, so its row is drawn the moment Send is pressed and
 * outlives the composer when the run ends under it.
 */
export type ThoughtSteerHandlers = {
  /** Pressed Send: the waiting row, until the server's row replaces it. */
  sending: (steer: { content: string; id: string }) => void
  /** The send failed and the words are back in the composer. */
  failed: (id: string) => void
  /** The run stopped before the steer reached it: the words move to a row offering the chat. */
  refused: (steer: { content: string; id: string }) => void
}

/** What a feed hands the thought-process dialog it owns. */
export type ThoughtDialogSteering = {
  /** The composer at the dialog's foot, for a run that takes a steer from the viewer. */
  renderComposer?: (entry: PendingStreamMessage, agentName: string, steers: ThoughtSteerHandlers) => ReactNode
  /** Somebody besides the viewer can open this room, so its thought processes too. */
  sharedRoom: boolean
  /** Opens a chat message the run read, in this feed or its thread. */
  onJumpToMessage?: (messageId: string) => void
}

/**
 * The steering doorways a message surface carries (docs/standards/design-system.md
 * → "Steering a working run"): the dialog's, the bubble's reply control, and
 * the quiet line under the viewer's own newest message.
 */
export type FeedSteering = ThoughtDialogSteering & {
  /** The bubble's reply control; absent where this surface draws no composer. */
  onReply?: (entry: PendingStreamMessage) => void
  /** The line under the viewer's own newest message while a run of the agent is live. */
  subLine: { messageId: string; text: string } | null
}
