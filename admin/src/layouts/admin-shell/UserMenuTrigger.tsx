import { userDisplayLabel } from '../../lib/user-display-label'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useEffect, useRef, useState } from 'react'

import { UserAvatar, useResolvedAvatarUrl } from '../../components/shared/UserAvatar'
import { Dialog } from '../../components/shared/Dialog'
import { SessionDebugCode } from '../../components/shared/SessionDebugCode'
import { NewsContent } from '../../components/features/announcements/NewsContent'
import { useNewsSummary } from '../../facades/announcements/hooks'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import { useAfterIdle } from '../../hooks/useAfterIdle'
import { useDataUrl } from '../../hooks/useDataUrl'
import { useMyAvatarRevision } from '../../facades/auth/hooks'
import { isReactNativeWebView } from '../../lib/native-shell'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useFocusMode } from '../../providers/FocusModeProvider'
import { useLocalization } from '../../providers/LocalizationProvider'
import { useUserPresence } from '../../providers/PresenceProvider'
import { UserMenuPopover, type UserMenuPopoverPlacement } from './UserMenuPopover'
import { useTransientMenu } from './TransientMenuContext'
import { useTranslation } from 'react-i18next'

type UserMenuTriggerProps = {
  className?: string
  nativeShellBridge?: boolean
  onLogout: () => void
  placement?: UserMenuPopoverPlacement
  ringColor?: string
}

type NativePhoneAccountWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void }
  __nessieToggleAccountMenu?: () => void
}

// The desktop rail is the canonical account control. Other shells only change
// where its menu opens; its avatar, presence badges, and actions stay identical.
export const UserMenuTrigger = ({
  className,
  nativeShellBridge = false,
  onLogout,
  placement = 'rail',
  ringColor = 'var(--rail)',
}: UserMenuTriggerProps) => {
  const { t } = useTranslation('accountMenu')
  const { me, token } = useAuthSession()
  const navigate = useOpenRoute()
  const layout = useNavigationLayout()
  const avatarButtonRef = useRef<HTMLButtonElement>(null)
  const { close, isOpen: menuOpen, toggle } = useTransientMenu()
  // News only feeds the unread dot and the menu's count: it waits for the
  // first idle moment, or for the menu if somebody opens it before then.
  const idle = useAfterIdle()
  const news = useNewsSummary({ enabled: idle || menuOpen })
  const [newsOpen, setNewsOpen] = useState(false)
  const [debugOpen, setDebugOpen] = useState(false)
  const { focusModeEnabled } = useFocusMode()
  const { language } = useLocalization()
  // Follows a profile-photo change made on the settings page: the relay URL is
  // fixed, so without this the account button keeps the browser-cached image.
  const avatarRevision = useMyAvatarRevision()
  const selfPresence = useUserPresence(me?.user.id)
  // The same picture this trigger draws, re-read as bytes the native shell can
  // render. Posting `me.user.avatarUrl` sent it the last source in the chain,
  // so the native header showed initials for anyone whose picture comes from
  // UnlikeOtherAI or a local upload.
  const resolvedAvatarUrl = useResolvedAvatarUrl(
    {
      avatarAttachmentId: me?.user.avatarAttachmentId ?? undefined,
      avatarUrl: me?.user.avatarUrl ?? undefined,
      revision: avatarRevision,
      userId: me?.user.id,
    },
    token,
  )
  const nativeAvatarUrl = useDataUrl(
    nativeShellBridge && resolvedAvatarUrl?.startsWith('blob:') ? resolvedAvatarUrl : null,
  )

  const openNews = () => {
    if (layout === 'single') navigate('/news')
    else setNewsOpen(true)
  }


  useEffect(() => {
    if (!nativeShellBridge || !isReactNativeWebView()) return undefined
    const target = window as NativePhoneAccountWindow
    target.__nessieToggleAccountMenu = toggle
    return () => {
      delete target.__nessieToggleAccountMenu
    }
  }, [nativeShellBridge, toggle])

  useEffect(() => {
    if (!nativeShellBridge || !isReactNativeWebView() || !me) return
    ;(window as NativePhoneAccountWindow).ReactNativeWebView?.postMessage(
      JSON.stringify({
        type: 'nessie:account',
        userAvatarUrl: resolvedAvatarUrl?.startsWith('blob:') ? nativeAvatarUrl : resolvedAvatarUrl,
        userName: me.user.displayName,
        userPresence: selfPresence?.state ?? 'offline',
        userFocusMode: focusModeEnabled,
        language,
        userStatusEmoji: selfPresence?.statusEmoji ?? null,
      }),
    )
  }, [
    focusModeEnabled,
    language,
    me,
    nativeAvatarUrl,
    nativeShellBridge,
    resolvedAvatarUrl,
    selfPresence?.state,
    selfPresence?.statusEmoji,
  ])

  if (!me) return null

  return (
    <>
      <button
        aria-haspopup="menu"
        aria-label={t('accountMenu')}
        className={[
          'rounded-md transition-shadow',
          className ?? '',
          // The native avatar lives above the WebView. Its hidden web anchor
          // must be fixed to the top-right of that viewport: Tailwind's
          // `relative` wins over `fixed` when both classes are present.
          nativeShellBridge
            ? 'pointer-events-none fixed right-3 top-0 z-[69] h-px w-px opacity-0'
            : 'relative',
          menuOpen
            ? 'ring-2 ring-[color:var(--accent)]'
            : 'hover:ring-2 hover:ring-[color:var(--overlay)]',
        ].join(' ')}
        onClick={toggle}
        ref={avatarButtonRef}
        title={userDisplayLabel(me.user.displayName)}
        type="button"
      >
        <UserAvatar
          avatarAttachmentId={me.user.avatarAttachmentId}
          avatarUrl={me.user.avatarUrl}
          displayName={userDisplayLabel(me.user.displayName)}
          focusPresence={focusModeEnabled}
          revision={avatarRevision}
          ringColor={ringColor}
          showPresence
          showStatus
          size={32}
          token={token}
          userId={me.user.id}
        />
        {news.data && news.data.unreadCount > 0 && !news.data.notificationsMuted ? (
          <span aria-hidden="true" className="news-account-dot" />
        ) : null}
      </button>
      <UserMenuPopover
        anchorRef={avatarButtonRef}
        onClose={close}
        onLogout={onLogout}
        onNews={openNews}
        onDebug={() => setDebugOpen(true)}
        newsUnreadCount={news.data?.unreadCount ?? 0}
        open={menuOpen}
        placement={placement}
        token={token}
        user={me.user}
      />
      {me.user.superAdmin ? <SessionDebugCode open={debugOpen} onClose={() => setDebugOpen(false)} /> : null}
      {newsOpen ? (
        <Dialog onClose={() => setNewsOpen(false)} open size="lg" title={t('overhaul.news', { ns: 'accountMenu' })}>
          <NewsContent />
        </Dialog>
      ) : null}
    </>
  )
}
