import { useEffect, useMemo } from 'react'
import { useApiClient } from '../providers/ApiClientProvider'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { useTeamContentContext } from '../providers/useTeamContentContext'
import { isCurrentTeamContent } from '../lib/team-content-context'
import { captureNativePushCleanup } from '../lib/native-push-cleanup'
import { registerNativePush } from '../lib/native-push-ownership'
import {
  NATIVE_PUSH_TOKEN_EVENT, NATIVE_PUSH_UNREGISTER_EVENT, readNativePushRegistration, shouldRegisterNativePush,
} from '../lib/native-push-registration'
import { isReactNativeWebView } from '../lib/native-shell'
import type { ApiClient } from '../lib/api-client'

/** Registration and terminal cleanup share one captured content-generation owner. */
export const useNativePushRegistration = (): void => {
  const apiClient = useApiClient()
  const { sessionMode, token } = useAuthSession()
  const content = useTeamContentContext()
  // A team switch must not forget the installation token while waiting for
  // the shell to repost it. Server deletion still checks the captured actor.
  const installation = useMemo(() => ({ tokens: new Set<string>(), pending: new Set<Promise<void>>() }), [])
  const owner = useMemo(() => ({
    content,
    stopping: false,
    ...installation,
    registered: new Map<string, ApiClient>(),
  }), [content, installation])

  useEffect(() => {
    if (!token || !owner.content.key || !shouldRegisterNativePush(isReactNativeWebView(), sessionMode)) return
    const register = (event: Event): void => {
      const registration = readNativePushRegistration(event)
      if (!registration || owner.stopping || !isCurrentTeamContent(owner.content)
        || owner.registered.get(registration.token) === apiClient) return
      owner.tokens.add(registration.token)
      const request = registerNativePush(apiClient, registration).then(() => {
        if (!owner.stopping && isCurrentTeamContent(owner.content)) owner.registered.set(registration.token, apiClient)
      }).catch(() => undefined)
      owner.pending.add(request)
      void request.finally(() => owner.pending.delete(request))
    }
    const unregister = (event: Event): void => {
      const complete = (event as CustomEvent<{ complete?: unknown }>).detail?.complete
      // Capture the bearer, registration identities and pending writes before
      // terminate synchronously retires the presentation/API-client generation.
      const remove = captureNativePushCleanup(token)
      owner.stopping = true
      const tokens = [...owner.tokens]
      const pending = [...owner.pending]
      owner.registered.clear()
      void Promise.all(pending).then(() => Promise.all(tokens.map(remove)))
        .catch(() => undefined)
        .finally(() => { if (typeof complete === 'function') complete() })
    }
    window.addEventListener(NATIVE_PUSH_TOKEN_EVENT, register)
    window.addEventListener(NATIVE_PUSH_UNREGISTER_EVENT, unregister)
    ;(window as Window & { ReactNativeWebView?: { postMessage: (data: string) => void } })
      .ReactNativeWebView?.postMessage(JSON.stringify({ type: 'nessie:request-push-registration' }))
    return () => {
      window.removeEventListener(NATIVE_PUSH_TOKEN_EVENT, register)
      window.removeEventListener(NATIVE_PUSH_UNREGISTER_EVENT, unregister)
    }
  }, [apiClient, owner, sessionMode, token])
}
