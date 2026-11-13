import { Skeleton } from '../../components/primitives/Skeleton'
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
import { TeamSwitchCurtain, useCurtainReveal } from './TeamSwitchCurtain'
import { TenantBrandFrame, TenantSignInButton } from './tenant-brand'
import { classifyTeamSwitchFailure } from '../../lib/team-switch-recovery'
import { tenantHostRender } from './tenant-host-render'
import { tenantTeamSwitchNeeded } from './tenant-team-switch'
import { Notice } from '../../components/primitives/Notice'
import { createApiClient } from '../../lib/api-client'
import { currentTeamPath, teamAddressPath } from '../../lib/team-path'
import { prepareTenantDocumentNavigation } from '../../lib/tenant-session-handoff'
import { teamArchiveReceiptBasename } from '../../lib/team-archive'

/**
 * An organisation root is its portal; /<team> selects a membership-checked
 * team. No app content mounts until the session and address agree. Sole-team
 * portals and legacy team hosts move to the stable organisation/team path.
 *
 * The two answers it waits on are asked together: the session's `/me` (or its
 * snapshot, on a return visit) and the address's team (or the team this
 * person last opened here). A return visit with both remembered mounts at
 * once, and both reads still run behind it.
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
  // Read from the session provider, not the address: the handoff fragment is
  // consumed before this gate mounts. While the entry is being redeemed the
  // curtain shows no Sign in door; once it has failed, the door is the way in.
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
    if (recoveryHref) window.location.replace(recoveryHref)
  }, [recoveryHref])

  useEffect(() => {
    // `me` is needed to know which team the session is already on. A shell
    // leaving this host keeps the team it has rather than switching onto this one.
    // Cross-tab recovery withholds the previous session before adopting its
    // replacement. Forget the old admission even if focus arrived before the
    // asynchronous replacement: it must not block entering this tab's team.
    if (!token || !me) { switched.current = null; return }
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
  }, [data, me, readCurrentAccountSlot, readCurrentUserId, recoveryHref,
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
        if (!abandoned) window.location.replace(href)
      })
      .catch(() => { if (!abandoned) setAddressFailed(true) })
    return () => { abandoned = true }
  }, [data?.kind, needsTeamPath, team, token])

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
  if (render === 'resolving') return <HostResolutionPending />
  if (render === 'unavailable' && !data?.kind) return <HostResolutionUnavailable />
  if (render === 'portal' && data?.kind === 'organisation') {
    return <OrgPortal organisation={data.organisation} signInOrigin={data.signInOrigin} />
  }
  // A team's address, or an organisation's that turned out to be one.
  if (data?.kind) {
    if (needsTeamPath) {
      return addressFailed
        ? <OrgPortal organisation={data.organisation} signInOrigin={data.signInOrigin} />
        : <HostResolutionPending />
    }
    if (render === 'sign-in') {
      return <TeamHostSignIn organisation={data.organisation} signInOrigin={data.signInOrigin} />
    }
    if (render === 'unavailable') {
      return <TeamHostUnavailable organisation={data.organisation} signInOrigin={data.signInOrigin} />
    }
    // 'waiting' and 'app' share this subtree so the curtain can fade off the
    // app it was covering rather than cutting to it.
    const directoryTeam = team && me?.uoaTeams?.find((entry) => entry.organizationId === team.externalOrgId
      && entry.teamId === team.externalTeamId)
    return (
      <TeamHostCurtain organisation={data.organisation} signInOrigin={data.signInOrigin}
        name={directoryTeam?.label} imageUrl={directoryTeam ? directoryTeam.avatarImageUrl ?? null : undefined}
        settling={render === 'waiting'} showSignIn={!arrivingWithHandoff}>
        {children}
      </TeamHostCurtain>
    )
  }

  // Off a tenant host there is no tenant to brand a wait with, and nothing that
  // would render the wrong team underneath.
  if (render === 'waiting') return <HostResolutionPending />
  return <>{children}</>
}

const HostResolutionPending = () => {
  const { t } = useTranslation('shell')
  return <main className="min-h-screen bg-[color:var(--main)] p-6">
    <Skeleton label={t('loadingTeam')} variant="detail" />
  </main>
}

/** Keep a known tenant’s sign-in doorway reachable after a bounded wait. */
const HostResolutionUnavailable = ({ organisation, signInOrigin = null }: {
  organisation?: TenantOrganisation
  signInOrigin?: string | null
}) => {
  const { t } = useTranslation('shell')
  const { t: tCommon } = useTranslation('common')
  const notice = (
    <Notice role="alert" tone="danger">
      {tCommon('forms.accessUnavailable')}{' '}
      <button className="underline" onClick={() => window.location.reload()} type="button">
        {t('tenantPortal.tryAgain')}
      </button>
    </Notice>
  )
  if (organisation) return (
    <TenantBrandFrame organisation={organisation}>
      {notice}
      <TenantSignInButton signInOrigin={signInOrigin} />
    </TenantBrandFrame>
  )
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      {notice}
    </main>
  )
}

/**
 * Mounts the app only once the session is on this host's team, and fades the
 * tenant's curtain off the top of it.
 *
 * Separate from the gate because the reveal is stateful and the gate above it
 * returns early in several different ways; a hook cannot live behind those.
 */
const TeamHostCurtain = ({ children, organisation, settling, signInOrigin, showSignIn, name, imageUrl }: {
  children: ReactNode
  organisation: TenantOrganisation
  settling: boolean
  signInOrigin: string | null
  showSignIn: boolean
  name?: string
  imageUrl?: string | null
}) => {
  const revealed = useCurtainReveal(!settling)
  return (
    <>
      {settling ? null : children}
      {revealed ? null : (
        <TeamSwitchCurtain fading={!settling} organisation={organisation}
          name={name} imageUrl={imageUrl}
          signInOrigin={signInOrigin} showSignIn={showSignIn} />
      )}
    </>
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
    <TenantBrandFrame organisation={organisation}>
      <p className="max-w-sm text-center text-sm text-[color:var(--tx3)]">
        {t('tenantPortal.addressUnavailable')}
      </p>
      {/*
        * Always a way out. With no canonical origin configured there is nowhere
        * else to send anybody, so the action reloads this address — which is the
        * one thing that can help when the cause was UOA being briefly
        * unreachable, and the only alternative is a dead end.
        */}
      <a
        className={[
          'rounded-[var(--radius-md)] border border-[color:var(--bd)] px-4 py-2',
          'text-sm hover:border-[color:var(--accent)]',
        ].join(' ')}
        href={signInOrigin ? new URL('/', signInOrigin).href : window.location.href}
      >
        {signInOrigin ? t('tenantPortal.openNessie') : t('tenantPortal.tryAgain')}
      </a>
      <button className="underline" onClick={() => window.location.reload()} type="button">
        {t('tenantPortal.tryAgain')}
      </button>
    </TenantBrandFrame>
  )
}
