import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { ExecutorSessionWatch } from '../components/features/executors/ExecutorSessionWatch'
import { useOpenRoute } from '../navigation/useOpenRoute'
import { usePhoneNavigation } from '../navigation/PhoneNavigationContext'

/**
 * Dev's address for one piece of coding work. The screen itself is the one
 * `ExecutorSessionWatch`, which a computer's own Sessions tab opens too; only
 * where Back goes differs, and Close sends the reader back to the column
 * because the work it was watching is on its way out.
 */
export const DevSessionPage = () => {
  const { executorId = '', sessionId = '' } = useParams()
  const { t } = useTranslation('dev')
  const navigation = usePhoneNavigation()
  const navigate = useOpenRoute()
  return (
    <ExecutorSessionWatch
      backLabel={t('watch.back')}
      executorId={executorId}
      onBack={() => navigation ? navigation.performBack() : void navigate('/dev', { replace: true })}
      onClosed={() => void navigate('/dev', { replace: true })}
      sessionId={sessionId}
    />
  )
}
