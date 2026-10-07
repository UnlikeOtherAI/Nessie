import type { ModelTierEstimate } from '../../../facades/inference-models/model-tiers'
import type { Translate } from './tier-copy'

/**
 * How an estimate reads: "1,000 credits ≈ 240 replies or 10 longer tasks".
 * One wording for the level cards and the setup page that previews them. The
 * `agentSetup` catalogue has a sentence per shape and counts its own nouns,
 * so each language orders and pluralises it itself.
 */

/** Which sentence an estimate is: both figures, one, or none worth a line. */
export type EstimateShape = 'both' | 'replies' | 'tasks'

export const estimateShape = (estimate: ModelTierEstimate | null): EstimateShape | null => {
  if (!estimate) return null
  if (estimate.replies !== null && estimate.tasks !== null) return 'both'
  if (estimate.replies !== null) return 'replies'
  return estimate.tasks !== null ? 'tasks' : null
}

/** The line, or null when there is nothing to say. `t` is the `agentSetup` namespace's. */
export const estimateLine = (
  estimate: ModelTierEstimate | null,
  referenceCredits: number | null,
  t: Translate,
  language: string,
): string | null => {
  const shape = estimateShape(estimate)
  if (!shape || !estimate || referenceCredits === null) return null
  const number = new Intl.NumberFormat(language)
  const { replies, tasks } = estimate
  return t(`capability.estimate.${shape}`, {
    credits: number.format(referenceCredits),
    replies: replies === null
      ? ''
      : t('capability.estimate.replyCount', { count: replies, formatted: number.format(replies) }),
    tasks: tasks === null
      ? ''
      : t('capability.estimate.taskCount', { count: tasks, formatted: number.format(tasks) }),
  })
}
