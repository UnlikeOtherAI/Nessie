import { useTranslation } from 'react-i18next'
import { TabBar } from '../../components/primitives/TabBar'
import { useTabParam } from '../../navigation/useTabParam'
import { OrganizationAdministrationGate } from '../settings/OrganizationAdministrationGate'
import { OrganizationAppearancePage } from '../settings/organization/OrganizationAppearancePage'
import { OrganizationProfilePage } from '../settings/organization/OrganizationProfilePage'

export const ORGANIZATION_TABS = ['profile', 'appearance'] as const

/**
 * Admin › Organisation: who the organisation is (its name and logo) and how it
 * looks (the palette it offers everyone). The connections it holds are Company
 * connections, and each team's call provider is on that team's page.
 */
export const OrganizationPage = () => {
  const { t } = useTranslation('settings')
  const { t: shellT } = useTranslation('shell')
  const [activeTab, setActiveTab] = useTabParam('tab', ORGANIZATION_TABS, 'profile')
  const host = {
    eyebrow: shellT('navigation.admin'),
    tabs: (
      <TabBar
        ariaLabel={t('organization.settingsSections')}
        items={[{ label: t('profile.title'), value: 'profile' }, { label: t('appearance.title'), value: 'appearance' }]}
        onChange={setActiveTab}
        value={activeTab}
      />
    ),
    title: t('organization.organisation'),
  }

  return (
    <OrganizationAdministrationGate host={host}>
      {activeTab === 'appearance'
        ? <OrganizationAppearancePage host={host} />
        : <OrganizationProfilePage host={host} />}
    </OrganizationAdministrationGate>
  )
}
