import { type RefObject } from 'react'
import { Link } from 'react-router-dom'
import {
  faArrowRightFromBracket,
  faBell,
  faCircleQuestion,
  faGear,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import type { MeUser } from '@nessie/schemas'
import { Popover } from '../../components/overlays/Popover'
import { UnreadBadge } from '../../components/primitives/UnreadBadge'
import { UserAvatar } from '../../components/shared/UserAvatar'
import { useAttentionSummary } from '../../facades/alerts/hooks'
import { useFocusMode } from '../../providers/FocusModeProvider'
import { PresenceControl } from './user-menu/PresenceControl'
import { StatusSection } from './user-menu/StatusSection'

export type UserMenuPopoverPlacement = 'rail' | 'topbar'

type UserMenuPopoverProps = {
  anchorRef: RefObject<HTMLElement | null>
  user: MeUser
  token: string | null
  open: boolean
  onClose: () => void
  onLogout: () => void
  placement?: UserMenuPopoverPlacement
}

const rowClassName = [
  'flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left',
  'text-sm text-[color:var(--tx)] transition-colors hover:bg-[color:var(--overlay-weak)]',
].join(' ')

const panelClassName = [
  'frosted-menu-panel w-[272px] overflow-hidden rounded-xl border p-2',
].join(' ')

// Avatar menu: shared by the desktop rail and native-shell top bar. It keeps
// one set of account actions while opening away from the trigger in each shell
// — beside it on the rail, beneath its right edge in the top bar — through the
// one Popover primitive, so the flip and clamp are not its business.
//
// Availability · Status · Alerts · Your settings · Send feedback · Sign out,
// and nothing else: the computers a person paired are Your settings › Your
// computers, and the session debug is Admin › Advanced.
//
// Alerts is here because this menu is the one control every shell opens — the
// desktop rail and top bar, a phone browser's header, and the iPhone, iPad and
// Android apps' own avatars — while the bell stands only where there is a top
// bar or a phone header to hold it. It is how `/alerts` is reachable on every
// shell (plan §6.1, R7), with no native release.
export const UserMenuPopover = ({
  anchorRef,
  user,
  token,
  open,
  onClose,
  onLogout,
  placement = 'rail',
}: UserMenuPopoverProps) => {
  const { focusModeEnabled } = useFocusMode()
  const unreadAlerts = useAttentionSummary().data?.unreadCount ?? 0

  return (
    <Popover
      anchorRef={anchorRef}
      className={panelClassName}
      label="Account menu"
      onClose={onClose}
      open={open}
      placement={placement === 'topbar' ? 'bottom-end' : 'right'}
      role="menu"
    >
      <div className="flex items-center gap-3 px-2 py-2">
        <UserAvatar
          avatarAttachmentId={user.avatarAttachmentId}
          avatarUrl={user.avatarUrl}
          displayName={user.displayName}
          focusPresence={focusModeEnabled}
          ringColor="var(--panel)"
          showPresence
          showStatus
          size={40}
          token={token}
          userId={user.id}
        />
        <div className="min-w-0">
          <div className="truncate text-sm font-semibold text-[color:var(--tx)]">
            {user.displayName}
          </div>
          <div className="truncate text-xs text-[color:var(--tx3)]">{user.email}</div>
        </div>
      </div>

      <div className="my-1 h-px bg-[color:var(--sep)]" />

      <PresenceControl />

      <div className="my-1 h-px bg-[color:var(--sep)]" />

      <StatusSection onClose={onClose} />

      <div className="my-1 h-px bg-[color:var(--sep)]" />

      <Link className={rowClassName} onClick={onClose} to="/alerts">
        <span>Alerts</span>
        {unreadAlerts > 0 ? (
          <UnreadBadge muted={focusModeEnabled} value={unreadAlerts} />
        ) : (
          <FontAwesomeIcon className="h-3.5 w-3.5 text-[color:var(--tx3)]" icon={faBell} />
        )}
      </Link>
      <Link className={rowClassName} onClick={onClose} to="/settings">
        <span>Your settings</span>
        <FontAwesomeIcon className="h-3.5 w-3.5 text-[color:var(--tx3)]" icon={faGear} />
      </Link>
      <Link className={rowClassName} onClick={onClose} to="/feedback">
        <span>Send feedback</span>
        <FontAwesomeIcon
          className="h-3.5 w-3.5 text-[color:var(--tx3)]"
          icon={faCircleQuestion}
        />
      </Link>

      <div className="my-1 h-px bg-[color:var(--sep)]" />

      <button
        className={rowClassName}
        onClick={() => {
          onClose()
          onLogout()
        }}
        type="button"
      >
        <span>Sign out</span>
        <FontAwesomeIcon
          className="h-3.5 w-3.5 text-[color:var(--tx3)]"
          icon={faArrowRightFromBracket}
        />
      </button>
    </Popover>
  )
}
