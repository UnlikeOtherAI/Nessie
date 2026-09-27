import { type RefObject } from 'react'
import { Link } from 'react-router-dom'
import { Bell, Bug, CircleHelp, LogOut, Newspaper, Settings } from 'lucide-react'
import type { MeUser } from '@nessie/schemas'
import { Popover } from '../../components/overlays/Popover'
import { UnreadBadge } from '../../components/primitives/UnreadBadge'
import { UserAvatar } from '../../components/shared/UserAvatar'
import { useAttentionSummary } from '../../facades/alerts/hooks'
import { useFocusMode } from '../../providers/FocusModeProvider'
import { PresenceControl } from './user-menu/PresenceControl'
import { StatusSection } from './user-menu/StatusSection'
import { LANGUAGES } from '../../i18n/languages'
import { useLocalization } from '../../providers/LocalizationProvider'
import { useTranslation } from 'react-i18next'

export type UserMenuPopoverPlacement = 'rail' | 'topbar'

type UserMenuPopoverProps = {
  anchorRef: RefObject<HTMLElement | null>
  user: MeUser
  token: string | null
  open: boolean
  onClose: () => void
  onLogout: () => void
  onNews: () => void
  onDebug: () => void
  newsUnreadCount: number
  placement?: UserMenuPopoverPlacement
}

// Avatar menu: shared by the desktop rail and native-shell top bar. It keeps
// one set of account actions while opening away from the trigger in each shell
// — beside it on the rail, beneath its right edge in the top bar — through the
// one Popover primitive, so the flip and clamp are not its business.
//
// Availability · Status · Alerts · News · Your settings · Send feedback · Debug
// · Sign out. Paired computers live under Your settings › Your computers.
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
  onNews,
  onDebug,
  newsUnreadCount,
  placement = 'rail',
}: UserMenuPopoverProps) => {
  const { focusModeEnabled } = useFocusMode()
  const unreadAlerts = useAttentionSummary().data?.unreadCount ?? 0
  const { language, setLanguage } = useLocalization()
  const { t } = useTranslation('accountMenu')
  const { t: tCommon } = useTranslation('common')

  return (
    <Popover
      anchorRef={anchorRef}
      className="admin-account-menu"
      label={t('accountMenu')}
      onClose={onClose}
      open={open}
      placement={placement === 'topbar' ? 'bottom-end' : 'right'}
      role="menu"
    >
      <div className="flex items-center gap-2.5 px-2.5 py-2">
        <UserAvatar
          avatarAttachmentId={user.avatarAttachmentId}
          avatarUrl={user.avatarUrl}
          displayName={user.displayName}
          focusPresence={focusModeEnabled}
          ringColor="var(--panel)"
          showPresence
          showStatus
          size={32}
          token={token}
          userId={user.id}
        />
        <div className="min-w-0">
          <div className="truncate text-[13px] font-semibold text-[color:var(--tx)]">
            {user.displayName}
          </div>
          <div className="truncate text-[11px] text-[color:var(--tx3)]">{user.email}</div>
        </div>
      </div>

      <div className="admin-account-menu-divider" />

      <PresenceControl />

      <div className="admin-account-menu-divider" />

      <StatusSection onClose={onClose} />

      <div className="admin-account-menu-divider" />

      <label className="flex items-center justify-between gap-3 px-2.5 py-2 text-sm text-[color:var(--tx)]">
        <span>{t('language')}</span>
        <select
          aria-label={t('language')}
          className="max-w-[150px] rounded-md border border-[color:var(--sep)] bg-[color:var(--panel)] px-2 py-1 text-xs text-[color:var(--tx)]"
          onChange={(event) => setLanguage(event.target.value as typeof language)}
          value={language}
        >
          {LANGUAGES.map((option) => (
            <option key={option.code} value={option.code}>
              {option.emoji} {option.nativeName}
            </option>
          ))}
        </select>
      </label>

      <div className="admin-account-menu-divider" />

      <Link className="admin-account-menu-row" onClick={onClose} to="/alerts">
        <Bell aria-hidden="true" strokeWidth={2} />
        <span>{t('overhaul.alerts')}</span>
        {unreadAlerts > 0 ? (
          <span aria-label={t('overhaul.unreadAlerts', { count: unreadAlerts })} className="ml-auto">
            <UnreadBadge muted={focusModeEnabled} value={unreadAlerts} />
          </span>
        ) : null}
      </Link>

      <button className="admin-account-menu-row" onClick={() => { onClose(); onNews() }} type="button">
        <Newspaper aria-hidden="true" strokeWidth={2} />
        <span>{t('overhaul.news')}</span>
        {newsUnreadCount > 0 ? (
          <span aria-label={t('overhaul.unreadNewsArticles', { count: newsUnreadCount })}
            className="news-unread-count ml-auto">{newsUnreadCount > 99 ? '99+' : newsUnreadCount}</span>
        ) : null}
      </button>

      <Link className="admin-account-menu-row" onClick={onClose} to="/settings">
        <Settings aria-hidden="true" strokeWidth={2} />
        <span>{t('overhaul.yourSettings')}</span>
      </Link>
      <Link className="admin-account-menu-row" onClick={onClose} to="/feedback">
        <CircleHelp aria-hidden="true" strokeWidth={2} />
        <span>{t('overhaul.sendFeedback')}</span>
      </Link>
      <button
        aria-haspopup="dialog"
        className="admin-account-menu-row"
        onClick={() => { onClose(); onDebug() }}
        type="button"
      >
        <Bug aria-hidden="true" strokeWidth={2} />
        <span>{tCommon('sessionDebug.shortTitle')}</span>
      </button>

      <div className="admin-account-menu-divider" />

      <button
        className="admin-account-menu-row"
        onClick={() => {
          onClose()
          onLogout()
        }}
        type="button"
      >
        <LogOut aria-hidden="true" strokeWidth={2} />
        <span>{t('overhaul.signOut')}</span>
      </button>
    </Popover>
  )
}
