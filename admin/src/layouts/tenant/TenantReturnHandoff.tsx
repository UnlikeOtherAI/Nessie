import { useEffect, useRef, useState, type PropsWithChildren } from 'react'
import { useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

import { createApiClient } from '@nessie/client-core'
import { getBaseUrl, createApiClient as createSessionClient } from '../../lib/api-client'
import { useTheme } from '../../providers/ThemeProvider'
import { startExternalSignIn } from '../../lib/external-auth'
import { hasWebExternalAuthCallback } from '../../lib/external-auth-callback'
import { classifyTeamSwitchFailure } from '../../lib/team-switch-recovery'
import { tenantTeamSwitchNeeded } from './tenant-team-switch'
import type { TenantTeam } from '../../facades/team/tenant-host'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import {
  forgetTenantReturn,
  parseTenantReturn,
  readTenantReturn,
  rememberTenantReturn,
  TENANT_RETURN_PARAM,
} from '../../lib/tenant-return'
import { isNativeShell, tenantReturnDestination } from '../../lib/tenant-navigation'
import { prepareTenantDocumentNavigation, readIncomingTenantSession } from '../../lib/tenant-session-handoff'
import { teamPathSegment, tenantTeamQuery } from '../../lib/team-path'

/**
 * The two ends of the tenant sign-in round trip. Holds the shared entry until
 * an incoming return has been validated, so its active-team redirect cannot race it.
 *
 * It sits in the root route so every callback and route transition is observed.
 * Sign-in does not finish on one screen:
 * the provider comes back to `/login`, which forwards to `/login/completing`,
 * and a session can also arrive from a desktop or mobile import. Putting the
 * handoff on any one of those screens would work for one path and quietly not
 * for the others. A callback must finish before the restored source session
 * can start another team switch or leave for the tenant.
 *
 * **Arriving** — a `?return=` on any URL is checked for shape and then against
 * `/api/hosts/resolve`, which answers only for real tenants of this
 * deployment, and only then kept. It is deliberately NOT stripped from the
 * address bar here: the router owns the address, and a
 * bare `history.replaceState` would leave the navigation ledger holding a
 * location it never saw. Leaving it costs nothing — reading it again is
 * idempotent, a rejected one stays rejected, and the OAuth round trip replaces
 * the query with the provider's own regardless.
 *
 * **Leaving** — once the session is authenticated, a kept address is consumed
 * once and navigated to. `window.location.assign` rather than the router,
 * because this is a different origin.
 */
export const TenantReturnHandoff = ({ children }: PropsWithChildren) => {
  const location = useLocation()
  const { signInTheme } = useTheme()
  const { me, readCurrentToken, sessionState, switchUoaTeam } = useAuthSession()
  const [arrivingWithSession] = useState(() => Boolean(readIncomingTenantSession(window.location.href)))
  const [validatedReturn, setValidatedReturn] = useState(readTenantReturn)
  const [checkedReturn, setCheckedReturn] = useState<string | null>(null)
  const leaving = useRef(false)
  const [failed, setFailed] = useState(false)
  const { t } = useTranslation('shell')
  const parameters = new URLSearchParams(location.search)
  const candidate = parameters.get('intent') === 'add-account' ? null
    : parseTenantReturn(parameters.get(TENANT_RETURN_PARAM), window.location.origin)?.href ?? null
  const checkingReturn = Boolean(candidate && checkedReturn !== candidate)

  useEffect(() => {
    const parameters = new URLSearchParams(location.search)
    if (parameters.get('intent') === 'add-account') {
      forgetTenantReturn()
      setValidatedReturn(null)
      return undefined
    }
    const raw = parameters.get(TENANT_RETURN_PARAM)
    if (raw === null) return undefined

    const address = parseTenantReturn(raw, window.location.origin)
    if (!address) return undefined

    let abandoned = false
    void createApiClient({ baseUrl: getBaseUrl(), token: null })
      .get<{ kind: string | null }>(
        `/api/hosts/resolve?host=${encodeURIComponent(address.hostname)}`,
      )
      .then((answer) => {
        // A hostname this deployment does not serve is simply dropped. It is
        // not an error worth showing anybody — they still get signed in.
        if (abandoned || !answer?.kind) return
        rememberTenantReturn(address.href)
        setValidatedReturn(address.href)
      })
      .catch(() => { if (!abandoned) setFailed(true) })
      .finally(() => { if (!abandoned) setCheckedReturn(address.href) })

    return () => {
      abandoned = true
    }
  }, [location.search])

  useEffect(() => {
    if (sessionState !== 'authenticated') return
    if (checkingReturn) return
    if (new URLSearchParams(location.search).get('intent') === 'add-account') return
    if (hasWebExternalAuthCallback(location.search)) return
    if (leaving.current) return
    const stored = readTenantReturn()
    if (!stored) return
    // Re-check the shape at the moment of use. Nothing cross-origin can write
    // this key, so the stored value is only as suspect as this origin itself —
    // but the check costs nothing and removes the assumption that whatever put
    // it there validated it.
    //
    // A native shell drops it instead of following: its bridge works only on
    // the canonical origin it is already on (lib/tenant-navigation.ts).
    const target = tenantReturnDestination({
      inNativeShell: isNativeShell(),
      target: parseTenantReturn(stored, window.location.origin)?.href ?? null,
    })
    // Keep the return through interactive authorization, then consume it
    // immediately before leaving with the target session.
    if (!target) { forgetTenantReturn(); return }
    leaving.current = true
    void (async () => {
      // Resolve membership and enter the target on the registered OAuth
      // origin. A tenant cannot complete an interactive UOA callback itself.
      const address = new URL(target)
      const { team } = await createSessionClient(readCurrentToken()).get<{ team: TenantTeam | null }>(
        tenantTeamQuery(address.hostname, teamPathSegment(address.pathname)),
      )
      if (team && tenantTeamSwitchNeeded(me, team)) {
        try {
          await switchUoaTeam({ organizationId: team.externalOrgId, teamId: team.externalTeamId })
        } catch (error) {
          if (classifyTeamSwitchFailure(error) !== 'reauthorize' || !me?.auth.providerId) throw error
          await startExternalSignIn(me.auth.providerId, signInTheme, {
            targetTeam: { organizationId: team.externalOrgId, teamId: team.externalTeamId },
            teamHint: team.externalTeamId,
            returnPath: '/channels',
          })
          return null
        }
      }
      const destination = await prepareTenantDocumentNavigation(target, readCurrentToken())
      forgetTenantReturn()
      return destination
    })()
      .then((target) => { if (target) window.location.assign(target) })
      .catch(() => {
        // Keep the return for retry; never substitute an unsigned redirect or
        // leave the shared entry waiting indefinitely after a refused handoff.
        leaving.current = false
        setFailed(true)
      })
  }, [location.search, me, readCurrentToken, sessionState, signInTheme, switchUoaTeam, validatedReturn, checkingReturn])

  if (failed) return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6">
      <p role="alert">{t('tenantPortal.addressUnavailable')}</p>
      <button className="underline" type="button" onClick={() => window.location.reload()}>
        {t('tenantPortal.tryAgain')}
      </button>
    </main>
  )
  // The requested destination owns entry through account restoration, team
  // admission and handoff minting. Do not mount LoginPage or the generic
  // active-team redirect between these phases. Only an explicit incoming
  // session owns a pending restore: ordinary Sign in must remain usable when
  // an ambient /me request stalls. Callback completion keeps its
  // existing owner; cancellation removes the stored return before resuming it.
  const returning = Boolean(readTenantReturn()) && !isNativeShell()
    && !hasWebExternalAuthCallback(location.search)
    && (sessionState === 'authenticated' || (sessionState === 'loading' && arrivingWithSession))
  if (checkingReturn || returning) return <main className="p-6" role="status">{t('tenantPortal.openingTeam')}</main>
  return <>{children}</>
}
