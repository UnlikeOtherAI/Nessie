import { useMemo, type PropsWithChildren } from 'react'
import { ApiClientProvider as CoreApiClientProvider, useApiClient } from '@nessie/client-core'
import { createApiClient } from '../lib/api-client'
import { useTeamContentContext } from './useTeamContentContext'
import { useAuthSession } from './AuthSessionProvider'

export const ApiClientProvider = ({ children }: PropsWithChildren) => {
  const { recoverAdmission, refreshAccessToken, sessionMode, token } = useAuthSession()
  const context = useTeamContentContext()
  const client = useMemo(
    () => {
      void context
      return createApiClient(
        token,
        () => refreshAccessToken({ mode: sessionMode, token }),
        recoverAdmission,
      )
    },
    [context, recoverAdmission, refreshAccessToken, sessionMode, token],
  )

  return <CoreApiClientProvider client={client}>{children}</CoreApiClientProvider>
}

export { useApiClient }
