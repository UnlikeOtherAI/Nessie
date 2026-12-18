import { createHash } from 'node:crypto'

import type { LoopResumeState } from '../loop-resume.js'
import type { StoredConversationMessage } from './conversation-types.js'
import { closingConversationTurn } from './prompt.js'

/**
 * The words of the message a run was asked in, as the model holds them
 * (docs/plans/2026-12-17-agent-conversation-organisation.md → D2 "Answering").
 *
 * A person's steer into a ticket passes on the words the model judged, never
 * others: the message as it reads when the steer is written must be the one
 * the run's transcript holds (`ticket-steer-turn.ts`). Which words those are is
 * recorded as a digest of the trimmed content, the same text the steer
 * compares, never as a time, so neither a clock nor a takeover can misjudge it:
 *
 * - run setup takes it from the turn it read for the trigger, only when that
 *   turn is the request the prompt closes with (`triggerWordsDigestOf`,
 *   `RunContext.triggerContentDigest`): a request read before the claim that
 *   no longer reads as the turn (edited between the two reads) closes the
 *   prompt in its earlier words, which no turn holds, so the run holds none;
 * - every crash checkpoint seals it beside the transcript (`withTriggerWords`);
 * - a resumed run continues the checkpoint's transcript, so it holds the
 *   checkpoint's digest (`resumedTriggerWords`), not the words setup read now;
 *   a run recovered from its durable view holds an earlier execution's
 *   transcript, whose words were not recorded, so it holds none.
 *
 * No digest means the words the model holds cannot be told, and the steer refuses.
 */
export const wordsDigest = (content: string): string =>
  createHash('sha256').update(content.trim()).digest('hex')

/**
 * The digest of the trigger's words as the prompt for `prompt` closes with them,
 * by the prompt's own rule (`closingConversationTurn`): null when the prompt
 * closes with anything but the trigger's turn in setup's conversation window.
 */
export const triggerWordsDigestOf = (
  turns: readonly Pick<StoredConversationMessage, 'content' | 'id' | 'role'>[],
  prompt: string,
  triggerMessageId: string,
): string | null => {
  const turn = closingConversationTurn(turns, prompt)
  return turn?.id === triggerMessageId ? wordsDigest(turn.content) : null
}

/** A crash checkpoint's state, sealed with the trigger words the transcript holds. */
export const withTriggerWords = <State extends LoopResumeState>(
  state: State,
  context: { triggerContentDigest?: string | null },
): State => ({ ...state, triggerContentDigest: context.triggerContentDigest ?? null })

/** The trigger words a run resumed from `state` holds: what its checkpoint sealed, none from an older one. */
export const resumedTriggerWords = (state: Pick<LoopResumeState, 'triggerContentDigest'>): string | null =>
  state.triggerContentDigest ?? null
