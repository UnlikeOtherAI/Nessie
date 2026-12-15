import { useNavigationLayout } from '../navigation/mobile-shell'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { useBack } from '../navigation/useBack'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { NewsDialog } from '../components/features/announcements/NewsDialog'
import { NewsReader } from '../components/features/announcements/NewsReader'

// The account menu opens the same reader in a Dialog on wide screens.
// This route owns the phone's full screen and direct links on every layout.
export const NewsPage = () => {
  const { t } = useTranslation('announcements')
  const layout = useNavigationLayout()
  const location = useLocation()
  const state = location.state
  const returnTo = state && typeof state === 'object' && 'returnTo' in state
    && typeof state.returnTo === 'string' ? state.returnTo : null

  const close = useBack('/settings', { returnTo })

  if (layout === 'split') {
    return <NewsDialog onClose={close} routeTabs />
  }

  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={t('newsTitle')} />
      <NewsReader routeTabs />
    </section>
  )
}
