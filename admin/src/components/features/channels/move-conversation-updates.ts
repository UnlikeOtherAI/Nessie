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
import { MoveConversationUpdatesResultSchema, type MoveConversationUpdatesResult } from '@nessie/schemas'
import { z } from 'zod'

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
  /**
   * Whether the menu offers a fresh move: something reports into the
   * conversation on screen. A notice outlives it, since the server announces a
   * move before it answers and a lost answer must keep its Try again.
   */
  offered: boolean
  notice: ConversationMoveNotice | null
  /** What stayed behind, said once in the conversation a move just opened. */
  kept: ConversationMoveKept | null
  onDismiss: () => void
  onDismissKept: () => void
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
  conversation: { agentId: string; isGeneral: boolean; source: { kind: string } | null } | null
  conversationAgentId: string | null
}): boolean => {
  const { channel, conversation, conversationAgentId } = input
  if (!channel || channel.type !== 'dm' || channel.isGroupDm) return false
  if (!conversation || conversation.isGeneral || conversation.source === null) return false
  return conversationAgentId !== null && conversation.agentId === conversationAgentId
}

/** The move as conversation-header data: one action while a fresh move is offered, else none. */
export const moveConversationUpdatesHeaderActions = (
  doorway: ConversationMoveDoorway | null,
  t: (key: string) => string,
): PageHeaderAction[] =>
  !doorway?.offered ? [] : [{
    compact: true,
    disabled: doorway.notice?.kind === 'pending',
    icon: 'arrowUpRight',
    id: MOVE_CONVERSATION_UPDATES_ACTION_ID,
    label: t('child.move.headerAction'),
    onSelect: doorway.onMove,
    priority: MOVE_CONVERSATION_UPDATES_ACTION_PRIORITY,
    title: t('child.move.headerTitle'),
  }]

/** Every refusal the route answers, by its code, as a sentence that says what happened and what to do. */
const REFUSAL_KEYS: Record<string, string> = {
  CLIENT_REQUEST_ID_REUSED: 'child.move.requestReused',
  DESTINATION_NOT_FOUND: 'child.move.destinationGone',
  DESTINATION_REFUSED: 'child.move.destinationRefused',
  NOTHING_TO_MOVE: 'child.move.nothingToMove',
  SAME_CONVERSATION: 'child.move.sameConversation',
  SKIP_WHEN_EMPTY: 'child.move.skipWhenEmpty',
  THREAD_NOT_FOUND: 'child.move.notFound',
}

/** A 4xx the same request may yet get past: the server was busy, or the request timed out. */
const RETRYABLE_STATUSES = new Set([408, 429])

/**
 * What the header says when the move did not happen. A 4xx is a refusal the
 * same request would meet again, so it ends the press; a 429, a 5xx and a
 * lost connection are failures, and keep the press's request id for Try again.
 */
export const conversationMoveNotice = (
  error: unknown,
  t: (key: string) => string,
): Exclude<ConversationMoveNotice, { kind: 'pending' }> => {
  if (error instanceof ApiClientError && error.status >= 400 && error.status < 500
    && !RETRYABLE_STATUSES.has(error.status)) {
    const key = error.code ? REFUSAL_KEYS[error.code] : undefined
    return { kind: 'refused', message: key ? t(key) : formErrorMessage(error, t('child.move.failed')) }
  }
  // The server may have committed the move before the response was lost.
  return { kind: 'failed', message: t('child.move.unconfirmed') }
}

/**
 * What stayed where it was after a move, carried to the conversation the move
 * opened in that navigation's `state` (one arrival's fact, not an address
 * anybody could link someone into), with the conversation it stayed in.
 */
export type ConversationMoveKept = {
  /** The DM's channel, which the old conversation shares with the new one. */
  channelId: string
  /** The conversation the updates left. */
  fromThreadId: string
  items: MoveConversationUpdatesResult['keptBehind']
  /** The conversation the move opened; the notice is said there only. */
  toThreadId: string
}

const KEPT_KEY = 'conversationMoveKept'

const ConversationMoveKeptSchema = z.object({
  channelId: z.string(),
  fromThreadId: z.string(),
  items: MoveConversationUpdatesResultSchema.shape.keptBehind.min(1),
  toThreadId: z.string(),
})

/**
 * The navigation state a finished move opens its conversation with: what
 * stayed, when anything did. A repeat that finds the move already made says
 * nothing; it just opens the conversation.
 */
export const conversationMoveKeptState = (
  result: Pick<MoveConversationUpdatesResult, 'keptBehind' | 'repeated' | 'threadId'>,
  from: { channelId: string; threadId: string },
): { [KEPT_KEY]: ConversationMoveKept } | undefined =>
  result.repeated || result.keptBehind.length === 0 ? undefined : { [KEPT_KEY]: {
    channelId: from.channelId, fromThreadId: from.threadId, items: result.keptBehind, toThreadId: result.threadId,
  } }

/** The "what stayed" notice a navigation carries for the conversation on screen, or null. */
export const readConversationMoveKept = (state: unknown, threadId: string | null): ConversationMoveKept | null => {
  if (typeof state !== 'object' || state === null || Array.isArray(state)) return null
  const parsed = ConversationMoveKeptSchema.safeParse((state as Record<string, unknown>)[KEPT_KEY])
  return parsed.success && parsed.data.toThreadId === threadId ? parsed.data : null
}

/**
 * The navigation state once its "what stayed" notice is dismissed: the same
 * state without it, every other key kept, so the entry no longer carries it
 * back on a reload or a Back.
 */
export const withoutConversationMoveKept = (state: unknown): unknown => {
  if (typeof state !== 'object' || state === null || Array.isArray(state) || !(KEPT_KEY in state)) return state
  const rest: Record<string, unknown> = { ...(state as Record<string, unknown>) }
  delete rest[KEPT_KEY]
  return rest
}

/** One press of the move: the request id a retry repeats, and the conversation it was made in. */
export type ConversationMovePress = { clientRequestId: string; threadId: string }

export type ConversationMovePresses = {
  /** A press in this conversation: its outstanding one again (its retry), else a new one. */
  press: (threadId: string) => ConversationMovePress
  /** The press Try again repeats in this conversation, while it has not succeeded or been refused. */
  outstanding: (threadId: string) => ConversationMovePress | null
  /** Whether this press is still the one outstanding in its conversation: not ended, dismissed or replaced. */
  isOutstanding: (press: ConversationMovePress) => boolean
  /** A success or a refusal ends that press; the next press in its conversation is new. */
  end: (press: ConversationMovePress) => void
  /** Dismissed: nothing is outstanding in this conversation any more. */
  drop: (threadId: string) => void
}

/**
 * The presses outstanding, one per conversation: a press made in one
 * conversation, and its answer, never touch another's, so a failure in one
 * keeps its request id for Try again there while the person moves another.
 */
export const createConversationMovePresses = (
  newRequestId: () => string = () => crypto.randomUUID(),
): ConversationMovePresses => {
  const presses = new Map<string, ConversationMovePress>()
  return {
    press: (threadId) => {
      const outstanding = presses.get(threadId)
      if (outstanding) return outstanding
      const next = { clientRequestId: newRequestId(), threadId }
      presses.set(threadId, next)
      return next
    },
    outstanding: (threadId) => presses.get(threadId) ?? null,
    isOutstanding: (press) => presses.get(press.threadId)?.clientRequestId === press.clientRequestId,
    end: (press) => {
      if (presses.get(press.threadId)?.clientRequestId === press.clientRequestId) presses.delete(press.threadId)
    },
    drop: (threadId) => { presses.delete(threadId) },
  }
}

/**
 * What the doorway does with one press's answer: the notice its conversation
 * shows, whether to open the new conversation now, and whether to keep the
 * success until its conversation is on screen again. Only the press still
 * outstanding in its conversation speaks; after Dismiss, or a newer press
 * there, its answer writes no notice, opens nothing and keeps nothing (null).
 * A success has moved the updates all the same, and the move's mutation
 * refreshes what the screen reads (the conversation's record and sources)
 * whatever this says. A success opens the new conversation while its
 * conversation is the one on screen (`onScreen`: null once a page was pushed
 * over it, another id once the reader went to another conversation); else it
 * is kept (`createConversationMoveArrivals`), so coming back opens it then.
 */
export const conversationMoveAnswer = (
  presses: ConversationMovePresses,
  press: ConversationMovePress,
  answer: { kind: 'moved' } | { kind: 'failed'; notice: ConversationMoveNotice },
  onScreen: string | null,
): { notice: ConversationMoveNotice | null; open: boolean; keep: boolean } | null => {
  if (!presses.isOutstanding(press)) return null
  if (answer.kind === 'moved') {
    presses.end(press)
    const open = onScreen === press.threadId
    return { notice: null, open, keep: !open }
  }
  // Only a failure a retry may cure keeps the press; a refusal ends it.
  if (answer.notice.kind === 'refused') presses.end(press)
  return { notice: answer.notice, open: false, keep: false }
}

/** A finished move as the doorway opens it: the DM, the conversation it was pressed in, and the server's answer. */
export type ConversationMoved = {
  channelId: string
  threadId: string
  result: Pick<MoveConversationUpdatesResult, 'channelId' | 'keptBehind' | 'repeated' | 'threadId'>
}

/** Only the hosted presenter can read the notice in this history entry. A
 * complete or repeated move can use the native transcript immediately. */
export const conversationMoveRouteState = (moved: ConversationMoved, originKey?: string) => {
  const kept = conversationMoveKeptState(moved.result, moved)
  if (!originKey) return kept
  return {
    interfaceChatOriginKey: originKey,
    ...(kept ? { ...kept, interfaceChatPresenter: 'web' } : {}),
  }
}

export type ConversationMoveArrivals = {
  /** Keep a success that arrived while its conversation was not on screen. */
  hold: (moved: ConversationMoved) => void
  /** The success kept for the conversation now on screen, handed over once; null when none, or nothing is on screen. */
  take: (onScreen: string | null) => ConversationMoved | null
}

/**
 * Successes of outstanding presses that arrived while their conversation was
 * not on screen, one per conversation. When the surface shows that
 * conversation again, uncovered, it takes the success and does what an
 * on-screen success does: opens the new conversation with what stayed. Held by
 * the surface that pressed, so an unmounted surface keeps nothing.
 */
export const createConversationMoveArrivals = (): ConversationMoveArrivals => {
  const held = new Map<string, ConversationMoved>()
  return {
    hold: (moved) => { held.set(moved.threadId, moved) },
    take: (onScreen) => {
      const moved = onScreen === null ? null : held.get(onScreen) ?? null
      if (moved) held.delete(moved.threadId)
      return moved
    },
  }
}
