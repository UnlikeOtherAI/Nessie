import { lazy, Suspense } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation, useSearchParams } from 'react-router-dom'
import { T3LocalSessionView } from '../dev/T3LocalSessionView'

const ResolvedExecutorSessionWatch = lazy(() => import('./ResolvedExecutorSessionWatch')
  .then(module => ({ default: module.ResolvedExecutorSessionWatch })))

export type ExecutorSessionWatchProps = {
  backLabel: string
  executorId: string
  onBack: () => void
  sessionId: string
  /** Where Close returns to once the work is on its way out. */
  onClosed?: () => void
}

/** Local T3 has its own admission. Other sources resolve before mounting a reader. */
export const ExecutorSessionWatch = (props: ExecutorSessionWatchProps) => {
  const { pathname } = useLocation()
  const [query] = useSearchParams()
  const sourceParam = query.get('source')
  const { t } = useTranslation('executors')
  if (sourceParam === 'local-t3' || pathname.startsWith('/dev/t3/')) {
    return <T3LocalSessionView executorId={props.executorId} sessionId={props.sessionId} onBack={props.onBack} />
  }
  return <Suspense fallback={<p role="status">{t('session.loading')}</p>}>
    <ResolvedExecutorSessionWatch {...props} sourceParam={sourceParam} />
  </Suspense>
}
