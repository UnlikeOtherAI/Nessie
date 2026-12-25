import { userDisplayLabel } from '../../lib/user-display-label'
import { useOpenRoute } from '../../navigation/useOpenRoute'
import { useDismissOnRouteChange } from '../../navigation/useDismissOnRouteChange'
import { Suspense, useRef, useState } from 'react'

import { UserAvatar } from '../../components/shared/UserAvatar'
import { Skeleton } from '../../components/primitives/Skeleton'
import { useNews } from '../../facades/announcements/hooks'
import { useNavigationLayout } from '../../navigation/mobile-shell'
import { lazyDoorway } from '../../hooks/lazy-doorway'
import { useAfterIdle } from '../../hooks/useAfterIdle'
import { useMyAvatarRevision } from '../../facades/auth/hooks'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useFocusMode } from '../../providers/FocusModeProvider'
import { UserMenuPopover, type UserMenuPopoverPlacement } from './UserMenuPopover'
import { useTransientMenu } from './TransientMenuContext'
import { useTranslation } from 'react-i18next'

// News opens from the menu, so its code loads when the menu is reached
// (docs/standards/admin/first-load.md).
const NewsDialog = lazyDoorway(() =>
  import('../../components/features/announcements/NewsDialog').then((module) => module.NewsDialog))
const SessionDebugCode = lazyDoorway(() =>
  import('../../components/shared/SessionDebugCode').then((module) => module.SessionDebugCode))

type UserMenuTriggerProps = {
  className?: string
  onLogout: () => void
  placement?: UserMenuPopoverPlacement
  ringColor?: string
}

export const UserMenuTrigger = ({
  className,
  onLogout,
  placement = 'rail',
  ringColor = 'var(--rail)',
}: UserMenuTriggerProps) => {
  const { t } = useTranslation('accountMenu')
  const { me, token } = useAuthSession()
  const navigate = useOpenRoute()
  const layout = useNavigationLayout()
  const avatarButtonRef = useRef<HTMLButtonElement>(null)
  const accountMenu = useTransientMenu()
  const menuOpen = accountMenu.isOpen
  const idle = useAfterIdle()
  const news = useNews({ enabled: idle || menuOpen })
  const [newsOpen, setNewsOpen] = useState(false)
  const [debugOpen, setDebugOpen] = useState(false)
  useDismissOnRouteChange(() => {
    setNewsOpen(false)
    setDebugOpen(false)
  })
  const { focusModeEnabled } = useFocusMode()
  const avatarRevision = useMyAvatarRevision()

  const openNews = () => {
    if (layout === 'single') navigate('/news')
    else setNewsOpen(true)
  }

  if (!me) return null

  return (
    <>
      <button
        aria-haspopup="menu"
        aria-label={t('accountMenu')}
        className={[
          'relative rounded-md transition-shadow',
          className ?? '',
          menuOpen
            ? 'ring-2 ring-[color:var(--accent)]'
            : 'hover:ring-2 hover:ring-[color:var(--overlay)]',
        ].join(' ')}
        onClick={accountMenu.toggle}
        onFocus={NewsDialog.preload}
        onPointerEnter={NewsDialog.preload}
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
        onClose={accountMenu.close}
        onLogout={onLogout}
        onNews={openNews}
        onDebug={() => setDebugOpen(true)}
        newsUnreadCount={news.data?.unreadCount ?? 0}
        open={menuOpen}
        placement={placement}
        token={token}
        user={me.user}
      />
      {me.user.superAdmin && debugOpen ? (
        <Suspense fallback={null}>
          <SessionDebugCode open={debugOpen} onClose={() => setDebugOpen(false)} />
        </Suspense>
      ) : null}
      {newsOpen ? (
        <Suspense fallback={<Skeleton className="sr-only" variant="feed" />}>
          <NewsDialog onClose={() => setNewsOpen(false)} />
        </Suspense>
      ) : null}
    </>
  )
}
