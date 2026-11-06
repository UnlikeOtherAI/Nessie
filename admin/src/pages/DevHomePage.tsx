import { useTranslation } from 'react-i18next'

import { useExecutors } from '../facades/executors/hooks'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { COMPUTERS_PATH } from '../navigation/computers'
import { devLiveCount } from '../lib/dev-work'
import { PageBody } from '../components/shared/PageBody'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useDevTasks } from '../facades/executors/dev-tasks'

/**
 * Dev with nothing picked. On a wide layout the column beside it is the
 * section, so this pane only has to say which of the two states the reader is
 * in: work is running and they should pick one, or no computer they can reach
 * is doing anything and here is why that might be.
 */
export const DevHomePage = () => {
  const { t } = useTranslation('dev')
  const { hasMore, query, tasks } = useDevTasks()
  const computers = useExecutors()
  const openRoute = useOpenRoute()
  const none = computers.isSuccess && computers.data.length === 0
  const live = devLiveCount(tasks)
  const loading = query.isPending
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={t('title')} />
      <PageBody>
        <div className="mx-auto grid max-w-prose gap-3 py-10 text-center">
          <h2 className="text-lg font-medium text-[color:var(--tx)]">
            {loading ? t('home.loading') : none ? t('home.connectTitle') : hasMore ? t('home.browse')
              : live ? t('home.pick', { count: live }) : t('home.nothing')}
          </h2>
          <p className="text-sm text-[color:var(--tx2)]">
            {loading ? '' : none ? t('home.connectBody') : live || hasMore ? t('home.pickBody') : t('home.nothingBody')}
          </p>
          {none ? <button type="button" className="admin-button admin-button-primary justify-self-center"
            onClick={() => openRoute(`${COMPUTERS_PATH}?create=private`)}>{t('home.connect')}</button> : null}
        </div>
      </PageBody>
    </div>
  )
}
