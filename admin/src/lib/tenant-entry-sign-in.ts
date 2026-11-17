import type { AuthProviderDescriptor } from '@nessie/client-core'

import { startExternalSignIn } from './external-auth'
import { currentTeamPath } from './team-path'
import { isNativeShell } from './tenant-navigation'
import type { SignInTheme } from './theme-storage'

/**
 * The one provider a tenant's own address can open without asking: the only
 * sign-in this deployment offers, when it is UOA and it offers to finish on a
 * team's address. Several providers are a choice the shared entry presents,
 * and a native shell signs in through its own callback.
 */
export const tenantEntryProvider = (
  providers: readonly AuthProviderDescriptor[],
): (AuthProviderDescriptor & { teamSignIn: NonNullable<AuthProviderDescriptor['teamSignIn']> }) | null => {
  const offered = providers.filter((provider) => provider.enabled && provider.type !== 'local-bootstrap')
  const [provider] = offered
  if (isNativeShell() || offered.length !== 1 || provider?.type !== 'uoa' || !provider.teamSignIn) return null
  return { ...provider, teamSignIn: provider.teamSignIn }
}

/**
 * Start a signed-out person's sign-in from the tenant address they are on
 * (docs/standards/team-hosts.md, "Sign-in starts on the address a person
 * opened"). The provider is told which organisation the address belongs to and
 * which team its path names, so somebody who belongs to that team is taken
 * into it without being asked to choose, and its code comes back to that
 * team's address.
 *
 * Only for a browser that holds no signed-in account. One that does is handed
 * to the shared entry instead, which carries that sign-in over to this
 * address or lists what is signed in here: a second sign-in by the same
 * person ends the first (providers/useAccountSessions.ts), and with it every
 * other team address open in this browser.
 *
 * False when this address does not start it, with nothing launched: the
 * caller hands the visitor to the shared entry, which always can.
 */
export const startTenantEntrySignIn = async (input: {
  organizationId: string
  providers: readonly AuthProviderDescriptor[]
  /** How many accounts this browser is already signed into. */
  signedInAccounts: number
  theme: SignInTheme
}): Promise<boolean> => {
  const provider = tenantEntryProvider(input.providers)
  if (!provider || input.signedInAccounts > 0) return false
  const team = currentTeamPath().slice(1)
  await startExternalSignIn(provider.providerId, input.theme, {
    teamSignIn: provider.teamSignIn,
    tenantEntry: { organizationId: input.organizationId, ...(team ? { teamHint: team } : {}) },
  })
  return true
}
