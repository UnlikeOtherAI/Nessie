import {
  MODEL_TIER_CREDITS_PER_USD_MAX,
  MODEL_TIER_CREDITS_PER_USD_MIN,
  MODEL_TIER_LEVELS,
  MODEL_TIER_REFERENCE_CREDITS_DEFAULT,
  MODEL_TIER_REFERENCE_CREDITS_MAX,
  MODEL_TIER_REFERENCE_CREDITS_MIN,
  type InstallationModelTiersSettings,
  type InstallationModelTiersValue,
  type WriteInstallationModelTiersBody,
} from '../../../facades/inference-models/model-tiers'
import { levelsFrom, type LevelDraft } from './model-tiers-draft'

/**
 * The installation's setup as it is being edited
 * (docs/plans/2026-10-05-agent-setup-modes.md → "Advanced › Default model
 * levels"): the default levels, the amount of credits an estimate is stated
 * for, and how many credits a dollar of model cost consumes. The two numbers
 * are kept as typed until Save, so a half-typed figure is a field to finish
 * rather than a value that jumps. No estimate is edited here — the server
 * works those out from today's prices.
 */

export type InstallationDraft = {
  /** Blank means this installation does not charge credits: no estimates anywhere. */
  creditsPerUsd: string
  enabled: boolean
  levels: LevelDraft[]
  locked: boolean
  referenceCredits: string
}

export type InstallationDraftProblem = 'needsOne' | 'rate' | 'reference' | null

const WHOLE_NUMBER = /^\d{1,8}$/

/** A typed whole number, or null when the field does not hold one. */
const wholeNumber = (typed: string): number | null => {
  const trimmed = typed.trim()
  return WHOLE_NUMBER.test(trimmed) ? Number(trimmed) : null
}

const within = (value: number | null, min: number, max: number): value is number =>
  value !== null && value >= min && value <= max

export const draftFromInstallation = (settings: InstallationModelTiersSettings): InstallationDraft => ({
  creditsPerUsd: settings.value?.creditsPerUsd?.toString() ?? '',
  enabled: settings.value?.enabled ?? false,
  levels: levelsFrom(settings.value),
  locked: settings.locked,
  referenceCredits: String(settings.value?.referenceCredits ?? MODEL_TIER_REFERENCE_CREDITS_DEFAULT),
})

/** Why a draft cannot be saved as it stands, or null. */
export const installationDraftProblem = (draft: InstallationDraft): InstallationDraftProblem => {
  const reference = wholeNumber(draft.referenceCredits)
  if (!within(reference, MODEL_TIER_REFERENCE_CREDITS_MIN, MODEL_TIER_REFERENCE_CREDITS_MAX)) return 'reference'
  if (draft.creditsPerUsd.trim()
    && !within(wholeNumber(draft.creditsPerUsd), MODEL_TIER_CREDITS_PER_USD_MIN, MODEL_TIER_CREDITS_PER_USD_MAX)) {
    return 'rate'
  }
  return draft.enabled && draft.levels.every((level) => level.pair === null) ? 'needsOne' : null
}

/**
 * The stored value a valid draft means. Only a level with a model is a level.
 * The value is sent even with no level at all: the conversion still gives an
 * organisation's own levels their estimates.
 */
export const installationDraftValue = (draft: InstallationDraft): InstallationModelTiersValue => ({
  creditsPerUsd: draft.creditsPerUsd.trim() ? wholeNumber(draft.creditsPerUsd) : null,
  enabled: draft.enabled,
  referenceCredits: wholeNumber(draft.referenceCredits) ?? MODEL_TIER_REFERENCE_CREDITS_DEFAULT,
  tiers: draft.levels.flatMap((level, index) => level.pair
    ? [{
      label: level.label.trim() || null,
      level: MODEL_TIER_LEVELS[index] ?? index + 1,
      model: level.pair.model,
      provider: level.pair.provider,
    }]
    : []),
})

export const installationDraftWrite = (draft: InstallationDraft): WriteInstallationModelTiersBody => ({
  locked: draft.locked,
  value: installationDraftValue(draft),
})

/** Whether two drafts would save the same thing. */
export const sameInstallationDraft = (left: InstallationDraft, right: InstallationDraft): boolean =>
  JSON.stringify(installationDraftWrite(left)) === JSON.stringify(installationDraftWrite(right))
