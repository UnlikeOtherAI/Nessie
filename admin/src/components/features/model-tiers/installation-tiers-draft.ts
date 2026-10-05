import {
  MODEL_TIER_LEVELS,
  MODEL_TIER_REFERENCE_CREDITS_DEFAULT,
  MODEL_TIER_REFERENCE_CREDITS_MAX,
  MODEL_TIER_REFERENCE_CREDITS_MIN,
  type InstallationModelTiersSettings,
  type InstallationModelTiersValue,
  type WriteInstallationModelTiersBody,
} from '../../../facades/inference-models/model-tiers'
import type { LevelDraft } from './model-tiers-draft'

/**
 * The installation's default levels as they are being edited
 * (docs/plans/2026-10-05-agent-setup-modes.md → "Advanced › Default model
 * levels"). The numbers are kept as typed until Save, so a half-typed figure
 * is a field to finish rather than a value that jumps.
 */

/** A level with what the operator says the reference amount of credits buys on it. */
export type InstallationLevelDraft = LevelDraft & { replies: string; tasks: string }

export type InstallationDraft = {
  enabled: boolean
  levels: InstallationLevelDraft[]
  locked: boolean
  referenceCredits: string
}

export type InstallationDraftProblem = 'estimate' | 'needsOne' | 'reference' | null

const WHOLE_NUMBER = /^\d{1,8}$/
const ESTIMATE_MAX = 10_000_000

/** A typed whole number, or null when the field does not hold one. */
const wholeNumber = (typed: string): number | null => {
  const trimmed = typed.trim()
  return WHOLE_NUMBER.test(trimmed) ? Number(trimmed) : null
}

const validEstimate = (typed: string): boolean => {
  if (!typed.trim()) return true
  const value = wholeNumber(typed)
  return value !== null && value > 0 && value <= ESTIMATE_MAX
}

export const draftFromInstallation = (settings: InstallationModelTiersSettings): InstallationDraft => ({
  enabled: settings.value?.enabled ?? false,
  levels: MODEL_TIER_LEVELS.map((level) => {
    const tier = settings.value?.tiers.find((candidate) => candidate.level === level)
    return {
      label: tier?.label ?? '',
      pair: tier ? { model: tier.model, provider: tier.provider } : null,
      replies: tier?.estimate?.replies?.toString() ?? '',
      tasks: tier?.estimate?.tasks?.toString() ?? '',
    }
  }),
  locked: settings.locked,
  referenceCredits: String(settings.value?.referenceCredits ?? MODEL_TIER_REFERENCE_CREDITS_DEFAULT),
})

/** Why a draft cannot be saved as it stands, or null. */
export const installationDraftProblem = (draft: InstallationDraft): InstallationDraftProblem => {
  const reference = wholeNumber(draft.referenceCredits)
  if (reference === null
    || reference < MODEL_TIER_REFERENCE_CREDITS_MIN
    || reference > MODEL_TIER_REFERENCE_CREDITS_MAX) return 'reference'
  const offered = draft.levels.filter((level) => level.pair !== null)
  if (offered.some((level) => !validEstimate(level.replies) || !validEstimate(level.tasks))) return 'estimate'
  return draft.enabled && offered.length === 0 ? 'needsOne' : null
}

/**
 * The stored value a valid draft means. Only a level with a model is a level;
 * an estimate with neither figure is no estimate. With no level at all there
 * are no defaults to store, which is null.
 */
export const installationDraftValue = (draft: InstallationDraft): InstallationModelTiersValue | null => {
  const tiers = draft.levels.flatMap((level, index) => {
    if (!level.pair) return []
    const replies = level.replies.trim() ? wholeNumber(level.replies) : null
    const tasks = level.tasks.trim() ? wholeNumber(level.tasks) : null
    return [{
      estimate: replies === null && tasks === null ? null : { replies, tasks },
      label: level.label.trim() || null,
      level: MODEL_TIER_LEVELS[index] ?? index + 1,
      model: level.pair.model,
      provider: level.pair.provider,
    }]
  })
  if (tiers.length === 0) return null
  return {
    enabled: draft.enabled,
    referenceCredits: wholeNumber(draft.referenceCredits) ?? MODEL_TIER_REFERENCE_CREDITS_DEFAULT,
    tiers,
  }
}

export const installationDraftWrite = (draft: InstallationDraft): WriteInstallationModelTiersBody => ({
  locked: draft.locked,
  value: installationDraftValue(draft),
})

/** Whether two drafts would save the same thing. */
export const sameInstallationDraft = (left: InstallationDraft, right: InstallationDraft): boolean =>
  JSON.stringify(installationDraftWrite(left)) === JSON.stringify(installationDraftWrite(right))
