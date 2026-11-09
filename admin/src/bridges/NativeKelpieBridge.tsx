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
  NATIVE_KELPIE_OPEN_EVENT, NATIVE_KELPIE_REQUEST_EVENT, nativeKelpieNonce, nativeKelpieSupportsLocalBrowser,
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
  const subject = auth.me?.auth.uoaSubject
  const scope = JSON.stringify([person, subject, auth.me?.context.organizationId, auth.me?.context.teamId])
  const reportSignOutFailure = () => notifyMutationError(t('signOutFailed'))
  const current = useRef({ api, auth, navigate, openRoute, reportSignOutFailure, person, subject, scope })
  current.current = { api, auth, navigate, openRoute, reportSignOutFailure, person, subject, scope }
  const opened = useRef<{ session: string; scope: string; local: boolean;
    subject?: string; installationId?: string } | null>(null)

  useEffect(() => {
    opened.current = null
    retireNativeKelpie()
    return () => { opened.current = null; retireNativeKelpie() }
  }, [person, subject])

  useEffect(() => {
    const previous = opened.current
    const nonce = nativeKelpieNonce()
    if (!previous?.local || previous.scope === scope || !nonce) return
    opened.current = { ...previous, scope }
    void sendNativeKelpie({ type: 'nessie:kelpie', protocolVersion: 1, action: 'deauthorize',
      nonce, requestId: crypto.randomUUID() }).catch(() => undefined)
  }, [scope])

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
    const publish = async (action: 'open' | 'session' | 'authorize', value: KelpieHostSession, captured: string,
      requestId?: string): Promise<void> => {
      if (captured !== current.current.scope) throw new Error('Nessie session changed')
      const local = opened.current?.local === true ? opened.current : null
      if (local && local.subject !== value.subject) throw new Error('Nessie session changed')
      const presentation = local ?? { session: value.session, scope: captured, local: false }
      opened.current = presentation
      try { await publishNativeKelpieGrant(action, value, requestId) } catch (error) {
        if (!local && opened.current === presentation) { opened.current = null; retireNativeKelpie() }
        throw error
      }
    }
    const open = (event: Event): void => {
      const detail = (event as CustomEvent<{ requireConnection?: boolean;
        complete?: (error?: unknown, installationId?: string) => void }>).detail
      const complete = detail?.complete
      if (!nativeKelpieNonce() || typeof complete !== 'function') return
      event.preventDefault()
      const captured = current.current.scope
      void (async () => {
        const subject = current.current.subject
        const nonce = nativeKelpieNonce()
        if (subject && nonce && nativeKelpieSupportsLocalBrowser()) {
          const existing = opened.current
          const local = existing?.local && existing.scope === captured && existing.subject === subject ? existing : {
            scope: captured, local: true, subject, session: (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', ''),
          }
          opened.current = local
          try {
            await sendNativeKelpie({ type: 'nessie:kelpie', protocolVersion: 1, action: 'openLocal', nonce,
              requestId: crypto.randomUUID(), profile: { subject, session: local.session } })
          } catch (error) {
            if (opened.current === local) { opened.current = null; retireNativeKelpie() }
            throw error
          }
          // Local use never waits for public services. Only verified grants enable agent control.
          const connection = grant().then(value => {
            if (opened.current !== local) return
            return publish('authorize', value, captured)
          }).catch(error => {
            if (opened.current !== local || current.current.scope !== captured) throw error
            void sendNativeKelpie({ type: 'nessie:kelpie', protocolVersion: 1, action: 'deauthorize', nonce,
              requestId: crypto.randomUUID() }).catch(() => undefined)
            throw error
          })
          if (detail?.requireConnection) await connection
          else void connection.catch(() => undefined)
        } else {
          const value = await grant()
          await publish('open', value, captured)
        }
        if (captured !== current.current.scope) { retireScope(captured); throw new Error('Nessie session changed') }
        return opened.current?.installationId
      })().then(installationId => complete(undefined, installationId), complete)
    }
    const request = (event: Event): void => {
      const parsed = NativeKelpieHostRequestSchema.safeParse((event as CustomEvent).detail)
      if (!parsed.success || parsed.data.nonce !== nativeKelpieNonce()
        || parsed.data.session !== opened.current?.session) return
      const message = parsed.data
      const requested = opened.current
      if (message.action === 'connection') {
        if (requested) requested.installationId = message.installationId
        return
      }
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
