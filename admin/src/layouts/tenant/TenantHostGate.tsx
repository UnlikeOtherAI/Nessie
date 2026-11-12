import { useEffect, useRef, useState, type ReactNode } from 'react'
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
import { OrgPortal } from './OrgPortal'
import { TeamHostSignIn } from './TeamHostSignIn'
import { TenantSignInButton } from './tenant-brand'
import { classifyTeamSwitchFailure } from '../../lib/team-switch-recovery'
import { tenantHostRender } from './tenant-host-render'
import { tenantTeamSwitchNeeded } from './tenant-team-switch'
import { EntryRefusal } from '../../components/primitives/EntryCard'
import { createApiClient } from '../../lib/api-client'
import { rememberEntryIdentity } from '../../lib/entry-identity-storage'
import { currentTeamPath, teamAddressPath } from '../../lib/team-path'
import { prepareTenantDocumentNavigation } from '../../lib/tenant-session-handoff'
import { teamArchiveReceiptBasename } from '../../lib/team-archive'
import { EntryHold, useEntryAddressIdentity, useEntryDeparting, useEntryDeparture } from '../entry/EntryStage'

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
 * While it waits it holds the entry stage (layouts/entry/EntryStage.tsx): the
 * one waiting card, which names the team once the session's directory does
 * and offers the tenant's sign-in only when the wait has run long.
 */
export const TenantHostGate = ({ children }: { children: ReactNode }) => {
  // Re-evaluate at session retirement, before team admission can replace the
  // public receipt with the archived team's sign-in gate.
  useAuthSession()
  return teamArchiveReceiptBasename(window.location.pathname) !== null ? <>{children}</>
    : <ActiveTenantHostGate>{children}</ActiveTenantHostGate>
}

const ActiveTenantHostGate = ({ children }: { children: ReactNode }) => {
  const { data, isLoading, isError: hostFailed } = useTenantHost()
  const { incomingEntry, me, readCurrentAccountSlot, readCurrentUserId, sessionState, switchUoaTeam, token }
    = useAuthSession()
  const { signInTheme } = useTheme()
  const switched = useRef<string | null>(null)
  const [switchState, setSwitchState] = useState<'idle' | 'switching' | 'failed'>('idle')
  const [waitExpired, setWaitExpired] = useState(false)
  const [focusGeneration, setFocusGeneration] = useState(0)
  const [addressFailed, setAddressFailed] = useState(false)
  const depart = useEntryDeparture()
  const departing = useEntryDeparting()
  // Read from the session provider, not the address: the handoff fragment is
  // consumed before this gate mounts. While the entry is being redeemed the
  // wait offers no Sign in door; once it has failed, the door is the way in.
  const arrivingWithHandoff = Boolean(incomingEntry?.isPending())
  const teamPrefix = currentTeamPath()

  useEffect(() => {
    const reclaim = () => {
      if (document.visibilityState !== 'visible') return
      switched.current = null
      setFocusGeneration((generation) => generation + 1)
    }
    window.addEventListener('focus', reclaim)
    document.addEventListener('visibilitychange', reclaim)
    return () => {
      window.removeEventListener('focus', reclaim)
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
    if (tenantTeamSwitchNeeded(me, team) && (document.visibilityState !== 'visible' || !document.hasFocus())) return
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

    setSwitchState('switching')
    const sourceSlot = readCurrentAccountSlot()
    const isCurrent = () => readCurrentUserId() === me.user.id && readCurrentAccountSlot() === sourceSlot
    void switchUoaTeam({
      organizationId: team.externalOrgId,
      teamId: team.externalTeamId,
    }).then(
      () => setSwitchState('idle'),
      // Interactive authorization belongs on the registered canonical origin.
      // Other refusals keep this host closed to the previous team's content.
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
        setSwitchState('failed')
      },
    )
  }, [data, departing, me, readCurrentAccountSlot, readCurrentUserId, recoveryHref,
    team, switchUoaTeam, token, focusGeneration, signInTheme])

  // Not the same question as `switchState`: the effect above runs after this
  // render, so on the first paint the switch is needed and has not started.
  // Holding on `switchState` alone would show a frame of the team the session
  // came from.
  const switchNeeded = team !== null && me !== null && tenantTeamSwitchNeeded(me, team)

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
    void fetchTeamHostUrl(createApiClient(token), team.externalTeamId, { throwOnError: true })
      .then(async (address) => {
        if (!address) throw new Error('Team address unavailable')
        const target = new URL(address)
        const route = data?.kind === 'team' && window.location.pathname !== '/'
          ? `${window.location.pathname}${window.location.search}${window.location.hash}` : TEAM_LANDING_PATH
        const href = await prepareTenantDocumentNavigation(
          new URL(teamAddressPath(target, route), target.origin).href, token,
        )
        if (!abandoned) depart(href, { replace: true })
      })
      .catch(() => { if (!abandoned) setAddressFailed(true) })
    return () => { abandoned = true }
  }, [data?.kind, depart, needsTeamPath, team, token])

  // The team this address opens, as this person's own directory names it. The
  // stage names it for every wait in this document, and the next visit to this
  // address names it before the session is back (lib/entry-identity-storage.ts).
  const directoryTeam = team ? me?.uoaTeams?.find((entry) => entry.organizationId === team.externalOrgId
    && entry.teamId === team.externalTeamId) : undefined
  const teamName = directoryTeam?.label ?? null
  const teamImageUrl = directoryTeam?.avatarImageUrl ?? null
  const opening = teamName === null ? null : { name: teamName, imageUrl: teamImageUrl }
  useEntryAddressIdentity(opening ?? (token ? undefined : null))
  const admitted = render === 'app' && Boolean(data?.kind) && !needsTeamPath
  useEffect(() => {
    if (!admitted || teamName === null) return
    rememberEntryIdentity({ origin: window.location.origin, teamPath: teamPrefix },
      { name: teamName, imageUrl: teamImageUrl })
  }, [admitted, teamImageUrl, teamName, teamPrefix])

  const waiting = render === 'resolving' || render === 'waiting'
  useEffect(() => {
    if (!waiting) { setWaitExpired(false); return }
    const timer = window.setTimeout(() => setWaitExpired(true), 30_000)
    return () => window.clearTimeout(timer)
  }, [waiting])

  if (waiting && waitExpired) return (
    <HostResolutionUnavailable
      organisation={data?.kind ? data.organisation : undefined}
      signInOrigin={data?.signInOrigin ?? null}
    />
  )
  if (render === 'recovering') return null
  if (render === 'resolving') return <EntryHold />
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
    // then nothing of the team the session came from is drawn. A known tenant
    // keeps its sign-in within reach of a wait that has run long, except while
    // an arriving entry is still being redeemed.
    if (render === 'waiting') {
      return <EntryHold identity={opening} actions={arrivingWithHandoff ? undefined
        : <TenantSignInButton signInOrigin={data.signInOrigin} />} />
    }
    return <>{children}</>
  }

  // Off a tenant host there is nothing that would render the wrong team underneath.
  if (render === 'waiting') return <EntryHold />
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
      <button className="admin-button admin-button-secondary" onClick={() => window.location.reload()} type="button">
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
      <button className="admin-button admin-button-secondary" onClick={() => window.location.reload()} type="button">
        {t('tenantPortal.tryAgain')}
      </button>
    </EntryRefusal>
  )
}
