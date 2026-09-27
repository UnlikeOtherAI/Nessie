import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { UserAvatar, useResolvedAvatarUrl } from '../../components/shared/UserAvatar'
import { Dialog } from '../../components/shared/Dialog'
import { SessionDebugDialog } from '../../components/shared/SessionDebugDialog'
import { NewsContent } from '../../components/features/announcements/NewsContent'
import { useNews } from '../../facades/announcements/hooks'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import { useDataUrl } from '../../lib/native-shell-avatar'
import { useMyAvatarRevision } from '../../facades/auth/hooks'
import { isReactNativeWebView } from '../../lib/native-shell'
import { buildSessionDebugDump } from '../../lib/session-debug-export'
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
  __nessieToggleFocusMode?: () => void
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
  const { t: tCommon } = useTranslation('common')
  const { me, token } = useAuthSession()
  const navigate = useNavigate()
  const layout = useNavigationLayout()
  const news = useNews()
  const [newsOpen, setNewsOpen] = useState(false)
  const [debugOpen, setDebugOpen] = useState(false)
  const [debugCopied, setDebugCopied] = useState(false)
  const debugDump = useMemo(() => debugOpen ? buildSessionDebugDump(me) : '', [debugOpen, me])
  const { focusModeEnabled, toggleFocusMode, updating: focusModeUpdating } = useFocusMode()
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
  const avatarButtonRef = useRef<HTMLButtonElement>(null)
  const { close, isOpen: menuOpen, toggle } = useTransientMenu()

  const openNews = () => {
    if (layout === 'single') navigate('/news')
    else setNewsOpen(true)
  }

  const copyDebug = () => {
    void navigator.clipboard
      .writeText(debugDump)
      .then(() => setDebugCopied(true))
      .catch(() => setDebugCopied(false))
  }

  useEffect(() => {
    if (!nativeShellBridge || !isReactNativeWebView()) return undefined
    const target = window as NativePhoneAccountWindow
    target.__nessieToggleAccountMenu = toggle
    target.__nessieToggleFocusMode = () => {
      if (!focusModeUpdating) toggleFocusMode()
    }
    return () => {
      delete target.__nessieToggleAccountMenu
      delete target.__nessieToggleFocusMode
    }
  }, [focusModeUpdating, nativeShellBridge, toggle, toggleFocusMode])

  useEffect(() => {
    if (!nativeShellBridge || !isReactNativeWebView() || !me) return
    ;(window as NativePhoneAccountWindow).ReactNativeWebView?.postMessage(
      JSON.stringify({
        type: 'nessie:account',
        userAvatarUrl: nativeAvatarUrl ?? resolvedAvatarUrl ?? null,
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
        title={me.user.displayName}
        type="button"
      >
        <UserAvatar
          avatarAttachmentId={me.user.avatarAttachmentId}
          avatarUrl={me.user.avatarUrl}
          displayName={me.user.displayName}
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
        onDebug={() => { setDebugCopied(false); setDebugOpen(true) }}
        newsUnreadCount={news.data?.unreadCount ?? 0}
        open={menuOpen}
        placement={placement}
        token={token}
        user={me.user}
      />
      <SessionDebugDialog
        actionLabel={debugCopied ? tCommon('sessionDebug.copied') : tCommon('sessionDebug.copy')}
        actionMinWidth="10rem"
        description={tCommon('sessionDebug.description')}
        onAction={copyDebug}
        onClose={() => setDebugOpen(false)}
        open={debugOpen}
        readOnly
        selectOnFocus
        textareaLabel={tCommon('sessionDebug.jsonLabel')}
        title={tCommon('sessionDebug.title')}
        value={debugDump}
      />
      {newsOpen ? (
        <Dialog onClose={() => setNewsOpen(false)} open size="lg" title={t('overhaul.news', { ns: 'accountMenu' })}>
          <NewsContent />
        </Dialog>
      ) : null}
    </>
  )
}
