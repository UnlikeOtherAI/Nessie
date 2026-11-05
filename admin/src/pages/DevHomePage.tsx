import { useTranslation } from 'react-i18next'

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
  const { query, tasks } = useDevTasks()
  const live = devLiveCount(tasks)
  const loading = query.isPending
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader title={t('title')} />
      <PageBody>
        <div className="mx-auto grid max-w-prose gap-3 py-10 text-center">
          <h2 className="text-lg font-medium text-[color:var(--tx)]">
            {loading ? t('home.loading') : live ? t('home.pick', { count: live }) : t('home.nothing')}
          </h2>
          <p className="text-sm text-[color:var(--tx2)]">
            {loading ? '' : live ? t('home.pickBody') : t('home.nothingBody')}
          </p>
          {!loading && !live ? (
            <p className="text-sm text-[color:var(--tx3)]">{t('home.readOnly')}</p>
          ) : null}
        </div>
      </PageBody>
    </div>
  )
}
