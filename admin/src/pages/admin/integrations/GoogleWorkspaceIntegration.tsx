import { Link, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

/** Google authorization has one home, under Personal. */
export const GoogleWorkspaceIntegration = () => {
  const { t } = useTranslation('settingsConnections')
  const { state } = useLocation()
  return <Link className="admin-button admin-button-primary" to="/settings/google" state={state}>{t('googlePage.manage')}</Link>
}
