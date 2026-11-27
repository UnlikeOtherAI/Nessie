import { useMemo, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { faCheck, faPlus, faSpinner } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { UoaPendingTeamInvite } from '@nessie/schemas'

import type { TeamPicker, TeamPickerRow } from '../../lib/interface/catalogue.generated'
import { teamDirectoryImageUrl } from '../../lib/team-avatar'
import { NativeTeamPicker } from './NativeTeamPicker'
import type { PopoverPlacement } from '../../components/overlays/placePopover'
import { Popover } from '../../components/overlays/Popover'
import { TeamAvatar } from '../../components/shared/TeamAvatar'
import { ThemeLogo } from '../../components/primitives/ThemeLogo'
import { useTheme } from '../../providers/ThemeProvider'
import { OrganizationWideMarker } from '../../components/shared/OrganizationWideMarker'
import { teamInvitationLabel } from '../../lib/team-invitation-label'
import {
  orderTeamsWithActiveFirst,
  teamKey,
  type Team,
} from '../../lib/teams'

type TeamMenuProps = {
  anchorRef: RefObject<HTMLElement | null>
  placement?: PopoverPlacement
  loading?: boolean
  nativePicker?: boolean
  nativeChrome?: boolean
  allowFamily?: boolean
  teams: Team[]
  activeTeamId: string | null
  ssoProviderId: string | null
  busyTeamKey: string | null
  busyInviteId: string | null
  error: string | null
  invitations: UoaPendingTeamInvite[]
  token: string | null
  avatarRevision: number
  open: boolean
  onSelect: (team: Team) => void
  onDeclineInvitation: (invite: UoaPendingTeamInvite) => void
  onAcceptInvitation: (invite: UoaPendingTeamInvite) => void
  onAddTeam: (providerId: string) => void
  onClose: () => void
}

// The rail's team list opens beside its trigger. Width is the menu's own
// design constraint — a long organisation name needs room, but never more than
// four fifths of a narrow window — and is stated in CSS so no code re-reads the
// viewport for it. Everything about *where* it lands (the flip when the rail
// button sits near the bottom, the clamp against a short window) belongs to the
// one Popover placement helper.
const MENU_WIDTH = 'min(390px, 80vw)'

/** The avatar relay a non-active row may read, or null for none. */
const rowRelayTeamId = (team: Team): string | null => {
  if (team.account) return null
  return team.uoaTeam ? team.avatarTeamId ?? null : team.teamId
}

const panelClassName = [
  'overflow-y-auto rounded-xl border',
  'border-[color:var(--sep)] bg-[color:var(--panel)] p-1.5',
  'shadow-[0_16px_48px_var(--scrim-strong)]',
].join(' ')

export const TeamMenu = ({
  anchorRef,
  placement = 'right',
  loading = false,
  nativePicker = false,
  nativeChrome = false,
  allowFamily = true,
  teams,
  activeTeamId,
  ssoProviderId,
  busyTeamKey,
  busyInviteId,
  error,
  invitations,
  token,
  avatarRevision,
  open,
  onSelect,
  onDeclineInvitation,
  onAcceptInvitation,
  onAddTeam,
  onClose,
}: TeamMenuProps) => {
  const { t } = useTranslation('shell')
  const { t: tCommon } = useTranslation('common')
  const { brand } = useTheme()
  const orderedTeams = useMemo(
    () => orderTeamsWithActiveFirst(teams, activeTeamId),
    [activeTeamId, teams],
  )
  const teamRows = (open ? orderedTeams : []).map(team => {
    const id = teamKey(team)
    const selected = !team.account && (team.active === true || team.teamId === activeTeamId)
    const row: TeamPickerRow = {
      id, title: team.label, selected, busy: id === busyTeamKey,
      organizationMarker: team.organizationWide ? t('teams.organizationWideMarker') : undefined,
      detail: [team.orgName?.trim(), team.account?.email].filter(Boolean).join(' · ') || undefined,
      image: teamDirectoryImageUrl(team.avatarImageUrl, selected ? avatarRevision : 0) ?? undefined,
    }
    const avatar = {
      token, imageUrl: team.avatarImageUrl, directoryImageFirst: true,
      // The current-team relay owns active uploads. A team of another account has no relay here.
      teamId: selected ? undefined : rowRelayTeamId(team),
      themeLogo: selected ? brand?.logos?.team : undefined, revision: selected ? avatarRevision : 0,
    }
    return { row, team, avatar }
  })
  const inviteRows = (open ? invitations : []).map(invite => ({
    invite, row: { id: 'invite/' + invite.inviteId, title: teamInvitationLabel(invite, { standalone: true }),
      detail: invite.invitedBy ? t('teams.invitedBy', { name: invite.invitedBy }) : undefined,
      busy: invite.inviteId === busyInviteId, selected: false },
  }))
  const model: TeamPicker = {
    loading, emptyLabel: tCommon('pagination.empty'),
    title: t('teams.title'), closeLabel: tCommon('close'),
    teams: teamRows.map(({ row }) => row), invitations: inviteRows.map(({ row }) => row),
    invitationsTitle: t('teams.invitations'), acceptLabel: t('teams.accept'), declineLabel: t('teams.decline'), acceptingLabel: t('teams.accepting'),
    addLabel: ssoProviderId ? t(allowFamily ? 'teams.addTeam' : 'teams.createTeamTitle') : undefined,
    error: error ?? undefined, busy: busyTeamKey !== null || busyInviteId !== null,
  }
  if (nativePicker) {
    const act = (id: string) => {
      if (model.busy) return
      if (id === 'add' && ssoProviderId) { onAddTeam(ssoProviderId); return }
      const team = teamRows.find(({ row }) => row.id === id)?.team
      if (team) { onSelect(team); return }
      const invitation = inviteRows.find(({ row }) => row.id === id)?.invite
      if (invitation) { onAcceptInvitation(invitation); return }
      const declined = inviteRows.find(({ row }) => id === `decline/${row.id}`)?.invite
      if (declined) onDeclineInvitation(declined)
    }
    if (!open) return null
    const avatars = teamRows.map(({ avatar, row }) => ({ id: row.id, source: avatar }))
    return <NativeTeamPicker model={model} avatars={avatars} act={act} close={onClose} />
  }
  return (
    <Popover
      anchorRef={anchorRef}
      className={panelClassName}
      label={model.title}
      layer={nativeChrome ? 'native' : undefined}
      onClose={onClose}
      open={open}
      placement={placement}
      role="menu"
      style={{ width: MENU_WIDTH }}
    >
      {/* SectionLabel cannot express tracking-[0.18em] at text-xs (xs is 0.2em, 2xs is 11px). */}
      <div className="flex items-center justify-between gap-3 px-2 py-1">
        {brand?.logos?.organization ? <ThemeLogo theme={brand} /> : <div className="text-xs font-semibold uppercase tracking-[0.18em] text-[color:var(--tx3)]">
          {model.title}
        </div>}
        {ssoProviderId ? (
          <button
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-xs font-semibold text-[color:var(--accent)] transition-colors hover:bg-[color:var(--overlay-weak)] disabled:opacity-60"
            disabled={model.busy}
            onClick={() => onAddTeam(ssoProviderId)}
            type="button"
          >
            <FontAwesomeIcon aria-hidden className="h-3 w-3" icon={faPlus} />
            {model.addLabel}
          </button>
        ) : null}
      </div>
      {teamRows.map(({ avatar, team, row }) => {
        const { selected: isActive, busy: isBusy, id: key, detail } = row
        const named = [row.title, row.organizationMarker].filter(Boolean).join(', ')
        return (
          <button
            aria-busy={isBusy}
            aria-label={detail ? `${named}, ${detail}` : named}
            className={[
              'flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left transition-colors',
              'hover:bg-[color:var(--overlay-weak)] disabled:opacity-60',
            ].join(' ')}
            disabled={model.busy}
            key={key}
            onClick={() => onSelect(team)}
            type="button"
          >
            <TeamAvatar {...avatar} label={row.title} size={32} />
            <span className="min-w-0 flex-1">
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate text-sm text-[color:var(--tx)]">{team.label}</span>
                {team.organizationWide ? <OrganizationWideMarker /> : null}
              </span>
              {detail ? (
                <span className="block truncate text-xs text-[color:var(--tx3)]">{detail}</span>
              ) : null}
            </span>
            {isBusy ? (
              <FontAwesomeIcon className="h-3.5 w-3.5 text-[color:var(--accent)]" icon={faSpinner} spin />
            ) : isActive ? (
              <FontAwesomeIcon className="h-3.5 w-3.5 text-[color:var(--accent)]" icon={faCheck} />
            ) : null}
          </button>
        )
      })}

      {invitations.length > 0 ? (
        <div className="mt-1 border-t border-[color:var(--sep)] pt-1">
          <div className="px-2 py-1 text-xs font-semibold uppercase tracking-[0.18em] text-[color:var(--tx3)]">
            {model.invitationsTitle}
          </div>
          {inviteRows.map(({ invite, row }) => {
            const isBusy = row.busy
            return (
              <div aria-busy={isBusy} className="flex flex-col gap-2 rounded-lg px-2 py-3" key={invite.inviteId}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm text-[color:var(--tx)]">
                    {row.title}
                  </span>
                  {row.detail ? (
                    <span className="block truncate text-xs text-[color:var(--tx3)]">
                      {row.detail}
                    </span>
                  ) : null}
                </span>
                <div className="flex flex-wrap gap-2">
                  <button
                    className="rounded-md bg-[color:var(--accent)] px-2 py-1 text-xs font-semibold text-[color:var(--on-accent)] disabled:opacity-60"
                    disabled={model.busy}
                    onClick={() => onAcceptInvitation(invite)}
                    type="button"
                  >
                    {model.acceptLabel}
                  </button>
                  <button type="button" disabled={model.busy} onClick={() => onDeclineInvitation(invite)}
                    className="rounded-md border border-[color:var(--border-strong)] px-2 py-1 text-xs font-semibold text-[color:var(--tx)] disabled:opacity-60">
                    {model.declineLabel}
                  </button>
                  {isBusy ? <FontAwesomeIcon aria-hidden icon={faSpinner} spin className="self-center text-[color:var(--tx2)]" /> : null}
                </div>
              </div>
            )
          })}
        </div>
      ) : null}

      {error ? (
        <div
          className="mx-2 my-2 rounded-lg bg-[color:var(--danger-soft)] px-2.5 py-2 text-xs text-[color:var(--danger-text)]"
          role="alert"
        >
          {error}
        </div>
      ) : null}
    </Popover>
  )
}
