import { useTranslation } from 'react-i18next'
import { usePhoneNavigation } from '../layouts/admin-shell/PhoneNavigationProvider'
import { ExecutorHostSessionList } from '../components/features/executors/ExecutorHostSessionList'
import { ScreenHeader } from '../components/shared/ScreenHeader'

export const ExecutorSessionsPage = () => {
  const { t } = useTranslation('executors')
  const navigation = usePhoneNavigation()
  return <div className="flex h-full min-h-0 flex-col">
    <ScreenHeader title={t('sessions.title')} eyebrow={t('sessions.computers')} backLabel={t('sessions.backComputers')}
      onBack={() => navigation?.performBack()} subtitle={t('sessions.subtitle')} />
    <div className="overflow-y-auto px-[var(--page-gutter)] py-4">
      <ExecutorHostSessionList />
    </div>
  </div>
}
