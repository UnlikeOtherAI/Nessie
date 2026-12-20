import { lazy, Suspense, useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'

import {
  useTenantHost,
  useTenantTeam,
  fetchTeamHostUrl,
  type TenantOrganisation,
} from '../../facades/team/tenant-host'
import { isNativeShell, nativeShellRecoveryHref, TEAM_LANDING_PATH } from '../../lib/tenant-navigation'
import { accessTokenTiming } from '../../lib/access-token-timing'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTheme } from '../../providers/ThemeProvider'
import { startTeamSwitchReauthorization } from '../../lib/external-auth'
import { TeamHostSignIn } from './TeamHostSignIn'
import { TenantSignInButton } from './tenant-brand'
import { classifyTeamSwitchFailure } from '../../lib/team-switch-recovery'
import { tenantHostRender } from './tenant-host-render'
import { tenantTeamSwitchNeeded } from '../../lib/tenant-team-switch'
import { EntryRefusal } from '../../components/primitives/EntryCard'
import { createSessionAuthClient } from '../../lib/api-client'
import { isTransientTeamSwitchError, TENANT_HOST_MAX_RETRIES, tenantHostRetryDelay } from '../../lib/tenant-host-retry'
import { openingTeamIdentity } from '../../lib/opening-team'
import { currentTeamPath, teamAddressPath } from '../../lib/team-path'
import { prepareTenantDocumentNavigation } from '../../lib/tenant-session-handoff'
import { teamArchiveReceiptBasename } from '../../lib/team-archive'
import { EntryHold, useEntryDeparting, useEntryDeparture } from '../../providers/EntryStageProvider'

const LazyOrgPortal = lazy(() => import('./OrgPortal').then(module => ({ default: module.OrgPortal })))
const OrgPortal = (props: ComponentProps<typeof LazyOrgPortal>) => (
  <Suspense fallback={<EntryHold wordless hasDeadline />}>
    <LazyOrgPortal {...props} />
  </Suspense>
)

/**
 * An organisation root is its portal; /<team> selects a membership-checked
 * team. No app content mounts until the session and address agree. Sole-team
 * portals and legacy team hosts move to the stable organisation/team path.
 *
 * The two answers it waits on are asked together: the session's `/me` (or its
 * snapshot, on a return visit) and the address's team (or the team this
 * person last opened here). A return visit with both remembered mounts at
 * once, and both reads still run behind it.
 *
 * While it waits it holds the entry stage (providers/EntryStageProvider.tsx):
 * the one waiting card, which names the team when this person's own directory
 * does. A timed-out lookup has its own recovery screen.
 */
export const TenantHostGate = ({ children }: { children: ReactNode }) => {
  // Re-evaluate at session retirement, before team admission can replace the
  // public receipt with the archived team's sign-in gate.
  useAuthSession()
  return teamArchiveReceiptBasename(window.location.pathname) !== null ? <>{children}</>
    : <ActiveTenantHostGate>{children}</ActiveTenantHostGate>
}

const isTabActive = (): boolean => document.visibilityState === 'visible' && document.hasFocus()

const ActiveTenantHostGate = ({ children }: { children: ReactNode }) => {
  const { data, isLoading, isError: hostFailed } = useTenantHost()
  const {
    admission, me, readCurrentAccountSlot, readCurrentToken, readCurrentUserId,
    refreshAccessToken, sessionMode, sessionState, switchUoaTeam, token,
  } = useAuthSession()
  const { signInTheme } = useTheme()
  const switched = useRef<string | null>(null)
  const switchRetries = useRef<{ key: string; count: number }>({ key: '', count: 0 })
  const switchRetryTimer = useRef<number | null>(null)
  const [switchState, setSwitchState] = useState<'idle' | 'switching' | 'failed'>('idle')
  const [waitExpired, setWaitExpired] = useState(false)
  const [tabActive, setTabActive] = useState(isTabActive)
  const [focusGeneration, setFocusGeneration] = useState(0)
  const [switchRetryGeneration, setSwitchRetryGeneration] = useState(0)
  const [addressFailed, setAddressFailed] = useState(false)
  const depart = useEntryDeparture()
  const departing = useEntryDeparting()
  const teamPrefix = currentTeamPath()

  useEffect(() => () => {
    if (switchRetryTimer.current !== null) {
      window.clearTimeout(switchRetryTimer.current)
      switchRetryTimer.current = null
    }
  }, [])

  useEffect(() => {
    const syncBlur = () => setTabActive(isTabActive())
    const reclaim = () => {
      const active = isTabActive()
      setTabActive(active)
      if (document.visibilityState !== 'visible') return
      switched.current = null
      if (active) setWaitExpired(false)
      switchRetries.current = { key: '', count: 0 }
      setFocusGeneration((generation) => generation + 1)
    }
    setTabActive(isTabActive())
    window.addEventListener('focus', reclaim)
    window.addEventListener('blur', syncBlur)
    document.addEventListener('visibilitychange', reclaim)
    return () => {
      window.removeEventListener('focus', reclaim)
      window.removeEventListener('blur', syncBlur)
      document.removeEventListener('visibilitychange', reclaim)
    }
  }, [])

  // The ids only exist for a signed-in caller — the public resolver above
  // never carries them. On a team host they are that team's; on an
  // organisation's they are this person's only team there, or nothing.
  // Asked as soon as there is a bearer worth sending, beside `/api/auth/me`
  // rather than after it; an expired one waits for its renewal instead.
  const { data: teamData, isError: teamFailed } = useTenantTeam(
    Boolean(token && accessTokenTiming(token) !== 'expired' && data?.kind),
    me?.user.id ?? null,
  )
  const team = teamData?.team ?? null

  // A native shell's bridge is refused on a tenant host — the title bar stops
  // dragging the window — so it goes back to the canonical origin however it
  // got here (lib/tenant-navigation.ts).
  const recoveryHref = data?.kind
    ? nativeShellRecoveryHref({
        canonicalOrigin: data.nativeShellOrigin ?? data.signInOrigin,
        currentUrl: window.location.href,
        hostKind: data.kind,
        inNativeShell: isNativeShell(),
      })
    : null

  useEffect(() => {
    if (recoveryHref) depart(recoveryHref, { replace: true })
  }, [depart, recoveryHref])

  useEffect(() => {
    // `me` is needed to know which team the session is already on. A shell
    // leaving this host keeps the team it has rather than switching onto this one.
    // Cross-tab recovery withholds the previous session before adopting its
    // replacement. Forget the old admission even if focus arrived before the
    // asynchronous replacement: it must not block entering this tab's team.
    if (!token || !me) { switched.current = null; return }
    // A document that is leaving for another team's address has already moved
    // its session there. Regaining focus on the way out must not pull that
    // session back onto this address's team.
    if (departing) return
    if (recoveryHref || !team) return
    if (tenantTeamSwitchNeeded(me, team) && !isTabActive()) return
    const key = `${team.externalOrgId}:${team.externalTeamId}`
    // Once per team per page load: a failed switch must leave the person where
    // they are rather than retrying forever against a team they cannot open.
    // It is claimed before the comparison below, so an in-app switch away from
    // this host — which navigates off it — is never dragged back here.
    if (switched.current === key) return
    switched.current = key

    // Arriving here from the team switcher, the session is already on this
    // team; switching again only races the page-load refresh into a 409.
    if (!tenantTeamSwitchNeeded(me, team)) return

    if (switchRetryTimer.current !== null) {
      window.clearTimeout(switchRetryTimer.current)
      switchRetryTimer.current = null
    }
    setSwitchState('switching')
    const sourceSlot = readCurrentAccountSlot()
    const isCurrent = () => readCurrentUserId() === me.user.id && readCurrentAccountSlot() === sourceSlot
    void switchUoaTeam({
      organizationId: team.externalOrgId,
      teamId: team.externalTeamId,
    }).then(
      () => {
        switchRetries.current = { key, count: 0 }
        setSwitchState('idle')
      },
      // Interactive authorization belongs on the registered canonical origin.
      // Transient 5xx/transport failures unlock `switched` for bounded retry
      // and later recovery; definitive refusals keep this host closed.
      async (error) => {
        if (!isCurrent()) return
        if (data?.kind && me.auth.providerId && classifyTeamSwitchFailure(error) === 'reauthorize') {
          try {
            await startTeamSwitchReauthorization({
              providerId: me.auth.providerId,
              sourceUserId: me.user.id,
              isCurrent,
              targetTeam: { organizationId: team.externalOrgId, teamId: team.externalTeamId },
              theme: signInTheme,
            })
          } catch { setSwitchState('failed') }
          return
        }
        if (isTransientTeamSwitchError(error)) {
          switched.current = null
          const prior = switchRetries.current.key === key ? switchRetries.current.count : 0
          if (prior < TENANT_HOST_MAX_RETRIES) {
            switchRetries.current = { key, count: prior + 1 }
            switchRetryTimer.current = window.setTimeout(() => {
              switchRetryTimer.current = null
              if (isCurrent()) setSwitchRetryGeneration((generation) => generation + 1)
            }, tenantHostRetryDelay(prior))
            return
          }
        }
        setSwitchState('failed')
      },
    )
  }, [data, departing, me, readCurrentAccountSlot, readCurrentUserId, recoveryHref,
    team, switchUoaTeam, token, focusGeneration, switchRetryGeneration, signInTheme])

  // Not the same question as `switchState`: the effect above runs after this
  // render, so on the first paint the switch is needed and has not started.
  // Holding on `switchState` alone would show a frame of the team the session
  // came from.
  const switchNeeded = team !== null && me !== null && tenantTeamSwitchNeeded(me, team)
  const switchDeferredForFocus = Boolean(token) && !departing && !recoveryHref
    && switchNeeded && switchState === 'idle' && !tabActive

  const render = tenantHostRender({
    hostKind: data?.kind === 'organisation' && teamPrefix ? 'team' : data?.kind ?? null,
    // Only a hostname that could plausibly be a tenant's waits: otherwise
    // every ordinary load would flash an empty frame waiting for a request it
    // never made.
    hostResolved: Boolean(data) || !isLoading,
    hostFailed,
    recovering: Boolean(recoveryHref),
    sessionState,
    signedIn: Boolean(token),
    switchNeeded,
    switchState,
    teamAnswered: Boolean(teamData),
    teamFailed,
    teamKnown: Boolean(team),
  })

  // The organisation root is a doorway. Every team, including the only one,
  // has a stable path that survives new memberships and new teams.
  const needsTeamPath = Boolean(data?.kind) && !teamPrefix && render === 'app' && !isNativeShell()
  useEffect(() => {
    if (!needsTeamPath || !team || !token) return
    let abandoned = false
    const sessionAuth = { admission, refreshAccessToken, sessionMode }
    void fetchTeamHostUrl(createSessionAuthClient(token, sessionAuth), team.externalTeamId, { throwOnError: true })
      .then(async (address) => {
        if (!address) throw new Error('Team address unavailable')
        const target = new URL(address)
        const route = data?.kind === 'team' && window.location.pathname !== '/'
          ? `${window.location.pathname}${window.location.search}${window.location.hash}` : TEAM_LANDING_PATH
        const href = await prepareTenantDocumentNavigation(
          new URL(teamAddressPath(target, route), target.origin).href,
          readCurrentToken() ?? token,
          sessionAuth,
        )
        if (!abandoned) depart(href, { replace: true })
      })
      .catch(() => { if (!abandoned) setAddressFailed(true) })
    return () => { abandoned = true }
  }, [admission, data?.kind, depart, needsTeamPath, readCurrentToken, refreshAccessToken, sessionMode, team, token])

  // The team this address opens, as this person's own directory names it;
  // nothing when it does not hold that team.
  const opening = team
    ? openingTeamIdentity({ me, target: { organizationId: team.externalOrgId, teamId: team.externalTeamId } })
    : null
  const waiting = render === 'resolving' || render === 'waiting'
  useEffect(() => {
    if (!waiting || switchDeferredForFocus) { setWaitExpired(false); return }
    setWaitExpired(false)
    const timer = window.setTimeout(() => setWaitExpired(true), 12_000)
    return () => window.clearTimeout(timer)
  }, [waiting, switchDeferredForFocus, focusGeneration])

  if (waiting && waitExpired) return (
    <HostResolutionUnavailable
      organisation={data?.kind ? data.organisation : undefined}
      signInOrigin={data?.signInOrigin ?? null}
    />
  )
  if (render === 'recovering') return null
  if (render === 'resolving') return <EntryHold wordless hasDeadline />
  if (render === 'unavailable' && !data?.kind) return <HostResolutionUnavailable />
  if (render === 'portal' && data?.kind === 'organisation') {
    return <OrgPortal organisation={data.organisation} signInOrigin={data.signInOrigin} />
  }
  // A team's address, or an organisation's that turned out to be one.
  if (data?.kind) {
    if (needsTeamPath) {
      return addressFailed
        ? <OrgPortal organisation={data.organisation} signInOrigin={data.signInOrigin} />
        : <EntryHold identity={opening} />
    }
    if (render === 'sign-in') {
      return <TeamHostSignIn organisation={data.organisation} signInOrigin={data.signInOrigin} />
    }
    if (render === 'unavailable') {
      return <TeamHostUnavailable organisation={data.organisation} signInOrigin={data.signInOrigin} />
    }
    // The app mounts only once the session is on this address's team; until
    // then nothing of the team the session came from is drawn.
    if (render === 'waiting') return <EntryHold identity={opening} hasDeadline={!switchDeferredForFocus} />
    return <>{children}</>
  }

  // Off a tenant host there is nothing that would render the wrong team underneath.
  if (render === 'waiting') return <EntryHold hasDeadline={!switchDeferredForFocus} />
  return <>{children}</>
}

/** Keep a known tenant’s sign-in doorway reachable after a bounded wait. */
const HostResolutionUnavailable = ({ organisation, signInOrigin = null }: {
  organisation?: TenantOrganisation
  signInOrigin?: string | null
}) => {
  const { t } = useTranslation('shell')
  const { t: tCommon } = useTranslation('common')
  return (
    <EntryRefusal message={tCommon('forms.accessUnavailable')}
      identity={organisation ? { name: organisation.name, imageUrl: organisation.iconUrl } : undefined}
      detail={organisation ? window.location.hostname : undefined}>
      {organisation ? <TenantSignInButton signInOrigin={signInOrigin} /> : null}
      <button className={organisation ? 'admin-button admin-button-secondary' : 'admin-button admin-button-primary'}
        onClick={() => window.location.reload()} type="button">
        {t('tenantPortal.tryAgain')}
      </button>
    </EntryRefusal>
  )
}

/**
 * This address exists, and this session cannot open it.
 *
 * Deliberately says nothing about the team: on a tenant hostname the team is
 * never named to somebody who has not been let in (docs/standards/team-hosts.md,
 * "The tenant's address is the tenant's brand"), and a refused switch is
 * exactly that case. The way out is the product's own origin, which serves
 * whatever team this person does have.
 */
const TeamHostUnavailable = ({
  organisation,
  signInOrigin,
}: {
  organisation: TenantOrganisation
  signInOrigin: string | null
}) => {
  const { t } = useTranslation('shell')
  return (
    <EntryRefusal message={t('tenantPortal.addressUnavailable')}
      identity={{ name: organisation.name, imageUrl: organisation.iconUrl }} detail={window.location.hostname}>
      {/*
        * Always a way out. With no canonical origin configured there is nowhere
        * else to send anybody, so the one action reloads this address — which
        * is the one thing that can help when the cause was UOA being briefly
        * unreachable, and the only alternative is a dead end.
        */}
      {signInOrigin ? (
        <a className="admin-button admin-button-primary" href={new URL('/', signInOrigin).href}>
          {t('tenantPortal.openNessie')}
        </a>
      ) : null}
      <button className={signInOrigin ? 'admin-button admin-button-secondary' : 'admin-button admin-button-primary'}
        onClick={() => window.location.reload()} type="button">
        {t('tenantPortal.tryAgain')}
      </button>
    </EntryRefusal>
  )
}
