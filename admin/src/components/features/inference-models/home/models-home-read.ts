import type { OrganizationAdministrationStatus } from '../../../../facades/organization/hooks'
import type { ResolvedSetting } from '../../../../facades/settings/hooks'
import { localInferenceEnablementState } from '../../local-inference/local-inference-enablement-state'
import type { OwnComputersPolicy } from './models-home-model'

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
