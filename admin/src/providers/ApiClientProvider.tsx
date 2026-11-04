import { useMemo, type PropsWithChildren } from 'react'
import { ApiClientProvider as CoreApiClientProvider, useApiClient } from '@nessie/client-core'
import { createApiClient, renewExpiredBearer } from '../lib/api-client'
import { useTeamContentContext } from './useTeamContentContext'
import { useAuthSession } from './AuthSessionProvider'

export const ApiClientProvider = ({ children }: PropsWithChildren) => {
  const { admission, refreshAccessToken, sessionMode, token } = useAuthSession()
  const context = useTeamContentContext()
  const client = useMemo(
    () => {
      void context
      const renew = () => refreshAccessToken({ mode: sessionMode, token })
      return createApiClient(token, renew, admission, renewExpiredBearer(sessionMode, renew))
    },
    [admission, context, refreshAccessToken, sessionMode, token],
  )

  return <CoreApiClientProvider client={client}>{children}</CoreApiClientProvider>
}

export { useApiClient }
