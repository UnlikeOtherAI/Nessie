import { useEffect, useRef, useState, type PropsWithChildren } from 'react'
import { useLocation } from 'react-router-dom'

import { createApiClient } from '@nessie/client-core'
import { createSessionAuthClient, getBaseUrl } from '../../lib/api-client'
import { useTheme } from '../../providers/ThemeProvider'
import { TeamEntryFailure } from '../../components/primitives/TeamEntryFailure'
import { EntryHold, useEntryDeparture } from '../../providers/EntryStageProvider'
import { startExternalSignIn } from '../../lib/external-auth'
import { hasWebExternalAuthCallback } from '../../lib/external-auth-callback'
import { classifyTeamSwitchFailure } from '../../lib/team-switch-recovery'
import { tenantTeamSwitchNeeded } from '../../lib/tenant-team-switch'
import type { TenantTeam } from '../../facades/team/tenant-host'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import {
  forgetTenantReturn,
  parseTenantReturn,
  readTenantReturn,
  rememberTenantReturn,
  TENANT_RETURN_PARAM,
  TEAM_REAUTHORIZATION_INTENT,
  TEAM_CHOOSER_INTENT,
} from '../../lib/tenant-return'
import { hasProgramTeamBinding, programApprovalTeam } from '../../lib/program-approval-team'
import { isNativeShell, tenantReturnDestination } from '../../lib/tenant-navigation'
import { prepareTenantDocumentNavigation } from '../../lib/tenant-session-handoff'
import { teamPathSegment, tenantTeamQuery } from '../../lib/team-path'
import { hasInvitationReturn } from '../../lib/invitation-return'

/**
 * The two ends of the tenant sign-in round trip. A signed-in session is held
 * until an incoming return has been validated, so its active-team redirect
 * cannot race it; a signed-out visitor gets the sign-in form at once, because
 * only the *leaving* step needs the answer.
 *
 * It sits in the root route so every callback and route transition is observed.
 * Sign-in does not finish on one screen:
 * the provider comes back to `/login`, which completes the callback in place,
 * and a session can also arrive from a desktop or mobile import. Putting the
 * handoff on any one of those screens would work for one path and quietly not
 * for the others. A callback must finish before the restored source session
 * can start another team switch or leave for the tenant. When the exchange
 * already answered with a verified `tenantHandoff`, the callback leaves for it
 * directly (providers/ExternalAuthProvider.tsx) and this never runs.
 *
 * **Arriving** — a `?return=` on any URL is checked for shape and then against
 * `/api/hosts/resolve`, which answers only for real tenants of this
 * deployment, and only then kept. A provider pressed before that answer
 * arrives resolves the same return again at launch
 * (lib/tenant-sign-in-organization.ts). It is deliberately NOT stripped from the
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
  const { admission, incomingEntry, me, readCurrentAccountSlot, readCurrentUserId,
    readCurrentToken, refreshAccessToken, sessionMode, sessionState, switchUoaTeam } = useAuthSession()
  // The provider noted the entry at its mount; the address is cleaned by now.
  const arrivingWithSession = Boolean(incomingEntry)
  const [validatedReturn, setValidatedReturn] = useState(readTenantReturn)
  const [checkedReturn, setCheckedReturn] = useState<string | null>(null)
  const leaving = useRef<string | null>(null)
  const [openingTeam, setOpeningTeam] = useState<{ name: string; imageUrl: string | null } | null>(null)
  const [failed, setFailed] = useState(false)
  const depart = useEntryDeparture()
  const parameters = new URLSearchParams(location.search)
  const programApproval = location.pathname === '/settings/security' && parameters.has('authorize')
  const explicitTeam = programApproval || hasInvitationReturn(location.search) || parameters.has('chat')
  const choosingTeam = parameters.get('intent') === TEAM_CHOOSER_INTENT || explicitTeam
  const candidate = parameters.get('intent') === 'add-account' || explicitTeam ? null
    : parseTenantReturn(parameters.get(TENANT_RETURN_PARAM), window.location.origin)?.href ?? null
  const selectedApproval = candidate && programApprovalTeam(new URL(candidate))
  const checkingReturn = Boolean(candidate && checkedReturn !== candidate)
  const navigationKey = JSON.stringify([location.pathname, location.search, validatedReturn, sessionState, me?.user.id])
  const currentNavigation = useRef<string | null>(navigationKey)
  currentNavigation.current = navigationKey
  useEffect(() => {
    currentNavigation.current = navigationKey
    return () => { if (currentNavigation.current === navigationKey) currentNavigation.current = null }
  }, [navigationKey])

  useEffect(() => {
    const parameters = new URLSearchParams(location.search)
    if (programApproval || parameters.get('intent') === 'add-account' || hasInvitationReturn(location.search) || parameters.has('chat')) {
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
        if (abandoned) return
        if (!answer?.kind) {
          if (programApprovalTeam(address)) setFailed(true)
          return
        }
        rememberTenantReturn(address.href)
        setValidatedReturn(address.href)
      })
      .catch(() => { if (!abandoned) setFailed(true) })
      .finally(() => { if (!abandoned) setCheckedReturn(address.href) })

    return () => {
      abandoned = true
    }
  }, [location.search, programApproval])

  useEffect(() => {
    if (sessionState !== 'authenticated') return
    if (checkingReturn) return
    if (new URLSearchParams(location.search).get('intent') === 'add-account') return
    if (choosingTeam) return
    if (hasWebExternalAuthCallback(location.search)) return
    if (leaving.current === navigationKey) return
    const stored = candidate && validatedReturn === candidate ? validatedReturn : readTenantReturn()
    if (!stored || (candidate && candidate !== stored)) return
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
    leaving.current = navigationKey
    setFailed(false)
    const sourceSlot = readCurrentAccountSlot()
    const isCurrent = () => currentNavigation.current === navigationKey && readCurrentAccountSlot() === sourceSlot
      && readCurrentUserId() === me?.user.id
    const sessionAuth = { admission, refreshAccessToken, sessionMode }
    void (async () => {
      // Resolve membership and enter the target on the registered OAuth
      // origin. A tenant cannot complete an interactive UOA callback itself.
      const address = new URL(target)
      const { team } = await createSessionAuthClient(readCurrentToken(), sessionAuth).get<{ team: TenantTeam | null }>(
        tenantTeamQuery(address.hostname, teamPathSegment(address.pathname)),
      )
      if (!isCurrent()) return null
      const selected = programApprovalTeam(address)
      if (hasProgramTeamBinding(address.searchParams) && (!selected || !team
        || team.externalOrgId !== selected.organizationId || team.externalTeamId !== selected.teamId)) {
        throw new Error('The selected team does not match the approval address.')
      }
      if (!team) {
        // An organisation root with several held teams opens its picker. An
        // explicit team path/reauthorization must never fall back to a portal.
        if (teamPathSegment(address.pathname)
          || new URLSearchParams(location.search).get('intent') === TEAM_REAUTHORIZATION_INTENT) {
          throw new Error('The team address could not be verified for this account.')
        }
        const host = await createApiClient({ baseUrl: getBaseUrl(), token: null })
          .get<{ kind: string | null }>(`/api/hosts/resolve?host=${encodeURIComponent(address.hostname)}`)
        if (!isCurrent()) return null
        if (host.kind !== 'organisation') throw new Error('The organisation address could not be verified.')
      }
      const directoryTeam = team && me?.uoaTeams?.find((entry) => entry.organizationId === team.externalOrgId
        && entry.teamId === team.externalTeamId)
      setOpeningTeam(directoryTeam
        ? { name: directoryTeam.label, imageUrl: directoryTeam.avatarImageUrl ?? null } : null)
      if (team && tenantTeamSwitchNeeded(me, team)) {
        const reauthorize = async () => {
          if (!me?.auth.providerId || !isCurrent()) return
          await startExternalSignIn(me.auth.providerId, signInTheme, {
            targetTeam: { organizationId: team.externalOrgId, teamId: team.externalTeamId },
            sourceUserId: me.user.id,
            isCurrent,
            teamHint: team.externalTeamId,
            // A targeted callback without a prepared proof must resume the verified
            // return on this origin and mint it, never open the default workspace.
            ...(selected ? {
              returnPath: '/settings/security?' + new URLSearchParams({ authorize: selected.requestId, browser: '1' }),
              successPath: '/login?' + new URLSearchParams({ return: target }),
            } : { returnPath: '/channels' }),
          })
        }
        // Only an explicit source handoff can skip the decision already made
        // on the tenant. The URL grants no access; membership and fresh target
        // authorization still happen on the canonical origin.
        const requestedReauthorization = arrivingWithSession && candidate === stored
          && new URLSearchParams(location.search).get('intent') === TEAM_REAUTHORIZATION_INTENT
        if (requestedReauthorization) {
          if (!me?.auth.providerId) throw new Error('The sign-in provider is unavailable.')
          await reauthorize()
          return null
        }
        try {
          await switchUoaTeam({ organizationId: team.externalOrgId, teamId: team.externalTeamId })
        } catch (error) {
          if (!isCurrent()) return null
          if (classifyTeamSwitchFailure(error) !== 'reauthorize' || !me?.auth.providerId) throw error
          await reauthorize()
          return null
        }
      }
      if (!isCurrent()) return null
      const destination = await prepareTenantDocumentNavigation(target, readCurrentToken(), sessionAuth)
      if (!isCurrent()) return null
      forgetTenantReturn()
      return destination
    })()
      .then((target) => { if (target && isCurrent()) depart(target) })
      .catch(() => {
        // Keep the return for retry; never substitute an unsigned redirect or
        // leave the shared entry waiting indefinitely after a refused handoff.
        if (isCurrent()) setFailed(true)
      })
  }, [admission, depart, location.search, me, readCurrentAccountSlot, readCurrentUserId, readCurrentToken,
    refreshAccessToken, sessionMode, sessionState, signInTheme, switchUoaTeam, validatedReturn,
    checkingReturn, navigationKey, arrivingWithSession, candidate, choosingTeam])

  // A signed-out visitor keeps the form: nothing has to leave yet, and a
  // launch re-resolves the return itself.
  if (failed && sessionState !== 'unauthenticated') return <TeamEntryFailure onRetry={() => window.location.reload()} />
  // The requested destination owns entry through account restoration, team
  // admission and handoff minting. Do not mount LoginPage or the generic
  // active-team redirect between these phases. Only an explicit incoming
  // session owns a pending restore: ordinary Sign in must remain usable when
  // an ambient /me request stalls. Callback completion keeps its
  // existing owner; cancellation removes the stored return before resuming it.
  // A signed-out visitor is never held: the sign-in form shows while the
  // return is still being checked.
  const holdsEntry = sessionState === 'authenticated'
    || (sessionState === 'loading' && (arrivingWithSession || selectedApproval))
  const returning = Boolean(readTenantReturn()) && !isNativeShell()
    && !hasWebExternalAuthCallback(location.search) && holdsEntry
  if (!choosingTeam && (((checkingReturn || selectedApproval) && holdsEntry) || returning)) {
    return <EntryHold identity={openingTeam} />
  }
  return <>{children}</>
}
