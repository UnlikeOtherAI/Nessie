import { useTranslation } from 'react-i18next'

/** Shared recovery surface when the requested team's entry cannot complete. */
export const TeamEntryFailure = ({ onRetry }: { onRetry?: () => void }) => {
  const { t } = useTranslation('shell')
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-4 p-6">
      <p role="alert">{t('tenantPortal.addressUnavailable')}</p>
      {onRetry ? <button className="underline" type="button" onClick={onRetry}>
        {t('tenantPortal.tryAgain')}
      </button> : null}
    </main>
  )
}
