import { useTranslation } from 'react-i18next'
import { notifyMutationError } from '../providers/ToastProvider'
import { usePersonalSettingsPath } from '../navigation/usePersonalSettingsPath'
import { useEffect, useRef } from 'react'
import { ApiClientError } from '@nessie/client-core'
import { KelpieHostSessionSchema, NativeKelpieHostRequestSchema, type KelpieHostSession } from '@nessie/schemas'
import { useApiClient } from '../providers/ApiClientProvider'
import { useAuthSession } from '../providers/AuthSessionProvider'
import { useOpenRoute } from '../navigation/useOpenRoute'
import {
  NATIVE_KELPIE_OPEN_EVENT, NATIVE_KELPIE_REQUEST_EVENT, nativeKelpieNonce,
  publishNativeKelpieGrant, retireNativeKelpie, sendNativeKelpie,
} from '../lib/native-kelpie'

/** Only the main Nessie document supplies UOA grants; browser pages receive no bridge. */
export const NativeKelpieBridge = () => {
  const { t } = useTranslation('kelpie')
  const api = useApiClient()
  const auth = useAuthSession()
  const openRoute = useOpenRoute()
  const settingsPath = usePersonalSettingsPath()
  const navigate = () => openRoute(settingsPath('/settings/accounts'))
  const person = auth.me ? JSON.stringify([auth.me.user.id, auth.readCurrentAccountSlot()]) : null
  const scope = JSON.stringify([person, auth.me?.context.organizationId, auth.me?.context.teamId])
  const reportSignOutFailure = () => notifyMutationError(t('signOutFailed'))
  const current = useRef({ api, auth, navigate, openRoute, reportSignOutFailure, person, scope })
  current.current = { api, auth, navigate, openRoute, reportSignOutFailure, person, scope }
  const opened = useRef<{ grant: KelpieHostSession; scope: string } | null>(null)

  useEffect(() => {
    opened.current = null
    retireNativeKelpie()
    return () => { opened.current = null; retireNativeKelpie() }
  }, [person])

  useEffect(() => {
    const grant = async (): Promise<KelpieHostSession> => {
      const captured = current.current.scope
      if (!current.current.person) throw new Error('Nessie sign-in required')
      const value = await current.current.api.post('/api/kelpie/session', {}, undefined, KelpieHostSessionSchema)
      if (captured !== current.current.scope) throw new Error('Nessie session changed')
      return value
    }
    const retireScope = (captured: string): void => {
      if (opened.current?.scope !== captured) return
      opened.current = null
      retireNativeKelpie()
    }
    const publish = async (action: 'open' | 'session', value: KelpieHostSession, captured: string,
      requestId?: string): Promise<void> => {
      if (captured !== current.current.scope) throw new Error('Nessie session changed')
      const presentation = { grant: value, scope: captured }
      opened.current = presentation
      try { await publishNativeKelpieGrant(action, value, requestId) } catch (error) {
        if (opened.current === presentation) { opened.current = null; retireNativeKelpie() }
        throw error
      }
    }
    const open = (event: Event): void => {
      const complete = (event as CustomEvent<{ complete?: (error?: unknown) => void }>).detail?.complete
      if (!nativeKelpieNonce() || typeof complete !== 'function') return
      event.preventDefault()
      const captured = current.current.scope
      void (async () => {
        const value = await grant()
        await publish('open', value, captured)
        if (captured !== current.current.scope) { retireScope(captured); throw new Error('Nessie session changed') }
      })().then(() => complete(), complete)
    }
    const request = (event: Event): void => {
      const parsed = NativeKelpieHostRequestSchema.safeParse((event as CustomEvent).detail)
      if (!parsed.success || parsed.data.nonce !== nativeKelpieNonce()
        || parsed.data.session !== opened.current?.grant.session) return
      const message = parsed.data
      const requested = opened.current
      if (message.action === 'signIn') {
        current.current.navigate()
        return
      }
      if (message.action === 'signOut') {
        const captured = current.current.scope
        opened.current = null
        retireNativeKelpie()
        current.current.navigate()
        void current.current.auth.logout().then(outcome => {
          current.current.openRoute(outcome === 'switched' ? '/channels' : '/login', { replace: true })
        }, () => {
          if (captured === current.current.scope) current.current.reportSignOutFailure()
        })
        return
      }
      const captured = current.current.scope
      void (async () => {
        try {
          const value = await grant()
          await publish('session', value, captured, message.requestId)
          if (captured !== current.current.scope) { retireScope(captured); return }
        } catch (error) {
          if (captured !== current.current.scope || opened.current !== requested) return
          const nonce = nativeKelpieNonce()
          if (nonce) await sendNativeKelpie({ type: 'nessie:kelpie', protocolVersion: 1, action: 'reject',
            nonce, requestId: message.requestId, status: error instanceof ApiClientError ? error.status : 503 })
        }
      })().catch(() => undefined)
    }
    const retire = (): void => { opened.current = null; retireNativeKelpie() }
    window.addEventListener(NATIVE_KELPIE_OPEN_EVENT, open)
    window.addEventListener(NATIVE_KELPIE_REQUEST_EVENT, request)
    window.addEventListener('pagehide', retire)
    return () => {
      window.removeEventListener(NATIVE_KELPIE_OPEN_EVENT, open)
      window.removeEventListener(NATIVE_KELPIE_REQUEST_EVENT, request)
      window.removeEventListener('pagehide', retire)
      retire()
    }
  }, [])
  return null
}
