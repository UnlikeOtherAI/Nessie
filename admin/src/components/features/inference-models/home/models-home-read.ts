import type { ModelTiersSettings } from '../../../../facades/inference-models/model-tiers'
import type { CuratedProfile } from '../../../../facades/inference-profiles/hooks'
import type { OrganizationAdministrationStatus } from '../../../../facades/organization/hooks'
import type { ResolvedSetting } from '../../../../facades/settings/hooks'
import { localInferenceEnablementState } from '../../local-inference/local-inference-enablement-state'
import { tierName } from '../../model-tiers/tier-copy'
import type { ChoicesSource, ChoicesSummary, OwnComputersPolicy, ProfilesSummary } from './models-home-model'

/**
 * The three settings rows of Admin › AI models, read from the same facades
 * their pages edit — pure, so the home and the page can never disagree and a
 * test needs no React.
 */

const sourceOf = (scope: ModelTiersSettings['resolved']['setAtScope']): ChoicesSource =>
  scope === 'installation' ? 'installation' : scope === 'team' ? 'team' : 'organisation'

/** The Simple choices row, from the same read its page edits. */
export const choicesSummaryOf = (
  settings: ModelTiersSettings | undefined,
  loading: boolean,
  t: (key: string) => string,
): ChoicesSummary => {
  if (!settings) return loading ? { kind: 'loading' } : { kind: 'none' }
  const value = settings.resolved.value
  if (!value || value.tiers.length === 0) return { kind: 'none' }
  return {
    kind: value.enabled ? 'only' : 'any',
    locked: settings.resolved.lockedAtScope !== null,
    names: [...value.tiers].sort((left, right) => left.level - right.level).map((tier) => tierName(tier, t)),
    source: sourceOf(settings.resolved.setAtScope),
  }
}

/** The Model profiles row: what people can pick, what waits for approval, what is hidden. */
export const profilesSummaryOf = (profiles: CuratedProfile[] | undefined, loading: boolean): ProfilesSummary => {
  if (!profiles) return loading ? { loading: true } : { hidden: 0, offered: 0, waiting: 0 }
  return {
    hidden: profiles.filter((profile) => profile.lifecycleStatus === 'approved' && !profile.enabled).length,
    offered: profiles.filter((profile) => profile.lifecycleStatus === 'approved' && profile.enabled).length,
    waiting: profiles.filter((profile) => profile.lifecycleStatus === 'draft').length,
  }
}

/**
 * AI on people's own computers, at the scope on screen. Reading or writing it
 * needs the organisation-administration standing (the API's check for this
 * administrator-authored key): the sign-in provider's capability on a bound
 * organisation, the local owner or admin role on an unbound install. Owner or
 * admin alone is not it on a bound organisation — so the control is shown to
 * that standing, read from the server's one answer, and anybody else is told
 * who holds it.
 */
export const ownComputersOf = (
  status: OrganizationAdministrationStatus | undefined,
  setting: ResolvedSetting | undefined,
): OwnComputersPolicy => {
  if (status !== 'allowed') {
    return { standing: status === undefined ? 'checking' : status === 'unavailable' ? 'unavailable' : 'forbidden' }
  }
  const state = localInferenceEnablementState(setting)
  return {
    canEdit: state.canEdit,
    enabled: state.enabled,
    lockedForTeams: state.lockedHere,
    setAt: state.setAtScope === 'organization' ? 'organisation' : state.setAtScope === 'team' ? 'team' : null,
    standing: 'allowed',
  }
}
