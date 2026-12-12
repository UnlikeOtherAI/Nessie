import { useQuery } from '@tanstack/react-query'
import type { SignedInAccount } from '@nessie/schemas'

import { useAuthSession } from '../../providers/AuthSessionProvider'
import { authKeys } from './keys'

/**
 * Every account this device is signed into (`GET /api/v1/identity/auth/accounts`),
 * minus any signed out here (providers/useAccountSessions.ts). Read by the
 * account menu, the team switcher and the sign-in screen; a session change
 * clears the query cache, so the list is re-read for whoever is current.
 */
export const useSignedInAccounts = ({ enabled = true }: { enabled?: boolean } = {}) => {
  const { listSignedInAccounts } = useAuthSession()
  return useQuery<SignedInAccount[]>({
    queryKey: authKeys.signedInAccounts,
    queryFn: listSignedInAccounts,
    enabled,
    staleTime: 30_000,
  })
}
