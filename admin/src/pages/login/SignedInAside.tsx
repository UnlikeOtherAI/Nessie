import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { SignedInTeamsList } from '@nessie/sign-in-surface'

import { useSignedInAccounts } from '../../facades/auth/accounts'
import { useLandingTeams } from '../../facades/auth/landing-teams'
import { SignedInAccountsChooser } from './SignedInAccountsChooser'

/**
 * What this browser is already signed into, for the sign-in page's right-hand
 * side — or null, which leaves the page as the doorway alone.
 *
 * The teams come first: the homepage's own list, each row opening its team.
 * Where that list cannot be read (a native shell, a local install) or holds
 * nothing, the accounts signed in on this device stand in, as before.
 */
export const useSignedInAside = ({ accountsEnabled, hiddenSlot, teamsEnabled }: {
  accountsEnabled: boolean
  /** A refused sign-in's slot (`null` is the original cookie); omitted hides none. */
  hiddenSlot?: string | null
  teamsEnabled: boolean
}): ReactNode => {
  const { t } = useTranslation('auth')
  const teams = useLandingTeams({ enabled: teamsEnabled })
  const accounts = useSignedInAccounts({ enabled: accountsEnabled })

  const listedTeams = teamsEnabled ? teams.data ?? [] : []
  if (listedTeams.length > 0) {
    return (
      <div className="signin-aside-inner">
        <h2 className="signin-aside-title">{t('teams.title')}</h2>
        <SignedInTeamsList
          copy={{
            addressUnavailable: t('teams.addressUnavailable'),
            current: t('teams.current'),
            noAddressTitle: t('teams.noAddressTitle'),
          }}
          teams={listedTeams}
        />
      </div>
    )
  }

  // The accounts answer first; waiting for the teams keeps one list from
  // appearing and then being replaced by the other.
  if (teamsEnabled && teams.isLoading) return null
  const listedAccounts = accountsEnabled
    ? (accounts.data ?? []).filter((account) => hiddenSlot === undefined || account.slot !== hiddenSlot)
    : []
  if (listedAccounts.length === 0) return null
  return <SignedInAccountsChooser accounts={listedAccounts} onStale={() => void accounts.refetch()} />
}
