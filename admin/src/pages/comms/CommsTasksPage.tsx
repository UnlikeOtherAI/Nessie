import { useTranslation } from 'react-i18next'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { PageBody } from '../../components/shared/PageBody'
import { ClientTaskList } from '../../components/features/comms/tasks/ClientTaskList'
export const CommsTasksPage = () => {
  const { t } = useTranslation('commsCrm')
  return <div className="flex h-full min-h-0 flex-col"><ScreenHeader title={t('tasks.title')} />
    <PageBody><ClientTaskList /></PageBody></div>
}
