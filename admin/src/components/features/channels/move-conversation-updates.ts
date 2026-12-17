/**
 * Moving what reports into the conversation you are reading to a new one
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → Doors).
 *
 * A schedule, a watch or a project's ticket updates may report into a chat
 * the person also uses for other things; this gives those updates a
 * conversation of their own and opens it. The doorway is the conversation
 * header's menu, beside Rename, because it acts on the conversation the title
 * names. The rule and the words for each refusal live here, as Rename's do
 * (`rename-conversation.ts`), so both can be pinned without a DOM.
 */

import { ApiClientError } from '@nessie/client-core'
import type { AgentConversationRecord } from '@nessie/schemas'

import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { PageHeaderAction } from '../../shared/page-header-action-types'

export const MOVE_CONVERSATION_UPDATES_ACTION_ID = 'move-conversation-updates'

/**
 * Below every room control and the search: a move is rare, so it waits in
 * More on every width rather than taking a place from a control used daily.
 */
export const MOVE_CONVERSATION_UPDATES_ACTION_PRIORITY = 20

/** What the header shows under the title about the move: nothing, the move under way, or its failure. */
export type ConversationMoveNotice =
  | { kind: 'pending' }
  /** A failure a second press might cure: the request id is kept for it. */
  | { kind: 'failed'; message: string }
  /** The server said no for a reason that a retry will not change. */
  | { kind: 'refused'; message: string }

export type ConversationMoveDoorway = {
  notice: ConversationMoveNotice | null
  onDismiss: () => void
  onMove: () => void
  onRetry: () => void
}

/**
 * Who is offered the move: the person of a one-person agent DM, in one of
 * its conversations that something reports into. A room's General thread
 * keeps its sources (the server refuses moves to and from it), and a
 * conversation with another agent than the DM's is not this DM's to sort.
 * The server repeats every rule; this only keeps the menu from offering a
 * refusal.
 */
export const mayMoveConversationUpdates = (input: {
  channel: { isGroupDm?: boolean | null; type: string } | null
  conversation: Pick<AgentConversationRecord, 'agentId' | 'isGeneral' | 'source'> | null
  conversationAgentId: string | null
}): boolean => {
  const { channel, conversation, conversationAgentId } = input
  if (!channel || channel.type !== 'dm' || channel.isGroupDm) return false
  if (!conversation || conversation.isGeneral || conversation.source === null) return false
  return conversationAgentId !== null && conversation.agentId === conversationAgentId
}

/** The move as conversation-header data: one action, or none, in the header's own list. */
export const moveConversationUpdatesHeaderActions = (
  doorway: ConversationMoveDoorway | null,
  t: (key: string) => string,
): PageHeaderAction[] =>
  doorway === null ? [] : [{
    compact: true,
    disabled: doorway.notice?.kind === 'pending',
    icon: 'arrowUpRight',
    id: MOVE_CONVERSATION_UPDATES_ACTION_ID,
    label: t('child.move.headerAction'),
    onSelect: doorway.onMove,
    priority: MOVE_CONVERSATION_UPDATES_ACTION_PRIORITY,
    title: t('child.move.headerTitle'),
  }]

/** Refusals a second press cannot change, by the server's code. */
const REFUSAL_KEYS: Record<string, string> = {
  NOTHING_TO_MOVE: 'child.move.nothingToMove',
  SKIP_WHEN_EMPTY: 'child.move.skipWhenEmpty',
  THREAD_NOT_FOUND: 'child.move.notFound',
}

/**
 * What the header says when the move did not happen. A known refusal is
 * worded here; anything else is the server's own message where it sent one,
 * else a plain failure, and those keep the request id for Try again.
 */
export const conversationMoveNotice = (
  error: unknown,
  t: (key: string) => string,
): Exclude<ConversationMoveNotice, { kind: 'pending' }> => {
  const key = error instanceof ApiClientError && error.code ? REFUSAL_KEYS[error.code] : undefined
  if (key) return { kind: 'refused', message: t(key) }
  // A 4xx other than those (a destination the server will not take, a reused
  // request id with another body) is a refusal too: the same request again
  // would get the same answer.
  if (error instanceof ApiClientError && error.status >= 400 && error.status < 500) {
    return { kind: 'refused', message: formErrorMessage(error, t('child.move.failed')) }
  }
  return { kind: 'failed', message: formErrorMessage(error, t('child.move.failed')) }
}
