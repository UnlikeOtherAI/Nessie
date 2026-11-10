import {
  isModelResidencyWithin,
  MODEL_RESIDENCIES,
  type ModelResidency,
  type ModelResidencySettings,
  type ModelTierOffer,
} from '@nessie/schemas'

import { residencyDescription, residencyName, type Translate } from '../../model-tiers/tier-copy'

/**
 * What Admin › AI models shows, as the screen reads it. `ModelsScopeHome`
 * fills it from the facades; the fixture fills it with mock data, so the
 * screen is approved and photographed over the same shapes it ships with.
 */

/** Whose models the page is showing: the organisation's, or the team the person is working in. */
export type ModelsScope =
  | { kind: 'organisation' }
  | { kind: 'team'; teamId: string; teamName: string }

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

/** Where this scope's models may run, as the server answers it; loading and failure are said, never guessed. */
export type ResidencyPolicy =
  | { state: 'loading' }
  | { message: string; state: 'failed' }
  | { settings: ModelResidencySettings; state: 'ready' }

export type ModelsHomeData = {
  ownComputers: OwnComputersPolicy
  residency: ResidencyPolicy
  scope: ModelsScope
}

/** A team's choice: its organisation's residency, or one of its own. */
export type ResidencyChoice = ModelResidency | 'inherit'

export type ResidencyOption = {
  /** Where the models run, and which ones people would get. */
  description: string
  /** Not choosable: this Nessie has no model for it. */
  disabled: boolean
  label: string
  value: ResidencyChoice
}

/** The models a residency's levels run on, each once, in the ladder's order. */
export const residencyModels = (offers: readonly ModelTierOffer[]): string[] =>
  [...new Set(offers.map((offer) => offer.displayName))]

const optionOf = (
  settings: ModelResidencySettings,
  residency: ModelResidency,
  t: Translate,
  tiersT: Translate,
): Omit<ResidencyOption, 'value'> => {
  const models = residencyModels(settings.ladders[residency])
  return {
    description: models.length > 0
      ? `${residencyDescription(residency, tiersT)} ${t('residency.models', { models: models.join(', ') })}`
      : `${residencyDescription(residency, tiersT)} ${t('residency.unavailable')}`,
    disabled: models.length === 0,
    label: residencyName(residency, tiersT),
  }
}

/**
 * The choices a scope has. An organisation chooses among all three. A team
 * follows its organisation or chooses somewhere narrower, so it is offered
 * "same as the organisation" and the residencies narrower than that — none
 * when the organisation is already at the narrowest, or has fixed its choice
 * for every team. `t` is the `aiModels` namespace's, `tiersT` `modelTiers`'.
 */
export const residencyOptions = (
  settings: ModelResidencySettings,
  t: Translate,
  tiersT: Translate,
): ResidencyOption[] => {
  const above = settings.organisation
  if (!above) {
    return MODEL_RESIDENCIES.map((residency) => ({ ...optionOf(settings, residency, t, tiersT), value: residency }))
  }
  if (above.locked) return []
  const narrower = MODEL_RESIDENCIES.filter((residency) =>
    residency !== above.value && isModelResidencyWithin(residency, above.value))
  if (narrower.length === 0) return []
  return [
    {
      ...optionOf(settings, above.value, t, tiersT),
      label: t('residency.sameAsOrganisation', { residency: residencyName(above.value, tiersT) }),
      value: 'inherit',
    },
    ...narrower.map((residency) => ({ ...optionOf(settings, residency, t, tiersT), value: residency })),
  ]
}

/** Which option is chosen now: a team with no choice of its own follows its organisation. */
export const residencyChoiceOf = (settings: ModelResidencySettings): ResidencyChoice =>
  settings.organisation ? settings.own.value ?? 'inherit' : settings.own.value ?? settings.effective

/** Why a team has nothing to choose, when it has nothing; null when it has choices. */
export const residencyFixedSentence = (
  settings: ModelResidencySettings,
  t: Translate,
  tiersT: Translate,
): string | null => {
  const above = settings.organisation
  if (!above) return null
  const residency = residencyName(above.value, tiersT)
  if (above.locked) return t('residency.lockedByOrganisation', { residency })
  return MODEL_RESIDENCIES.some((entry) => entry !== above.value && isModelResidencyWithin(entry, above.value))
    ? null : t('residency.nothingNarrower', { residency })
}

/** The own-computers row's one line: what it does, then where it stands. */
export const ownComputersSentence = (policy: OwnComputersPolicy, scope: ModelsScope, t: Translate): string => {
  switch (policy.standing) {
    case 'checking':
      return t('rows.ownComputers.checking')
    case 'unavailable':
      return t('rows.ownComputers.unavailable')
    case 'forbidden':
      return t('rows.ownComputers.forbidden')
    case 'allowed': {
      const state = !policy.enabled
        ? t('rows.ownComputers.off')
        : policy.setAt === 'team' && scope.kind === 'team'
          ? t('rows.ownComputers.onTeam', { team: scope.teamName })
          : t('rows.ownComputers.onEveryone')
      const lock = !policy.canEdit && scope.kind === 'team' ? [t('rows.ownComputers.lockedAbove')] : []
      return [t('rows.ownComputers.what'), state, ...lock].join(' ')
    }
  }
}
