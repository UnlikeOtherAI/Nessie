import { useTranslation } from 'react-i18next'
import { SettingsPanel } from '../../components/shared/SettingsPanel'

/** The shared Admin frame renders this home's entitlement-scoped doorways. */
export const SuperUsersPage = () => {
  const { t } = useTranslation('shell')
  return <SettingsPanel title={t('adminNav.adminNavigation.items.superUsers')}>{null}</SettingsPanel>
}
