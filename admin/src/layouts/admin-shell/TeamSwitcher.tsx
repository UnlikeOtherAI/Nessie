import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Icon } from '../../components/primitives/icons'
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
import { importedSessionScopeMessage } from '../../lib/imported-session-policy'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useTheme } from '../../providers/ThemeProvider'
import { identityRingRadius } from '../../lib/identity-shape'
import { TeamMenu } from './TeamMenu'
import { useTeamSelect } from './useTeamSelect'
import { useTransientMenu } from './TransientMenuContext'

const CreateTeamDialog = lazy(() => import('./CreateTeamDialog')
  .then((module) => ({ default: module.CreateTeamDialog })))

type TeamSwitcherProps = {
  variant?: 'mobile-header' | 'rail'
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
  const { me, refreshSession, sessionMode, token } = useAuthSession()
  const { data: organization } = useCurrentOrganization()
  const avatarRevision = useTeamAvatarRevision()
  const { signInTheme, brand } = useTheme()
  const declineInvitation = useDeclineTeamInvitation()
  const acceptInvitation = useAcceptTeamInvitation()
  const buttonRef = useRef<HTMLButtonElement>(null)
  const { close, isOpen: open, toggle } = useTransientMenu()
  const invitationInFlight = useRef(false)
  const [busyInviteId, setBusyInviteId] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)
  const refreshedForOpenRef = useRef(false)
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

  const ownTeams = useMemo(() => teamsFromMe(me), [me])
  const teams = useMemo(
    () => teamsAcrossAccounts(me, signedInAccounts.data ?? []),
    [me, signedInAccounts.data],
  )
  const invitations = me?.uoaPendingInvites ?? []
  // With no team and no invitation, the providers decide whether the trigger
  // exists at all, so that one case still reads them up front.
  const { data: providers = [], isFetching: readingProviders } = useAuthProviders({
    enabled: menuOpened || (ownTeams.length === 0 && invitations.length === 0),
  })
  const active = ownTeams.find(
    (team) => team.active || team.teamId === activeTeamId,
  )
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

  // The switcher is the rail's single team identity control, including
  // when there is currently only one team.
  if (teams.length === 0 && invitations.length === 0 && !ssoProviderId) {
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
              <Icon
                className={[
                  'transition-transform duration-150 motion-reduce:transition-none',
                  open ? 'rotate-180' : 'rotate-0',
                ].join(' ')}
                name="chevronDown"
                size="xs"
              />
            </span>
          </span>
        </button>
      ) : (
        <button
          aria-haspopup="menu"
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
          <Icon name="chevronDown" size="lg" />
        </button>
      )}
      <TeamMenu
        allowFamily
        loading={signedInAccounts.isFetching || readingProviders}
        activeTeamId={activeTeamId}
        anchorRef={buttonRef}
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
        ssoProviderId={ssoProviderId}
        token={token}
        teams={teams}
        placement="right"
      />
      {createOpen ? (
        <Suspense fallback={null}>
          <CreateTeamDialog
            allowFamily
            canCreateTeam={canCreateTeam && Boolean(active?.uoaTeam)}
            onClose={() => setCreateOpen(false)}
            open
            organizationName={active?.orgName ?? null}
          />
        </Suspense>
      ) : null}
    </>
  )
}
