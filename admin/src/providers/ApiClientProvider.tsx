import { useQueryClient } from '@tanstack/react-query'
import { completePendingBrowserConnections } from '../lib/outbound-oauth'
import { useEffect, useMemo, type PropsWithChildren } from 'react'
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

  const queryClient = useQueryClient()
  useEffect(() => {
    let disposed = false
    let pending = false
    let nextAttemptAt = 0
    const complete = async () => {
      if (disposed || pending || !context.key || Date.now() < nextAttemptAt) return
      pending = true
      nextAttemptAt = Date.now() + 2000
      try {
        if (await completePendingBrowserConnections(client.post) && !disposed) {
          // Apps, mail and imports already read status from authenticated queries.
          await queryClient.invalidateQueries()
        }
      } catch { /* A retired account/team generation cannot complete its old flow. */ }
      finally { pending = false }
    }
    const onReturn = () => { void complete() }
    onReturn()
    const timer = window.setInterval(onReturn, 2000)
    window.addEventListener('focus', onReturn)
    return () => { disposed = true; window.clearInterval(timer); window.removeEventListener('focus', onReturn) }
  }, [client, context, queryClient])

  return <CoreApiClientProvider client={client}>{children}</CoreApiClientProvider>
}

export { useApiClient }
