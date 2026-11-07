import { useTranslation } from 'react-i18next'
import { TeamOpeningCard } from '../components/primitives/TeamOpeningCard'

/** The composition root supplies presentation to the appearance providers. */
export const AppearancePending = ({ error = false, onRetry }: { error?: boolean; onRetry?: () => void }) => {
  const { t } = useTranslation(['common', 'shell'])
  return <TeamOpeningCard message={error ? t('forms.serviceUnavailable', { ns: 'common' }) : ''}>
    {error ? <button className="underline" type="button" onClick={onRetry}>
      {t('tenantPortal.tryAgain', { ns: 'shell' })}
    </button> : <span className="team-opening__pending" aria-hidden="true" />}
  </TeamOpeningCard>
}
