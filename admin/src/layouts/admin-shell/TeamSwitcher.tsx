import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useNativeTabletSidebarApp, usePhoneLayout } from '../../navigation/mobile-shell'
import { useTranslation } from 'react-i18next'
import { faChevronDown } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { isAdminRole, type UoaPendingTeamInvite } from '@nessie/schemas'
import { formErrorMessage } from '../../facades/forms/form-errors'
import { useSignedInAccounts } from '../../facades/auth/accounts'
import { useAuthProviders } from '../../facades/auth/hooks'
import { useCurrentOrganization } from '../../facades/organization/hooks'
import { teamsAcrossAccounts, teamsFromMe } from '../../lib/teams'
import { useTeamAvatarRevision } from '../../facades/team/hooks'
import { useAcceptTeamInvitation, useDeclineTeamInvitation } from '../../facades/team/invitations'
import { TeamAvatar } from '../../components/shared/TeamAvatar'
import { startExternalSignIn } from '../../lib/external-auth'
import { isReactNativeWebView, nativeTeamInterface, readNativeShellInfo } from '../../lib/native-shell'
import { importedSessionScopeMessage } from '../../lib/imported-session-policy'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTheme } from '../../providers/ThemeProvider'
import { useDataUrl } from '../../hooks/useDataUrl'
import { useTeamAvatarUrl } from '../../hooks/useTeamAvatarUrl'
import { teamDirectoryImageUrl } from '../../lib/team-avatar'
import { identityRingRadius } from '../../lib/identity-shape'
import { TeamMenu } from './TeamMenu'
import { useTeamSelect } from './useTeamSelect'
import { useTransientMenu } from './TransientMenuContext'

const CreateTeamDialog = lazy(() => import('./CreateTeamDialog')
  .then((module) => ({ default: module.CreateTeamDialog })))

type NativeTeamWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void }
  __nessieToggleTeamMenu?: (left?: unknown) => void
}

/**
 * Shared team switcher. Choosing a row is `useTeamSelect`: a team of the
 * current account switches team, and a team of another account signed in on
 * this device switches to that account first — the list holds every
 * account's teams, because someone with a personal and a work account picks a
 * team, not an account. The desktop rail and mobile web header render
 * triggers; native iPad and iPhone controls open this same menu. "Add a team"
 * opens the in-app creation dialog: founding an organisation used to redirect
 * through UOA's chooser and cost a second interactive login, and now runs
 * against UOA's org API with the same silent switch a rail selection uses.
 */
type TeamSwitcherProps = {
  variant?: 'mobile-header' | 'native-bridge' | 'rail'
}

function MobileTeamName({ name }: { name: string }) {
  const minimum = useRef<HTMLSpanElement>(null)
  const [fits, setFits] = useState(false)
  useLayoutEffect(() => {
    const probe = minimum.current
    const button = probe?.closest('button')
    if (!button || !probe) return
    const update = () => {
      const style = getComputedStyle(button)
      const occupied = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
        + 36 + 22 + 2 * parseFloat(style.columnGap)
      setFits(button.clientWidth - occupied >= probe.getBoundingClientRect().width)
    }
    const observer = new ResizeObserver(update)
    observer.observe(button)
    observer.observe(probe)
    update()
    return () => observer.disconnect()
  }, [name])
  const letters = Array.from(name)
  return <>
    {fits && <span className="min-w-0 truncate">{name}</span>}
    <span aria-hidden="true" className="invisible absolute w-max" ref={minimum}>
      {letters.slice(0, 5).join('')}{letters.length > 5 ? '…' : ''}
    </span>
  </>
}

export const TeamSwitcher = ({ variant = 'rail' }: TeamSwitcherProps) => {
  const { t } = useTranslation('shell')
  const phoneLayout = usePhoneLayout()
  const tabletSidebar = useNativeTabletSidebarApp()
  const nativeTablet = variant === 'native-bridge' && (tabletSidebar || !phoneLayout)
  const { me, refreshSession, sessionMode, token } = useAuthSession()
  const { data: organization } = useCurrentOrganization()
  const avatarRevision = useTeamAvatarRevision()
  const { signInTheme, brand } = useTheme()
  const declineInvitation = useDeclineTeamInvitation()
  const acceptInvitation = useAcceptTeamInvitation()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const nativeAnchorRef = useRef<HTMLDivElement>(null)
  const nativeShell = readNativeShellInfo()
  const nativePicker = nativeShell?.teamPicker === 1
    && (variant === 'native-bridge' || (variant === 'mobile-header' && nativeShell.platform === 'android'))
  const { close, isOpen: open, toggle } = useTransientMenu(nativePicker)
  const creationMenu = useTransientMenu()
  const invitationInFlight = useRef(false)
  const [busyInviteId, setBusyInviteId] = useState<string | null>(null)
  const [nativeAnchorLeft, setNativeAnchorLeft] = useState(8)
  const [createOpen, setCreateOpen] = useState(false)
  const refreshedForOpenRef = useRef(false)
  const webPickerOpened = useRef(false)
  useEffect(() => {
    if (variant !== 'mobile-header' || !nativePicker) return
    if (open) webPickerOpened.current = true
    else if (webPickerOpened.current) {
      webPickerOpened.current = false
      if (!createOpen) buttonRef.current?.focus({ preventScroll: true })
    }
  }, [createOpen, nativePicker, open, variant])
  const activeTeamId = me?.context.teamId ?? null
  const {
    busyTeamKey,
    openingTeam,
    error: switchError,
    select: handleSelect,
    setError: setSwitchError,
  } = useTeamSelect({ activeTeamId, onDone: close })
  // The other accounts' teams and the sign-in providers fill the open menu;
  // the trigger draws from `me` alone, so neither is read until the menu has
  // been opened once.
  const [menuOpened, setMenuOpened] = useState(false)
  const signedInAccounts = useSignedInAccounts({ enabled: Boolean(me) && menuOpened })

  const scope = nativeTeamInterface()
  const ownTeams = useMemo(() => teamsFromMe(me, scope), [me, scope])
  const teams = useMemo(
    () => teamsAcrossAccounts(me, signedInAccounts.data ?? [], scope),
    [me, scope, signedInAccounts.data],
  )
  const invitations = (me?.uoaPendingInvites ?? [])
    .filter((invite) => !scope || invite.interface === scope)
  // With no team and no invitation, the providers decide whether the trigger
  // exists at all, so that one case still reads them up front.
  const { data: providers = [], isFetching: readingProviders } = useAuthProviders({
    enabled: menuOpened || (ownTeams.length === 0 && invitations.length === 0),
  })
  const active = ownTeams.find(
    (team) => team.active || team.teamId === activeTeamId,
  )
  // Use the same source as the web trigger, including the relay for teams without a directory URL.
  const resolvedImage = useTeamAvatarUrl({ enabled: variant === 'native-bridge' && Boolean(active),
    token, imageUrl: active?.avatarImageUrl, directoryImageFirst: true, revision: avatarRevision,
    themeLogo: brand?.logos?.team })
  const thumbnail = useDataUrl(resolvedImage?.startsWith('blob:') ? resolvedImage : null)
  const nativeAvatarUrl = thumbnail ?? resolvedImage
  const anchorRef = variant === 'native-bridge' ? nativeAnchorRef : buttonRef
  const ssoProviderId =
    providers.find((provider) => provider.enabled && provider.type !== 'local-bootstrap')?.providerId ??
    null
  // Creating in place needs the bound UOA refresh credential the switch grant
  // spends. Any other session still takes the provider redirect, which is the
  // only way it can end up holding one.
  const isUoaSession = me?.auth.providerType === 'uoa'
  // Adding a team writes into the current organisation, so UOA gates it on
  // owner/admin and the route mirrors that. Offering the tab to a member would
  // be offering a form that can only 403. Founding an organisation carries no
  // such condition — it creates a separate tenancy — so the dialog itself is
  // never withheld.
  const canCreateTeam = isAdminRole(organization?.role)

  // Memoised because the native-bridge effect below installs it on `window`:
  // the effect depends on this identity rather than re-deriving which pieces
  // of busy state the closure happens to read.
  const toggleMenu = useCallback((): void => {
    if (busyTeamKey !== null || busyInviteId !== null) return
    setSwitchError(null)
    toggle()
  }, [busyInviteId, busyTeamKey, setSwitchError, toggle])

  const closeMenu = (): void => {
    if (busyTeamKey === null && busyInviteId === null) close()
  }

  const handleInvitation = async (
    invite: UoaPendingTeamInvite, action: 'accept' | 'decline',
  ): Promise<void> => {
    if (invitationInFlight.current || busyTeamKey !== null) return
    if (sessionMode === 'imported') {
      setSwitchError(importedSessionScopeMessage())
      return
    }
    setSwitchError(null)
    invitationInFlight.current = true
    setBusyInviteId(invite.inviteId)
    try {
      if (action === 'accept') {
        await acceptInvitation.mutateAsync(invite)
        close()
      } else {
        await declineInvitation.mutateAsync(invite)
        await refreshSession()
      }
    } catch (error) {
      setSwitchError(
        formErrorMessage(error, action === 'accept' ? t('teams.acceptFailed') : t('teams.declineFailed')),
      )
    } finally {
      invitationInFlight.current = false
      setBusyInviteId(null)
    }
  }

  /**
   * A UOA-backed session creates in place; anything else still has to go
   * through the provider, because the in-app path needs a bound UOA refresh
   * credential to switch onto whatever it just created.
   */
  const handleAddTeam = (providerId: string): void => {
    close()
    if (isUoaSession) {
      if (nativePicker) creationMenu.open()
      setCreateOpen(true)
      return
    }
    void startExternalSignIn(providerId, signInTheme)
  }

  // Opening the switcher is the moment somebody asks "what teams do I have,
  // and has anything invited me?", so it re-reads `/api/auth/me` — and the
  // other signed-in accounts beside it — rather than rendering whatever the
  // session was told at sign-in. The server answers from its cached UOA
  // directory unless that copy is over a minute old, so this costs a UOA read
  // only when one is actually due. The ref makes it exactly one refresh per
  // open: without it a `refreshSession` identity change while the menu is open
  // would fire the effect again.
  const refetchSignedInAccounts = signedInAccounts.refetch
  useEffect(() => {
    if (!open) {
      refreshedForOpenRef.current = false
      return
    }
    if (refreshedForOpenRef.current) return
    refreshedForOpenRef.current = true
    void refreshSession()
    // The first open enables the accounts read, which fetches it; a later
    // open re-reads what the first one loaded.
    if (menuOpened) void refetchSignedInAccounts()
    else setMenuOpened(true)
  }, [menuOpened, open, refetchSignedInAccounts, refreshSession])

  useEffect(() => {
    if (variant !== 'native-bridge' || !isReactNativeWebView()) return undefined
    const target = window as NativeTeamWindow
    const toggle = (left?: unknown) => {
      if (typeof left === 'number' && Number.isFinite(left)) {
        setNativeAnchorLeft(Math.max(8, left))
      }
      toggleMenu()
    }
    target.__nessieToggleTeamMenu = toggle
    return () => {
      delete target.__nessieToggleTeamMenu
    }
  }, [toggleMenu, variant])

  useEffect(() => {
    if (variant !== 'native-bridge' || !isReactNativeWebView()) return
    const bridge = (window as NativeTeamWindow).ReactNativeWebView
    const name = active?.label ?? null
    const avatarImageUrl = nativeAvatarUrl?.startsWith('data:image/png;base64,')
      ? nativeAvatarUrl : teamDirectoryImageUrl(active?.avatarImageUrl, avatarRevision)
    // An upload keeps the avatar's URL, so the revision is what tells the native
    // chrome to reload the picture instead of keeping its cached copy.
    bridge?.postMessage(JSON.stringify({
      name,
      type: 'nessie:team',
      teamAvatarUrl: avatarImageUrl,
      teamAvatarRevision: avatarRevision,
      teamContextId: activeTeamId,
    }))

  }, [active?.avatarImageUrl, active?.label, activeTeamId, avatarRevision, nativeAvatarUrl, variant])

  // The switcher is the rail's single team identity control, including
  // when there is currently only one team.
  if (!nativePicker && teams.length === 0 && invitations.length === 0 && !ssoProviderId) {
    return null
  }

  return (
    <>
      {variant === 'rail' ? (
        <button
          aria-haspopup="menu"
          aria-label={t('teams.switch')}
          className={[
            'mt-2 mb-2 flex h-9 w-9 items-center justify-center transition-shadow',
            open ? 'ring-2 ring-[color:var(--accent)]' : 'hover:ring-2 hover:ring-[color:var(--overlay)]',
          ].join(' ')}
          onClick={toggleMenu}
          ref={buttonRef}
          style={{ borderRadius: identityRingRadius(36) }}
          title={active ? t('teams.named', { name: active.label }) : t('teams.switch')}
          type="button"
        >
          <span className="relative flex">
            {/* One fresh public image for the trigger, picker rows and native chrome.
                Explicit upload revisions still refresh through the current-team relay. */}
            <TeamAvatar
              themeLogo={brand?.logos?.team}
              directoryImageFirst
              imageUrl={active?.avatarImageUrl}
              label={active?.label ?? t('teams.team')}
              revision={avatarRevision}
              size={36}
              token={token}
            />
            <span
              aria-hidden="true"
              className={[
                'absolute bottom-0.5 right-0.5 flex h-[10px] w-[10px] items-center justify-center',
                'rounded-[3px] border border-[color:var(--sep)] bg-[color:var(--panel)]',
                'text-[5px] text-[color:var(--tx)]',
              ].join(' ')}
            >
              <FontAwesomeIcon
                className={[
                  'transition-transform duration-150 motion-reduce:transition-none',
                  open ? 'rotate-180' : 'rotate-0',
                ].join(' ')}
                icon={faChevronDown}
              />
            </span>
          </span>
        </button>
      ) : variant === 'mobile-header' ? (
        <button
          aria-haspopup={nativePicker ? 'dialog' : 'menu'}
          aria-label={t('teams.switch')}
          className="mobile-web-home-team"
          onClick={toggleMenu}
          ref={buttonRef}
          title={active ? t('teams.named', { name: active.label }) : t('teams.switch')}
          type="button"
        >
          <TeamAvatar
            themeLogo={brand?.logos?.team}
            directoryImageFirst
            imageUrl={active?.avatarImageUrl}
            label={active?.label ?? t('teams.team')}
            revision={avatarRevision}
            size={36}
            token={token}
          />
          <MobileTeamName name={active?.label ?? t('teams.team')} />
          <svg aria-hidden="true" fill="none" height="22" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24" width="22">
            <path d="m6 9 6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      ) : (
        <div
          aria-hidden
          className="pointer-events-none fixed top-0 z-[69] h-px w-px"
          ref={nativeAnchorRef}
          style={{ left: nativeAnchorLeft }}
        />
      )}
      <TeamMenu
        allowFamily={!scope}
        loading={signedInAccounts.isFetching || readingProviders}
        nativePicker={nativePicker}
        nativeChrome={variant === 'native-bridge'}
        activeTeamId={activeTeamId}
        anchorRef={anchorRef}
        avatarRevision={avatarRevision}
        busyInviteId={busyInviteId}
        busyTeamKey={busyTeamKey}
        error={switchError}
        invitations={invitations}
        onAcceptInvitation={(invite) => void handleInvitation(invite, 'accept')}
        onDeclineInvitation={(invite) => void handleInvitation(invite, 'decline')}
        onAddTeam={handleAddTeam}
        onClose={closeMenu}
        onSelect={(team) => void handleSelect(team)}
        open={open && !openingTeam}
        ssoProviderId={scope === 'family' ? null : ssoProviderId}
        token={token}
        teams={teams}
        placement={nativeTablet ? 'bottom-start' : 'right'}
      />
      {createOpen && (!nativePicker || creationMenu.isOpen) ? (
        <Suspense fallback={null}>
          <CreateTeamDialog
            allowFamily={!scope}
            canCreateTeam={canCreateTeam && Boolean(active?.uoaTeam)}
            onClose={() => { setCreateOpen(false); creationMenu.close() }}
            open
            organizationName={active?.orgName ?? null}
          />
        </Suspense>
      ) : null}
    </>
  )
}
