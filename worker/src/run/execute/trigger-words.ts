import { createHash } from 'node:crypto'

import type { LoopResumeState } from '../loop-resume.js'
import type { StoredConversationMessage } from './conversation-types.js'

/**
 * The words of the message a run was asked in, as the model was given them as
 * its request (docs/plans/2026-12-17-agent-conversation-organisation.md → D2
 * "Answering").
 *
 * A person's steer into a ticket passes on the words the model judged, never
 * others: the message as it reads when the steer is written must be the one
 * the run was asked (`ticket-steer-turn.ts`). Which words those are is
 * recorded as a digest of the trimmed content, the same text the steer
 * compares, never as a time, so neither a clock nor a takeover can misjudge it:
 *
 * - a run asked in the message's own words (`RunRequest.messageWords`: no
 *   `promptOverride`, and no kickoff the platform rewrote) always carries those
 *   words as its request, as the window's closing turn or appended after the
 *   conversation, so the digest is of those admitted words — wherever the
 *   trigger sits in the window, whatever follows it (ticket news, an earlier
 *   run's reply), and whether the window holds it at all. A message edited
 *   between the job's read and setup's leaves the model the earlier words as
 *   its request, so the steer finds a real difference, and an edit back to
 *   them passes exactly the words the model was asked;
 * - a run asked in other words holds the message only as the window's turn
 *   with its id: the digest is of that turn, and none when the window lacks it;
 * - suffixes setup adds to the request (an email reply's confinement, Sentry
 *   triage) are never part of it;
 * - every crash checkpoint seals the digest beside the transcript
 *   (`withTriggerWords`); a resumed run continues the checkpoint's transcript,
 *   so it holds the checkpoint's digest (`resumedTriggerWords`); a run
 *   recovered from its durable view holds an earlier execution's transcript,
 *   whose words were not recorded, so it holds none.
 *
 * No digest means the words the model holds cannot be told, and the steer refuses.
 */
export const wordsDigest = (content: string): string =>
  createHash('sha256').update(content.trim()).digest('hex')

/**
 * What a run is asked, from the one place the request is resolved
 * (`run-job.ts`, `resolveRunKickoffPrompt`) to where its digest is set.
 */
export type RunRequest = {
  /** The request the prompt carries, before any suffix setup adds. */
  prompt: string
  /** The trigger message's own words as the job read them, when the run is asked in them; else null. */
  messageWords: string | null
}

/** A run asked in the trigger message's own words, as the job read them. */
export const messageRequest = (words: string): RunRequest => ({ prompt: words, messageWords: words })

/** A run asked in other words: a `promptOverride`, or a kickoff the platform rewrote. */
export const otherRequest = (prompt: string): RunRequest => ({ prompt, messageWords: null })

/**
 * The digest of the trigger's words as the model was given them as its
 * request: the admitted words when the run was asked in them, else the
 * window's turn with the trigger's id, else null.
 */
export const triggerWordsDigestOf = (
  request: Pick<RunRequest, 'messageWords'>,
  turns: readonly Pick<StoredConversationMessage, 'content' | 'id'>[],
  triggerMessageId: string,
): string | null => {
  if (request.messageWords !== null) return wordsDigest(request.messageWords)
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
