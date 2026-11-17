import {
  isModelResidencyWithin,
  MODEL_RESIDENCIES,
  type ModelResidency,
  type ModelResidencySettings,
  type ModelTierOffer,
} from '@nessie/schemas'

import { residencyDescription, residencyName, type Translate } from '../../model-tiers/tier-copy'

/**
 * What Admin › AI models shows, as the screen reads it. `ModelsHomeScreen`
 * fills it from the facades; the fixture fills it with mock data, so the
 * screen is approved and photographed over the same shapes it ships with.
 *
 * One page for everybody: the organisation's choice and the working team's
 * narrowing of it sit together, each editable by whoever may change it. There
 * is no switch between them — another team's is reached by switching team.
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

/** Where this scope's models may run, as the server answers it; loading and failure are said, never guessed. */
export type ResidencyPolicy =
  | { state: 'loading' }
  | { message: string; state: 'failed' }
  | { settings: ModelResidencySettings; state: 'ready' }

/** The levels the working team's people choose from; anybody in the team may read them. */
export type LevelsPolicy =
  | { state: 'loading' }
  | { message: string; state: 'failed' }
  | {
    offers: readonly ModelTierOffer[]
    referenceCredits: number | null
    residency: ModelResidency
    state: 'ready'
  }

export type ModelsHomeData = {
  /** An organisation owner or admin: the person who chooses where models run. */
  canManage: boolean
  /** Who to ask, for somebody who cannot change this: the owners and admins they can see. */
  contacts: readonly string[]
  /** Null when there are none to show: somebody who does not choose, in a session with no team. */
  levels: LevelsPolicy | null
  /** The organisation's choice. Null for somebody who does not make it: its read is theirs alone. */
  organisation: ResidencyPolicy | null
  ownComputers: {
    organisation: OwnComputersPolicy
    /** The working team's own setting; null when the session has no team. */
    team: OwnComputersPolicy | null
  }
  /** The team the person is working in; null when the session has none. */
  team: ModelsTeam | null
  /** The working team's narrowing of the organisation's choice. Null like `organisation`, or with no team. */
  teamResidency: ResidencyPolicy | null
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

/** Which choices a level has, before any words are put to them. */
const residencyOptionValues = (settings: ModelResidencySettings): ResidencyChoice[] => {
  const above = settings.organisation
  if (!above) return [...MODEL_RESIDENCIES]
  if (above.locked) return []
  const narrower = MODEL_RESIDENCIES.filter((residency) =>
    residency !== above.value && isModelResidencyWithin(residency, above.value))
  return narrower.length === 0 ? [] : ['inherit', ...narrower]
}

/**
 * The choices a level has. An organisation chooses among all three. A team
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
  return residencyOptionValues(settings).map((value) => value === 'inherit' && above
    ? {
      ...optionOf(settings, above.value, t, tiersT),
      label: t('residency.sameAsOrganisation', { residency: residencyName(above.value, tiersT) }),
      value,
    }
    : { ...optionOf(settings, value as ModelResidency, t, tiersT), value })
}

/** Which option is chosen now: a team with no choice of its own follows its organisation. */
export const residencyChoiceOf = (settings: ModelResidencySettings): ResidencyChoice =>
  settings.organisation ? settings.own.value ?? 'inherit' : settings.own.value ?? settings.effective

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

/** The team's choice as a section of its own: only when the team has something to choose. */
export const teamHasResidencyChoice = (settings: ModelResidencySettings): boolean =>
  settings.organisation !== null && residencyOptionValues(settings).length > 0
