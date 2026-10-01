import { Notice } from '../../../primitives/Notice'
import { useTranslation } from 'react-i18next'

/**
 * Why the shared configuration stays fixed while personal model selection remains available. A lead-in inside the
 * ordinary tabs rather than a screen of its own: the reader sees the same
 * sections everyone else sees, and is told why they are inert.
 */
export const BuiltInAgentNote = () => {
  const { t } = useTranslation('agentPage')
  return (
  <Notice size="sm" tone="neutral">
    <span className="font-medium text-[color:var(--tx)]">{t('builtIn.provided')}.</span>{' '}
    {t('builtIn.description')}
  </Notice>
  )
}
