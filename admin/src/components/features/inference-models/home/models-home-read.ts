import { ApiClientError } from '@nessie/client-core'
import type { UseQueryResult } from '@tanstack/react-query'
import type { OrganizationAdministrationStatus } from '../../../../facades/organization/hooks'
import type { ResolvedSetting } from '../../../../facades/settings/hooks'
import { localInferenceEnablementState } from '../../local-inference/local-inference-enablement-state'
import type { OwnComputersPolicy } from './models-home-model'

type Read = Pick<UseQueryResult, 'status' | 'fetchStatus' | 'isPlaceholderData' | 'error'>

// A refetch can retain the last successful value, even after a refusal.
export const policyReadStatus = (read: Read): OrganizationAdministrationStatus | undefined => {
  if (read.fetchStatus !== 'idle' || read.isPlaceholderData || read.status === 'pending') return undefined
  if (read.status === 'error') return read.error instanceof ApiClientError && read.error.status === 403
    ? 'forbidden' : 'unavailable'
  return 'allowed'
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
  if (!setting) return { standing: 'unavailable' }
  const state = localInferenceEnablementState(setting)
  return {
    canEdit: state.canEdit,
    enabled: state.enabled,
    lockedForTeams: state.lockedHere,
    setAt: state.setAtScope === 'organization' ? 'organisation' : state.setAtScope === 'team' ? 'team' : null,
    standing: 'allowed',
  }
}
