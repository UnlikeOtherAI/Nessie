import { ActionMenu } from '../../lib/interface/catalogue.generated'
import { ScreenSlots } from '../../components/shared/interface/ScreenSlots'
import { type RefObject, Suspense, useSyncExternalStore } from 'react'
import { Link } from 'react-router-dom'
import { Bell, Bug, CircleHelp, Download, LogOut, MessageSquare, Newspaper, Settings } from 'lucide-react'
import type { MeUser } from '@nessie/schemas'
import { Popover } from '../../components/overlays/Popover'
import { UnreadBadge } from '../../components/primitives/UnreadBadge'
import { useAttentionSummary } from '../../facades/alerts/hooks'
import { alertsBadgeCount } from '../../facades/billing/access-view'
import { useSignedInAccounts } from '../../facades/auth/accounts'
import { otherSignedInAccounts } from '../../lib/signed-in-accounts'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useFocusMode } from '../../providers/FocusModeProvider'
import { useShellState } from '../../providers/ShellStateContext'
import { AccountsSection } from './user-menu/AccountsSection'
import { PresenceControl } from './user-menu/PresenceControl'
import { StatusSection } from './user-menu/StatusSection'
import { DictationLauncher } from './user-menu/DictationLauncher'
import { lazyDoorway } from '../../hooks/lazy-doorway'
import { isDesktopApp } from '../../lib/desktop'
import { LanguageSelect } from '../../components/shared/LanguageSelect'
import { useLocalization } from '../../providers/LocalizationProvider'
import { useTranslation } from 'react-i18next'
import { isReactNativeWebView } from '../../lib/native-shell'

import { nativeAdminUpdateSnapshot, showNativeAdminUpdate, subscribeNativeAdminUpdate } from '../../lib/native-admin-cache'

const OpenNativeKelpie = lazyDoorway(() =>
  import('../../components/features/kelpie/OpenNativeKelpie').then((module) => module.OpenNativeKelpie))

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
// Accounts · Availability · Status · Alerts · News · Your settings · Send
// feedback · Debug · Sign out. Paired computers live under Your settings › Your
// computers. The accounts section is the person, the "+" that signs another
// account in beside them, and every other account signed in on this device.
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
  const alertsBadge = alertsBadgeCount(unreadAlerts, useShellState()?.billingReminder)
  const { language, setLanguage } = useLocalization()
  const { t } = useTranslation('accountMenu')
  const { t: tCommon } = useTranslation('common')
  const { t: tNative } = useTranslation('nativeShell')
  const update = useSyncExternalStore(subscribeNativeAdminUpdate, nativeAdminUpdateSnapshot, nativeAdminUpdateSnapshot)
  const { me } = useAuthSession()
  // Signing out of one of several accounts continues as the next one, so the
  // row says which account it ends.
  const signsOutOfOne = otherSignedInAccounts(useSignedInAccounts({ enabled: open }).data, me)
    .length > 0

  return (
    <Popover
      anchorRef={anchorRef}
      className="admin-account-menu"
      label={t('accountMenu')}
      layer={placement === 'topbar' && isReactNativeWebView() ? 'native' : undefined}
      onClose={onClose}
      open={open}
      placement={placement === 'topbar' ? 'bottom-end' : 'right'}
      role="menu"
    >
      <AccountsSection onClose={onClose} open={open} token={token} user={user} />

      <div className="admin-account-menu-divider" />

      <PresenceControl />

      <div className="admin-account-menu-divider" />

      <StatusSection onClose={onClose} />

      <div className="admin-account-menu-divider" />

      <label className="flex items-center justify-between gap-3 px-2.5 py-2 text-sm text-[color:var(--tx)]">
        <span>{t('language')}</span>
        <LanguageSelect value={language} onChange={setLanguage} />
      </label>

      <div className="admin-account-menu-divider" />

      <ScreenSlots layout={ActionMenu}>{{
        alerts: (
          <Link className="admin-account-menu-row" onClick={onClose} to="/alerts">
            <Bell aria-hidden="true" strokeWidth={2} />
            <span>{t('overhaul.alerts')}</span>
            {alertsBadge > 0 ? (
              <span aria-hidden={unreadAlerts === 0 ? true : undefined} className="ml-auto"
                aria-label={unreadAlerts > 0 ? t('overhaul.unreadAlerts', { count: unreadAlerts }) : undefined}>
                <UnreadBadge muted={focusModeEnabled} value={alertsBadge} />
              </span>
            ) : null}
          </Link>
        ),
        clients: (
                <Link className="admin-account-menu-row" onClick={onClose} to="/comms">
            <MessageSquare aria-hidden="true" strokeWidth={2} />
            <span>{t('overhaul.comms')}</span>
          </Link>
        ),
        news: (
          <button className="admin-account-menu-row" onClick={() => { onClose(); onNews() }} type="button">
            <Newspaper aria-hidden="true" strokeWidth={2} />
            <span>{t('overhaul.news')}</span>
            {newsUnreadCount > 0 ? (
              <span aria-label={t('overhaul.unreadNewsArticles', { count: newsUnreadCount })}
                className="news-unread-count ml-auto">{newsUnreadCount > 99 ? '99+' : newsUnreadCount}</span>
            ) : null}
          </button>
        ),
        update: (
          update.availableRelease ? <button
            aria-haspopup="dialog"
            className="admin-account-menu-row"
            disabled={update.updating}
            style={{ minHeight: 44 }}
            onClick={() => { onClose(); showNativeAdminUpdate() }}
            type="button"
          >
            <Download aria-hidden="true" strokeWidth={2} />
            <span>{tNative('adminUpdate.menuAction')}</span>
          </button> : null
        ),
        dictation: (
          <DictationLauncher onClose={onClose} />
        ),
        browser: isDesktopApp() ? (
          <Suspense fallback={null}><OpenNativeKelpie onMenuClose={onClose} /></Suspense>
        ) : null,
        settings: (
          <Link className="admin-account-menu-row" onClick={onClose} to="/settings">
            <Settings aria-hidden="true" strokeWidth={2} />
            <span>{t('overhaul.yourSettings')}</span>
          </Link>
        ),
        feedback: (
          <Link className="admin-account-menu-row" onClick={onClose} to="/feedback">
            <CircleHelp aria-hidden="true" strokeWidth={2} />
            <span>{t('overhaul.sendFeedback')}</span>
          </Link>
        ),
        debug: (
          user.superAdmin ? <button
            aria-haspopup="dialog"
            className="admin-account-menu-row"
            onClick={() => { onClose(); onDebug() }}
            type="button"
          >
            <Bug aria-hidden="true" strokeWidth={2} />
            <span>{tCommon('sessionDebug.shortTitle')}</span>
          </button> : null
        ),
      }}</ScreenSlots>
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
        <span className="min-w-0 truncate">
          {signsOutOfOne
            ? t('accounts.signOutOf', { email: user.email })
            : t('overhaul.signOut')}
        </span>
      </button>
    </Popover>
  )
}
