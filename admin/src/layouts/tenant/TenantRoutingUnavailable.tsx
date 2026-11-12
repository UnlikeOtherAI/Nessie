import { useTranslation } from 'react-i18next'

import { EntryRefusal } from '../../components/primitives/EntryCard'

/** The address could not be resolved at all, so no router exists to show anything else. */
export const TenantRoutingUnavailable = ({ retry }: { retry: () => void }) => {
  const { t } = useTranslation('shell')
  const { t: common } = useTranslation('common')
  return (
    <EntryRefusal message={common('forms.accessUnavailable')}>
      <button className="admin-button admin-button-primary" onClick={retry} type="button">
        {t('tenantPortal.tryAgain')}
      </button>
    </EntryRefusal>
  )
}
