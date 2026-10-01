import type { PrismaClient } from '@prisma/client'
import { SignedInAccountSchema, type SignedInAccount } from '@nessie/schemas'

import type { PresentedRefreshCookie } from '../lib/refresh-cookie.js'
import { readPresentedSignIn, type PresentedSignInDependencies } from './signed-in-scope.js'

export type SignedInAccountsRead = {
  accounts: SignedInAccount[]
  endedSlots: string[]
}

/** The browser's presented cookies admit only their own original sign-ins. */
export const readSignedInAccounts = async (
  prisma: PrismaClient,
  presented: readonly PresentedRefreshCookie[],
  dependencies: PresentedSignInDependencies,
): Promise<SignedInAccountsRead> => {
  const accounts: SignedInAccount[] = []
  const rechecks: Array<() => Promise<void>> = []
  for (const cookie of presented) {
    const current = await readPresentedSignIn(prisma, cookie.rawToken, dependencies)
    if (!current) continue
    rechecks.push(current.recheck)
    accounts.push(SignedInAccountSchema.parse({ slot: cookie.slot, user: current.user, auth: current.auth,
      context: current.source.context, ...(current.source.kind === 'uoa'
        ? { uoaTeams: current.source.uoaTeams } : { memberships: current.source.memberships }),
    }))
  }
  for (const recheck of rechecks) await recheck()
  // A failed predecessor is not proof its family ended. No unrelated live
  // cookie slot is cleared without a fixed ended-family projection.
  return { accounts, endedSlots: [] }
}
