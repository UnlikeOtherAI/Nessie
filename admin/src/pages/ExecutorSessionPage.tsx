import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { ExecutorSessionWatch } from '../components/features/executors/ExecutorSessionWatch'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'

/**
 * The computer-management address for one session, opened from Computers ›
 * Sessions and from a computer's own Sessions tab, so Back returns to
 * whichever it came from. The screen is Dev's — one `ExecutorSessionWatch`,
 * which both addresses render; a second implementation of it would be the
 * defect Rule zero names.
 */
export const ExecutorSessionPage = () => {
  const { executorId = '', sessionId = '' } = useParams()
  const { t } = useTranslation('executors')
  const navigation = usePhoneNavigation()
  return (
    <ExecutorSessionWatch
      backLabel={t('session.back')}
      executorId={executorId}
      onBack={() => navigation?.performBack()}
      sessionId={sessionId}
    />
  )
}
