import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { useCallback, useState } from 'react'

import { ApiClientError } from '@nessie/client-core'
import { useStartCommsMetaConnect } from '../../../facades/comms/meta'
import { isReactNativeWebView } from '../../../lib/native-shell'
import { assignExternalAuthorizationUrl, openExternalAuthorizationUrl } from '../../../lib/open-external-url'

export const META_CONNECT_PATH = '/comms/accounts/connect'

export const metaConnectPath = (sessionId: string): string =>
  `${META_CONNECT_PATH}?session=${encodeURIComponent(sessionId)}`

export type MetaConnectStartError = 'not_configured' | 'failed'

/** Both mean this server cannot send anyone to Facebook until its operator finishes setting it up. */
const NOT_CONFIGURED_CODES = new Set(['META_NOT_CONFIGURED', 'PUBLIC_ORIGIN_NOT_CONFIGURED'])

/**
 * Sends the person to Facebook to choose their Pages — the one start behind
 * Add channel, Reconnect, Try again and Start again.
 *
 * A browser leaves for Facebook's own page, which returns to Nessie's callback
 * and from there to the connect screen. The native shell must keep its
 * WebView on Nessie, so it hands the sign-in to the system browser and pushes
 * the connect screen at once, where the attempt waits until Facebook answers.
 */
export const useMetaConnectFlow = () => {
  const start = useStartCommsMetaConnect()
  const navigate = useOpenRoute()
  const [leaving, setLeaving] = useState(false)
  const [error, setError] = useState<MetaConnectStartError | null>(null)
  const busy = start.isPending || leaving
  const { mutateAsync } = start

  const begin = useCallback(async () => {
    if (busy) return
    setError(null)
    try {
      const { authorizeUrl, sessionId } = await mutateAsync()
      if (isReactNativeWebView()) {
        await openExternalAuthorizationUrl(authorizeUrl)
        void navigate(metaConnectPath(sessionId))
        return
      }
      // The page is about to unload; the control stays busy until it does.
      setLeaving(true)
      assignExternalAuthorizationUrl(authorizeUrl)
    } catch (cause) {
      setError(cause instanceof ApiClientError && NOT_CONFIGURED_CODES.has(cause.code ?? '')
        ? 'not_configured' : 'failed')
    }
  }, [busy, mutateAsync, navigate])

  return { begin, busy, error }
}
