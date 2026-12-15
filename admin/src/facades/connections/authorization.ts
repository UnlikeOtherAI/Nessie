import { isCurrentTeamContent, readTeamContentContext } from '../../lib/team-content-context'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { nativeConsentCallbackUrl } from '@nessie/schemas/team-interface'

import { subscribeToAppForeground } from '../../lib/native-app-foreground'
import { openExternalAuthorizationUrl } from '../../lib/open-external-url'
import { nativeConsentApp, nativeConsentTransport, rememberNativeConsent } from '../../lib/native-consent-return'
import { isReactNativeWebView } from '../../lib/native-shell'
import { appRoutePath } from '../../lib/team-path'
import { accountKeys } from '../accounts/keys'
import { useStartCommsConnection, type StartCommsConnectionInput } from './hooks'
import { commsKeys } from './keys'

/** Keep native consent outside the persistent WebView and read the provider's grant on return. */
export const useAuthorizeCommsConnection = () => {
  const context = useRef(readTeamContentContext()).current
  const location = useLocation()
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
    return subscribeToAppForeground(refresh)
  }, [context, queryClient])

  const authorize = async (input: StartCommsConnectionInput): Promise<void> => {
    setOpening(true)
    try {
      const transport = nativeConsentTransport()
      const state = transport ? crypto.randomUUID() : null
      const path = input.returnTo ? (() => {
        const url = new URL(input.returnTo)
        return url.origin === window.location.origin ? appRoutePath(`${url.pathname}${url.search}`) : null
      })() : null
      const origin = location.state as { consentReturnPath?: unknown } | null
      const nativeReturn = transport && state && rememberNativeConsent(
        state, input.provider, path ?? `${location.pathname}${location.search}${location.hash}`, origin?.consentReturnPath,
      ) ? { app: nativeConsentApp(), transport, state } : undefined
      const inMobileShell = isReactNativeWebView()
      const body = {
        ...input,
        ...(nativeReturn && inMobileShell ? { returnTo: undefined } : {}),
        nativeReturn,
      }
      const { authorizeUrl } = await start.mutateAsync(body)
      if (!isCurrentTeamContent(context)) return
      if (nativeReturn && inMobileShell) {
        const native = window as Window & { ReactNativeWebView?: { postMessage: (message: string) => void } }
        native.ReactNativeWebView?.postMessage(JSON.stringify({
          type: 'nessie:external-auth',
          url: authorizeUrl,
          callbackUrl: nativeConsentCallbackUrl(nativeReturn.app),
          state: nativeReturn.state,
        }))
        return
      }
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
