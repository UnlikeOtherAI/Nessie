import { useTranslation } from 'react-i18next'

import { EntryRefusal } from './EntryCard'

/** Shared recovery surface when the requested team's entry cannot complete. */
export const TeamEntryFailure = ({ onRetry }: { onRetry?: () => void }) => {
  const { t } = useTranslation('shell')
  return (
    <EntryRefusal message={t('tenantPortal.addressUnavailable')}>
      {onRetry ? <button className="admin-button admin-button-secondary" type="button" onClick={onRetry}>
        {t('tenantPortal.tryAgain')}
      </button> : null}
    </EntryRefusal>
  )
}
