import { useMemo, type PropsWithChildren } from 'react'
import { ApiClientProvider as CoreApiClientProvider, useApiClient } from '@nessie/client-core'
import { createApiClient, renewExpiredBearer } from '../lib/api-client'
import { useTeamContentContext } from './useTeamContentContext'
import { useAuthSession } from './AuthSessionProvider'

export const ApiClientProvider = ({ children }: PropsWithChildren) => {
  const { admission, refreshAccessToken, sessionMode, token } = useAuthSession()
  const context = useTeamContentContext()
  const delegate = useMemo(
    () => {
      void context
      const renew = () => refreshAccessToken({ mode: sessionMode, token })
      return createApiClient(token, renew, admission, renewExpiredBearer(sessionMode, renew))
    },
    [admission, context, refreshAccessToken, sessionMode, token],
  )
  // A retired generation keeps its holder and fenced delegate. An old effect
  // must never borrow the next team's client merely because its facade is stable.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Only a new generation replaces this credential holder.
  const current = useMemo(() => ({ current: delegate }), [context])
  current.current = delegate
  // Select the fenced delegate when a call starts. Its continuation retains
  // that generation even if a team or credential changes while it is pending.
  const client = useMemo<typeof delegate>(() => ({
    get: (...args) => current.current.get(...args),
    getPage: (...args) => current.current.getPage(...args),
    postPage: (...args) => current.current.postPage(...args),
    post: (...args) => current.current.post(...args),
    patch: (...args) => current.current.patch(...args),
    put: (...args) => current.current.put(...args),
    delete: (...args) => current.current.delete(...args),
  }), [current])

  return <CoreApiClientProvider client={client}>{children}</CoreApiClientProvider>
}

export { useApiClient }
