import { useTranslation } from 'react-i18next'

/** A help doorway without a purchase link, including inside App Store apps. */
export const BillingSupportLink = () => {
  const { t } = useTranslation('billing')
  return <a className="admin-button admin-button-secondary max-w-full whitespace-normal justify-self-start"
    href="mailto:support@nessie.works">{t('recovery.contactSupport')}</a>
}
