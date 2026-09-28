import {
  MODEL_TIER_LEVELS,
  type ModelTiersSettings,
  type ModelTiersValue,
  type WriteModelTiersSettingsBody,
} from '../../../facades/inference-models/model-tiers'

export type ModelPair = { model: string; provider: string }

/** One level as it is being edited: its name may be typed before it has a model. */
export type LevelDraft = { label: string; pair: ModelPair | null }

/**
 * What the section edits. `source` is a team's choice between the
 * organisation's ladder and its own; at the organisation it is always
 * `'own'`. `locked` is the organisation's "teams may not set their own".
 */
export type TiersDraft = {
  enabled: boolean
  levels: LevelDraft[]
  locked: boolean
  source: 'inherit' | 'own'
}

export type DraftProblem = 'needsOne' | null

const levelsFrom = (value: ModelTiersValue | null): LevelDraft[] =>
  MODEL_TIER_LEVELS.map((level) => {
    const tier = value?.tiers.find((candidate) => candidate.level === level)
    return {
      label: tier?.label ?? '',
      pair: tier ? { model: tier.model, provider: tier.provider } : null,
    }
  })

/**
 * The draft a scope starts from. A team that inherits starts its own ladder
 * as a copy of the organisation's, so "set this team's own" is an edit of what
 * people already see rather than an empty form.
 */
export const draftFromSettings = (settings: ModelTiersSettings): TiersDraft => {
  const own = settings.own.value
  const start = own ?? settings.resolved.value
  return {
    enabled: start?.enabled ?? false,
    levels: levelsFrom(start),
    locked: settings.scope === 'organization' && settings.own.locked,
    source: settings.scope === 'team' && own === null ? 'inherit' : 'own',
  }
}

/** The stored value a draft means: only a level with a model is a choice. */
export const draftValue = (draft: TiersDraft): ModelTiersValue => ({
  enabled: draft.enabled,
  tiers: draft.levels.flatMap((level, index) => level.pair
    ? [{
      label: level.label.trim() || null,
      level: MODEL_TIER_LEVELS[index] ?? index + 1,
      model: level.pair.model,
      provider: level.pair.provider,
    }]
    : []),
})

/** The write a draft sends. A team that inherits clears its own row. */
export const draftWrite = (
  draft: TiersDraft,
  scope: 'organization' | 'team',
  teamId: string | undefined,
): WriteModelTiersSettingsBody => scope === 'organization'
  ? { locked: draft.locked, scope, value: draftValue(draft) }
  : { scope, ...(teamId ? { teamId } : {}), value: draft.source === 'inherit' ? null : draftValue(draft) }

/** Whether two drafts would save the same thing. */
export const sameDraft = (left: TiersDraft, right: TiersDraft): boolean =>
  left.source === right.source
  && left.locked === right.locked
  && (left.source === 'inherit'
    || JSON.stringify(draftValue(left)) === JSON.stringify(draftValue(right)))

/** Why a draft cannot be saved as it stands, or null. */
export const draftProblem = (draft: TiersDraft): DraftProblem =>
  draft.source === 'own' && draft.enabled && draft.levels.every((level) => level.pair === null)
    ? 'needsOne'
    : null

export const samePair = (left: ModelPair | null, right: ModelPair | null): boolean =>
  left !== null && right !== null && left.provider === right.provider && left.model === right.model
