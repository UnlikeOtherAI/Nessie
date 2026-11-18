import { useTranslation } from 'react-i18next'

/**
 * What anybody but a safeguarding reviewer sees on Super users › Safeguarding:
 * who can open it, and nothing of what is in it. The server refuses every read
 * the page would make, so no case data is ever requested.
 */
export const SafeguardingRefusal = () => {
  const { t } = useTranslation('safeguarding')
  return (
    <p className="py-10 text-center text-sm text-[color:var(--tx3)]" data-testid="safeguarding-refused">
      {t('refused')}
    </p>
  )
}
