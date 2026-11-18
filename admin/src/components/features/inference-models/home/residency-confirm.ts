import {
  AGENT_MODEL_TIERS,
  resolveModelTierAssignment,
  type ModelResidency,
  type ModelResidencySettings,
  type ModelTierOffer,
} from '@nessie/schemas'

import { modelTierName, residencyName, type Translate } from '../../model-tiers/tier-copy'
import { accessAfter, agentsMoved, fallbackLevel, type AccessChange } from './level-access-model'
import { placeInForce, placeOfChoice, regionPercent, type ModelsTeam, type PlaceChoice } from './models-home-model'

/**
 * What each confirm on Admin › AI models says: a question, a button that
 * repeats the outcome, and a short list of what changes. A line appears only
 * where it applies, and the lines about levels are worked out from the
 * places' own ladders, never written by hand. Pure, so every case is tested
 * without React. `t` is the `aiModels` namespace's, `tiersT` `modelTiers`'.
 */

export type ConfirmCopy = { confirmLabel: string; lines: string[]; title: string }

/** One line per level whose model differs where the agents move, or that is not offered there. */
export const levelLines = (
  from: readonly ModelTierOffer[],
  to: readonly ModelTierOffer[],
  residency: ModelResidency,
  t: Translate,
  tiersT: Translate,
): string[] => {
  const place = residencyName(residency, tiersT)
  return AGENT_MODEL_TIERS.flatMap((tier) => {
    const before = from.find((offer) => offer.tier === tier)
    if (!before) return []
    const level = modelTierName(tier, tiersT)
    const after = to.find((offer) => offer.tier === tier)
    if (!after) {
      const fallback = resolveModelTierAssignment(to, tier)
      return fallback
        ? [t('residency.confirm.levelGone', { fallback: modelTierName(fallback.tier, tiersT), level, residency: place })]
        : []
    }
    return after.displayName === before.displayName ? [] : [t('residency.confirm.levelModel', {
      level, model: after.displayName, previous: before.displayName, residency: place,
    })]
  })
}

const whereLine = (from: ModelResidency, to: ModelResidency, t: Translate): string | null => {
  if (to !== 'global') return t(`residency.confirm.where.${to}`)
  if (from === 'us') return t('residency.confirm.where.global.fromUs')
  if (from === 'eu') return t('residency.confirm.where.global.fromEu')
  return null
}

type CostKeys = { added: string; removed: string; same: string }

const costLine = (
  from: ModelResidency,
  to: ModelResidency,
  percent: number,
  keys: CostKeys,
  t: Translate,
  options: Record<string, unknown> = {},
): string | null => {
  if (from === to) return null
  if (from === 'global') return t(keys.added, { ...options, percent })
  if (to === 'global') return t(keys.removed, { ...options, percent })
  return t(keys.same, { ...options, percent })
}

const closing = (t: Translate): string[] => [t('residency.confirm.when'), t('residency.confirm.ownModels')]

/** Changing the organisation's place: teams that follow move with it, or every team when it is required. */
export const organisationPlaceConfirm = (
  settings: ModelResidencySettings,
  to: ModelResidency,
  t: Translate,
  tiersT: Translate,
): ConfirmCopy => {
  const from = settings.organisation.value
  const residency = residencyName(to, tiersT)
  return {
    confirmLabel: t('residency.confirm.action', { residency }),
    lines: [
      whereLine(from, to, t),
      settings.organisation.required
        ? t('residency.confirm.teams.required', { residency })
        : t('residency.confirm.teams.default'),
      costLine(from, to, regionPercent(settings), {
        added: 'residency.confirm.cost.added',
        removed: 'residency.confirm.cost.removed',
        same: 'residency.confirm.cost.same',
      }, t),
      ...levelLines(settings.ladders[from], settings.ladders[to], to, t, tiersT),
      ...closing(t),
    ].filter((line): line is string => Boolean(line)),
    title: t('residency.confirm.title', { residency }),
  }
}

/** Changing the working team's own place, or sending it back to following the organisation. */
export const teamPlaceConfirm = (
  settings: ModelResidencySettings,
  choice: PlaceChoice,
  team: ModelsTeam,
  t: Translate,
  tiersT: Translate,
): ConfirmCopy => {
  const from = placeInForce(settings)
  const to = placeOfChoice(settings, choice)
  const residency = residencyName(to, tiersT)
  const follow = choice === 'follow'
  return {
    confirmLabel: follow ? t('residency.confirm.team.actionFollow') : t('residency.confirm.team.action', { residency }),
    lines: [
      t(`residency.confirm.team.where.${to}`, { team: team.name }),
      follow ? t('residency.confirm.team.follows', { team: team.name }) : null,
      costLine(from, to, regionPercent(settings), {
        added: 'residency.confirm.team.cost.added',
        removed: 'residency.confirm.team.cost.removed',
        same: 'residency.confirm.cost.same',
      }, t, { team: team.name }),
      ...(from === to ? [] : levelLines(settings.ladders[from], settings.ladders[to], to, t, tiersT)),
      t('residency.confirm.when'),
      t('residency.confirm.team.only', { team: team.name }),
      t('residency.confirm.ownModels'),
    ].filter((line): line is string => Boolean(line)),
    title: follow
      ? t('residency.confirm.team.titleFollow', { team: team.name })
      : t('residency.confirm.team.title', { residency, team: team.name }),
  }
}

/**
 * Turning the switch on or off asks first only when it moves somebody: on,
 * when teams run somewhere else or have stricter levels; off, when teams
 * have a saved choice that comes back. Null when it saves as pressed.
 */
export const requireConfirm = (
  settings: ModelResidencySettings,
  required: boolean,
  t: Translate,
  tiersT: Translate,
): ConfirmCopy | null => {
  const impact = settings.impact
  if (!impact) return null
  const residency = residencyName(settings.organisation.value, tiersT)
  const percent = regionPercent(settings)
  if (required) {
    if (impact.teamsElsewhere === 0 && impact.teamsStricterLevels === 0) return null
    return {
      confirmLabel: t('residency.confirm.require.action'),
      lines: [
        impact.teamsElsewhere > 0
          ? t('residency.confirm.require.teams', { count: impact.teamsElsewhere, residency }) : null,
        impact.teamsStricterLevels > 0
          ? t('residency.confirm.require.levels', { count: impact.teamsStricterLevels }) : null,
        t('residency.confirm.require.noChoice'),
        impact.teamsElsewhere > 0
          ? t(settings.organisation.value === 'global'
            ? 'residency.confirm.require.cost.removed' : 'residency.confirm.require.cost.added', { percent })
          : null,
        ...closing(t),
      ].filter((line): line is string => Boolean(line)),
      title: t('residency.confirm.require.title'),
    }
  }
  if (impact.teamsWithOwnPlace === 0 && impact.teamsStricterLevels === 0) return null
  return {
    confirmLabel: t('residency.confirm.release.action'),
    lines: [
      impact.teamsWithOwnPlace > 0 ? t('residency.confirm.release.teams', { count: impact.teamsWithOwnPlace }) : null,
      impact.teamsStricterLevels > 0 ? t('residency.confirm.release.levels') : null,
      t('residency.confirm.release.rest'),
      ...closing(t),
    ].filter((line): line is string => Boolean(line)),
    title: t('residency.confirm.release.title'),
  }
}

/** A level becoming No one while agents are on it: how many move, and where to. */
export const accessNoneConfirm = (
  settings: ModelResidencySettings,
  change: AccessChange,
  team: ModelsTeam | null,
  t: Translate,
  tiersT: Translate,
): ConfirmCopy => {
  const level = modelTierName(change.tier, tiersT)
  const ladder = settings.ladders[placeInForce(settings)]
  const fallbackTier = fallbackLevel(ladder, accessAfter(settings, change), change.tier)
  const fallback = fallbackTier ? modelTierName(fallbackTier, tiersT) : ''
  const atTeam = change.level === 'team' && team
  return {
    confirmLabel: t('levels.access.stop.action', { level }),
    lines: [
      t('levels.access.stop.agents', { count: agentsMoved(settings, change), fallback, level }),
      t('levels.access.stop.keeps', { level }),
      t('levels.access.stop.picker', { level }),
    ],
    title: atTeam
      ? t('levels.access.stop.titleTeam', { level, team: team.name })
      : t('levels.access.stop.title', { level }),
  }
}
