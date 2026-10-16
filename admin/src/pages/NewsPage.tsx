import { useOpenRoute } from '../navigation/useOpenRoute'
import { useNavigationLayout } from '../navigation/mobile-shell'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'
import { Dialog } from '../components/shared/Dialog'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { NewsContent } from '../components/features/announcements/NewsContent'

// The account menu opens the same NewsContent in a Dialog on wide screens.
// This route owns the phone's full screen and direct links on every layout.
export const NewsPage = () => {
  const { t } = useTranslation('announcements')
  const layout = useNavigationLayout()
  const navigation = usePhoneNavigation()
  const location = useLocation()
  const navigate = useOpenRoute()
  const state = location.state
  const returnTo = state && typeof state === 'object' && 'returnTo' in state
    && typeof state.returnTo === 'string' ? state.returnTo : null

  const close = () => {
    if (navigation) navigation.back({ returnTo, fallback: '/settings' })
    else void navigate(returnTo ?? '/settings', { replace: true })
  }

  if (layout === 'split') {
    return (
      <Dialog
        onClose={close}
        open
        size="lg"
        title={t('newsTitle')}
      >
        <NewsContent />
      </Dialog>
    )
  }

  return (
    <section className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={t('newsTitle')} />
      <div className="min-h-0 flex-1 overflow-y-auto"><NewsContent /></div>
    </section>
  )
}
