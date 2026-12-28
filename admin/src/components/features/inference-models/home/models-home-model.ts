import {
  MODEL_RESIDENCIES,
  MODEL_RESIDENCY_SURCHARGE_PERCENT,
  type ModelResidency,
  type ModelResidencySettings,
  type ModelResidencySource,
  type ModelTierCallerOffer,
  type ModelTierOffer,
} from '@nessie/schemas'

import { residencyDescription, residencyName, type Translate } from '../../model-tiers/tier-copy'

/**
 * What Admin › AI models shows, as the screen reads it. `ModelsHomeScreen`
 * fills it from the facades; the fixture fills it with mock data, so the
 * screen is approved and photographed over the same shapes it ships with.
 *
 * One page for everybody: the organisation's place and its switch, the
 * working team's place, then the levels with who can choose each — each
 * editable by whoever may change it. Another team's is reached by switching
 * team.
 */

/** The team the person is working in. */
export type ModelsTeam = { id: string; name: string }

/** Which of the two levels on the page a change is for. */
export type ModelsLevel = 'organisation' | 'team'

/**
 * AI on people's own computers. The control is shown only to the standing the
 * server grants it; everyone else is told who holds it. `canEdit` is false
 * under a lock from the organisation.
 */
export type OwnComputersPolicy =
  | {
    canEdit: boolean
    enabled: boolean
    lockedForTeams: boolean
    setAt: 'organisation' | 'team' | null
    standing: 'allowed'
  }
  | { standing: 'checking' | 'forbidden' | 'unavailable' }

export type ModelsReadIssue =
  | { state: 'loading' }
  | { message: string; retry: () => void; state: 'failed' }

/**
 * The residency read, for an owner or admin of the organisation or of the
 * working team. Loading and failure are said, never guessed.
 */
export type ResidencyPolicy =
  | ModelsReadIssue
  | { settings: ModelResidencySettings; state: 'ready' }

/** The levels the working team's people choose from, as anybody in the team may read them. */
export type LevelsPolicy =
  | ModelsReadIssue
  | {
    offers: readonly ModelTierCallerOffer[]
    referenceCredits: number | null
    residency: ModelResidency
    residencySource: ModelResidencySource
    state: 'ready'
    surchargePercent: number
  }

export type ModelsHomeData = {
  /** An organisation owner or admin. */
  canManage: boolean
  /** Who to ask, for somebody who cannot change this: the owners and admins they can see. */
  contacts: readonly string[]
  /** What the team's people are offered; null without a team in the session. */
  levels: LevelsPolicy | null
  ownComputers: {
    organisation: OwnComputersPolicy
    /** The working team's own setting; null when the session has no team. */
    team: OwnComputersPolicy | null
  }
  /** The residency read; null for somebody who may change none of it. */
  residency: ResidencyPolicy | null
  /** A super user, who is pointed at Super users › AI models where a place has no models. */
  superUser: boolean
  /** The team the person is working in; null when the session has none. */
  team: ModelsTeam | null
}

/** A team's choice: follow its organisation, or one place of its own. */
export type PlaceChoice = ModelResidency | 'follow'

/** The models a place's levels run on, each once, in the ladder's order. */
export const residencyModels = (offers: readonly ModelTierOffer[]): string[] =>
  [...new Set(offers.map((offer) => offer.displayName))]

/** Whether this installation has any model for a place. */
export const placeAvailable = (settings: ModelResidencySettings, residency: ModelResidency): boolean =>
  settings.ladders[residency].length > 0

/** The surcharge per place, as the read returns it; the shared constant when a place is missing. */
export const surchargeOf = (settings: ModelResidencySettings): Record<ModelResidency, number> =>
  Object.fromEntries(MODEL_RESIDENCIES.map((residency) => [
    residency, settings.surchargePercent[residency] ?? MODEL_RESIDENCY_SURCHARGE_PERCENT[residency],
  ])) as Record<ModelResidency, number>

/** The percent the page prints for "one region": every region charges the same today. */
export const regionPercent = (settings: ModelResidencySettings): number =>
  Math.max(...MODEL_RESIDENCIES.map((residency) => surchargeOf(settings)[residency]))

/** Where the team runs now; the organisation's place with no team. */
export const placeInForce = (settings: ModelResidencySettings): ModelResidency =>
  settings.team?.effective ?? settings.organisation.value

/** The team card chosen now: a team that has not chosen follows the organisation. */
export const teamChoiceOf = (settings: ModelResidencySettings): PlaceChoice => settings.team?.value ?? 'follow'

/** The place a choice puts the team in. */
export const placeOfChoice = (settings: ModelResidencySettings, choice: PlaceChoice): ModelResidency =>
  choice === 'follow' ? settings.organisation.value : choice

/**
 * A place card's sentence, then the models it runs, or why it cannot be
 * chosen. `t` is the `aiModels` namespace's, `tiersT` `modelTiers`'.
 */
export const placeDescription = (
  settings: ModelResidencySettings,
  residency: ModelResidency,
  t: Translate,
  tiersT: Translate,
): string => {
  const models = residencyModels(settings.ladders[residency])
  return [
    residencyDescription(residency, tiersT),
    models.length > 0 ? t('residency.models', { models: models.join(', ') }) : t('residency.unavailable'),
  ].join(' ')
}

/** The switch's description: what it means now. */
export const requireDetail = (settings: ModelResidencySettings, t: Translate, tiersT: Translate): string =>
  settings.organisation.required
    ? t('residency.requireDetail.on', { residency: residencyName(settings.organisation.value, tiersT) })
    : t('residency.requireDetail.off')

/**
 * Who decided where a team runs, for somebody who reads it: the organisation
 * requires it, the team follows the organisation's default, or the team chose.
 */
export const decidedBySentence = (source: ModelResidencySource, team: ModelsTeam, t: Translate): string => {
  if (source === 'organisation_required') return t('residency.decidedBy.required')
  if (source === 'organisation_default') return t('residency.decidedBy.default', { team: team.name })
  return t('residency.decidedBy.team', { team: team.name })
}

/** Where a team runs, for somebody who reads it: the place, what it means and, in a region, its price. */
export const inForceSentence = (
  residency: ModelResidency,
  percent: number,
  team: ModelsTeam,
  t: Translate,
  tiersT: Translate,
): string => residency === 'global'
  ? t('residency.inForceAnywhere', { team: team.name })
  : t('residency.inForceRegion', {
    description: residencyDescription(residency, tiersT),
    percent,
    residency: residencyName(residency, tiersT),
    team: team.name,
  })

/** The organisation's own-computers row in one line: what it does, then where it stands. */
export const ownComputersSentence = (policy: OwnComputersPolicy, t: Translate): string => {
  switch (policy.standing) {
    case 'checking':
      return t('rows.ownComputers.checking')
    case 'unavailable':
      return t('rows.ownComputers.unavailable')
    case 'forbidden':
      return t('rows.ownComputers.forbidden')
    case 'allowed':
      return [
        t('rows.ownComputers.what'),
        policy.enabled ? t('rows.ownComputers.onEveryone') : t('rows.ownComputers.off'),
      ].join(' ')
  }
}

/**
 * The working team's row: whether it follows the organisation or has its own
 * answer. The row is drawn only where the team may answer for itself, so a
 * lock from the organisation needs no words here.
 */
export const teamOwnComputersSentence = (policy: OwnComputersPolicy, team: ModelsTeam, t: Translate): string => {
  if (policy.standing !== 'allowed') return ownComputersSentence(policy, t)
  if (policy.setAt !== 'team') return t('rows.ownComputers.sameAsOrganisation')
  return t(policy.enabled ? 'rows.ownComputers.onTeam' : 'rows.ownComputers.offTeam', { team: team.name })
}
