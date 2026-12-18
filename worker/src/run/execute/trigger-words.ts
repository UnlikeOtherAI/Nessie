import { createHash } from 'node:crypto'

import type { LoopResumeState } from '../loop-resume.js'
import type { StoredConversationMessage } from './conversation-types.js'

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
 * - run setup takes it from the turn it read for the trigger
 *   (`triggerWordsDigestOf`, `RunContext.triggerContentDigest`);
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

/** The digest of the trigger as setup's conversation window gives it to the model, or null when it is not there. */
export const triggerWordsDigestOf = (
  turns: readonly Pick<StoredConversationMessage, 'content' | 'id'>[],
  triggerMessageId: string,
): string | null => {
  const turn = turns.find((candidate) => candidate.id === triggerMessageId)
  return turn ? wordsDigest(turn.content) : null
}

/** A crash checkpoint's state, sealed with the trigger words the transcript holds. */
export const withTriggerWords = <State extends LoopResumeState>(
  state: State,
  context: { triggerContentDigest?: string | null },
): State => ({ ...state, triggerContentDigest: context.triggerContentDigest ?? null })

/** The trigger words a run resumed from `state` holds: what its checkpoint sealed, none from an older one. */
export const resumedTriggerWords = (state: Pick<LoopResumeState, 'triggerContentDigest'>): string | null =>
  state.triggerContentDigest ?? null
