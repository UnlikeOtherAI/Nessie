import { MAX_SIGNED_IN_ACCOUNTS, type MeResponse, type SignedInAccount } from '@nessie/schemas'

/** Explicit sign-in, even when this origin already holds another team's session. */
export const ADD_ACCOUNT_LOGIN_PATH = '/login?intent=add-account'

/**
 * Each person once. One person can be signed in more than once on a device:
 * signing in again never ends the sign-in other tabs are using
 * (providers/useAccountSessions.ts), so the list can hold them twice until
 * the older one ends or they sign out.
 */
const onePerPerson = (accounts: readonly SignedInAccount[], seen: Set<string>): SignedInAccount[] =>
  accounts.filter((account) => {
    if (seen.has(account.user.id)) return false
    seen.add(account.user.id)
    return true
  })

/** The accounts signed in on this device, each person once. */
export const distinctSignedInAccounts = (accounts: readonly SignedInAccount[] | undefined): SignedInAccount[] =>
  onePerPerson(accounts ?? [], new Set())

/** The accounts signed in on this device other than the one the session is, each person once. */
export const otherSignedInAccounts = (
  accounts: readonly SignedInAccount[] | undefined,
  me: MeResponse | null,
): SignedInAccount[] => onePerPerson(accounts ?? [], new Set(me ? [me.user.id] : []))

/**
 * The accounts signed in on this device that belong to an organisation, each
 * person once: the ones a tenant's own address can be opened as. Read from
 * each sign-in's own UOA directory, so it names nothing the browser's cookies
 * do not already prove.
 */
export const signedInAccountsOf = (
  accounts: readonly SignedInAccount[] | undefined,
  externalOrganizationId: string,
): SignedInAccount[] => distinctSignedInAccounts((accounts ?? []).filter((account) =>
  account.uoaTeams?.some((team) => team.organizationId === externalOrganizationId)))

/** Whether this device has room for one more sign-in. */
export const canAddSignedInAccount = (
  accounts: readonly SignedInAccount[] | undefined,
  me: MeResponse | null,
): boolean => otherSignedInAccounts(accounts, me).length + 1 < MAX_SIGNED_IN_ACCOUNTS
