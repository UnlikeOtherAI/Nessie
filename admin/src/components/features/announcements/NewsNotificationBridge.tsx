import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { appRoutePath } from '../../../lib/team-path'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useNewsSummary } from '../../../facades/announcements/hooks'
import { useAfterIdle } from '../../../hooks/useAfterIdle'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useToasts } from '../../../providers/ToastProvider'

// A publication is one global record, so each account observes it through its
// own read marker. No per-organisation alert fan-out or duplicate DM is made.
export const NewsNotificationBridge = () => {
  const { t } = useTranslation('announcements')
  // The first answer only sets the baseline, so it can wait for idle like the
  // account badge reading the same query.
  const news = useNewsSummary({ enabled: useAfterIdle() }).data
  const { me } = useAuthSession()
  const { pathname } = useLocation()
  const navigate = useOpenRoute()
  const { pushToast } = useToasts()
  const latestSeen = useRef<string | null>(null)
  const accountId = useRef<string | null>(null)
  const initialized = useRef(false)
  const newest = news?.articles[0]

  useEffect(() => {
    if (accountId.current !== (me?.user.id ?? null)) {
      accountId.current = me?.user.id ?? null
      initialized.current = false
      latestSeen.current = null
    }
    if (!news) return
    const publication = newest ? `${newest.id}:${newest.publicationVersion}` : ''
    if (initialized.current && publication !== latestSeen.current
      && news.unreadCount > 0 && !news.notificationsMuted && pathname !== '/news') {
      pushToast({
        title: t('notificationTitle'),
        body: newest?.title ?? t('notificationFallback'),
        onOpen: () => navigate('/news', {
          state: { returnTo: appRoutePath(`${window.location.pathname}${window.location.search}${window.location.hash}`) },
        }),
      })
    }
    initialized.current = true
    latestSeen.current = publication
  }, [me?.user.id, navigate, news, newest, pathname, pushToast, t])

  return null
}
