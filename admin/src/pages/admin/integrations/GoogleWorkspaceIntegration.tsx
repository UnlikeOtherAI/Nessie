import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'

/** Google authorization has one home, under Personal. */
export const GoogleWorkspaceIntegration = () => {
  const { t } = useTranslation('settingsConnections')
  return <Link className="admin-button admin-button-primary" to="/settings/google">{t('googlePage.manage')}</Link>
}
