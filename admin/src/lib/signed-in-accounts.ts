import { MAX_SIGNED_IN_ACCOUNTS, type MeResponse, type SignedInAccount } from '@nessie/schemas'

/**
 * The accounts signed in on this device other than the one the session is,
 * each person once: the list can hold the same person twice for the moment
 * between a second sign-in and the retirement of the first.
 */
export const otherSignedInAccounts = (
  accounts: readonly SignedInAccount[] | undefined,
  me: MeResponse | null,
): SignedInAccount[] => {
  const seen = new Set(me ? [me.user.id] : [])
  return (accounts ?? []).filter((account) => {
    if (seen.has(account.user.id)) return false
    seen.add(account.user.id)
    return true
  })
}

/** Whether this device has room for one more sign-in. */
export const canAddSignedInAccount = (
  accounts: readonly SignedInAccount[] | undefined,
  me: MeResponse | null,
): boolean => otherSignedInAccounts(accounts, me).length + 1 < MAX_SIGNED_IN_ACCOUNTS
