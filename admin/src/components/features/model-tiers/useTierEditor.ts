import { isHostAllowedForResidency, MODEL_RESIDENCIES } from '@nessie/schemas'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type {
  AgentModelTier, ModelResidency, ModelTierPlan, ModelTierPlanSettings,
} from '../../../facades/inference-models/tiers'
import { useAutosave } from '../../../hooks/useAutosave'
import { estimateLine } from './estimate-copy'
import type { Translate } from './tier-copy'
import {
  assignedCounts, draftFromPlan, planDraftProblem, planFromDraft, samePair,
  samePlanDraft, type PlanDraft, type TierDraft,
} from './tier-plan-draft'

export const TIER_PLAN_TABS = [...MODEL_RESIDENCIES, 'models'] as const
export type TierPlanTab = (typeof TIER_PLAN_TABS)[number]

/**
 * What people are being shown for one tier, under its row: the estimate the
 * server worked out for the saved model at today's prices. A model or effort
 * that was just changed has no figure until it is saved; a saved one without
 * a figure says so.
 */
export const tierPreview = (
  settings: ModelTierPlanSettings,
  residency: ModelResidency,
  tier: AgentModelTier,
  draft: TierDraft,
  t: Translate,
  setupT: Translate,
  language: string,
): string | null => {
  if (!draft.pair) return null
  const stored = settings.value.ladders[residency].find((assignment) => assignment.tier === tier)
  if (!stored || !samePair(stored, draft.pair) || stored.effort !== draft.effort) return t('plan.previewAfterSave')
  // A saved model the list no longer has is offered to nobody: its own row says so.
  const saved = settings.preview[residency].find((offer) => offer.tier === tier)
  if (!saved || settings.value.creditsPerUsd === null) return null
  const line = estimateLine(saved.estimate, settings.value.referenceCredits, setupT, language)
  return line ? t('plan.previewNow', { estimate: line }) : t('plan.previewNoPrice')
}

export function useTierEditor(
  settings: ModelTierPlanSettings, tab: TierPlanTab, onSave: (plan: ModelTierPlan) => Promise<unknown>,
) {
  const { t } = useTranslation('aiModels')
  const stored = draftFromPlan(settings.value)
  const [reset, bump] = useState(0)
  const [edited, setEdited] = useState<PlanDraft | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  const draft = edited ?? stored
  const problem = planDraftProblem(draft)

  // Once what is stored says what the draft says, there is no draft left.
  useEffect(() => {
    setEdited((current) => current && samePlanDraft(current, draftFromPlan(settings.value)) ? null : current)
  }, [settings.value])
  const autosave = useAutosave<{ draft: PlanDraft }>(
    async patch => planDraftProblem(patch.draft) ? false : onSave(planFromDraft(patch.draft)),
    (_patch, cause) => {
      setRefusal(formErrorMessage(cause, t('plan.saveFailed')))
      // Refused: the plan goes back to what the installation holds.
      setEdited(null)
      bump(current => current + 1)
    },
  )
  const { flush, saveAfterRest } = autosave
  /** The whole plan, merged into the one pending write; `now` sends it, otherwise it waits to be left. */
  const change = (next: PlanDraft, now: boolean | 'rest') => {
    setEdited(next)
    setRefusal(null)
    if (!now || (now === true && planDraftProblem(next) !== null)) return
    saveAfterRest({ draft: next })
    if (now === true) flush()
  }
  // A number is sent when it is left: half-typed, it is not yet the number meant.
  const leaveNumber = () => {
    if (edited && !samePlanDraft(edited, stored)) change(edited, true)
  }

  const counts = assignedCounts(draft)
  const residency = tab === 'models' ? null : tab
  const choices = residency && settings.choices
    ? settings.choices.filter((choice) => isHostAllowedForResidency(residency, choice.provider))
    : null
  const fallback = settings.deploymentDefault
  const runsOnDefault = residency !== null && fallback !== null
    && isHostAllowedForResidency(residency, fallback.provider)

  return { draft, problem, autosave, change, leaveNumber, refusal, counts, residency, choices, fallback,
    runsOnDefault, reset }
}
