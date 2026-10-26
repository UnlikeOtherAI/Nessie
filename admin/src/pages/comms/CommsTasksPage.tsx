import { useTranslation } from 'react-i18next'
import { ScreenHeader } from '../../components/shared/ScreenHeader'
import { PageBody, PageFooter } from '../../components/shared/PageBody'
import { PaginationFooter } from '../../components/shared/PaginationFooter'
import { ClientTaskList, useClientTaskRows } from '../../components/features/comms/tasks/ClientTaskList'
export const CommsTasksPage = () => {
  const { t } = useTranslation('commsCrm')
  const rows = useClientTaskRows()
  return <div className="flex h-full min-h-0 flex-col"><ScreenHeader title={t('tasks.title')} />
    <PageBody><ClientTaskList rows={rows} /></PageBody>
    <PageFooter><PaginationFooter {...rows} /></PageFooter></div>
}
