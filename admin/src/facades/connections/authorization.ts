import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

import { isNativeAppForegroundEvent, NATIVE_APP_FOREGROUND_EVENT } from '../../lib/native-app-foreground'
import { openExternalAuthorizationUrl } from '../../lib/open-external-url'
import { accountKeys } from '../accounts/keys'
import { useStartCommsConnection, type StartCommsConnectionInput } from './hooks'
import { commsKeys } from './keys'

/** Keep native consent outside the persistent WebView and read the provider's grant on return. */
export const useAuthorizeCommsConnection = () => {
  const context = useRef(readTeamContentContext()).current
  const start = useStartCommsConnection()
  const queryClient = useQueryClient()
  const externalAuthorizationStarted = useRef(false)
  const [opening, setOpening] = useState(false)

  useEffect(() => {
    const refresh = () => {
      if (!isCurrentTeamContent(context) || !externalAuthorizationStarted.current) return
      void queryClient.invalidateQueries({ queryKey: commsKeys.connections })
      void queryClient.invalidateQueries({ queryKey: accountKeys.all })
    }
    const onReturn = () => {
      if (document.visibilityState !== 'hidden') refresh()
    }
    const onNativeReturn = (event: Event) => {
      if (isNativeAppForegroundEvent(event)) refresh()
    }
    window.addEventListener('focus', onReturn)
    document.addEventListener('visibilitychange', onReturn)
    window.addEventListener(NATIVE_APP_FOREGROUND_EVENT, onNativeReturn)
    return () => {
      window.removeEventListener('focus', onReturn)
      document.removeEventListener('visibilitychange', onReturn)
      window.removeEventListener(NATIVE_APP_FOREGROUND_EVENT, onNativeReturn)
    }
  }, [context, queryClient])

  const authorize = async (input: StartCommsConnectionInput): Promise<void> => {
    setOpening(true)
    try {
      const { authorizeUrl } = await start.mutateAsync(input)
      if (!isCurrentTeamContent(context)) return
      const destination = await openExternalAuthorizationUrl(authorizeUrl)
      if (!isCurrentTeamContent(context)) return
      if (destination === 'browser') {
        window.location.assign(authorizeUrl)
      } else {
        // Foregrounding is not proof of consent: always re-read the server,
        // including later returns if the callback had not finished on the first.
        externalAuthorizationStarted.current = true
      }
    } finally {
      setOpening(false)
    }
  }

  return { authorize, isPending: start.isPending || opening }
}
