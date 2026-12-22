import { useTranslation } from 'react-i18next'
import { useState, useEffect } from 'react'
import { useAuthSession } from '../../providers/AuthSessionProvider'
import { useThemeSettings } from '../../facades/organization/themes'
import { UploadThemeDialog } from '../../components/features/settings/UploadThemeDialog'
import { AppIconPanel } from './appearance/AppIconPanel'
import { ColoursPanel } from './appearance/ColoursPanel'
import { NavigationStylePanel } from './appearance/NavigationStylePanel'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { TypePanel } from './appearance/TypePanel'
import { TabBar } from '../../components/primitives/TabBar'
import { useTabParam } from '../../navigation/useTabParam'
import { SectionsPanel } from './appearance/SectionsPanel'
import { AgentPortraitsSettings } from '../../components/features/agent-portraits/AgentPortraitsSettings'

// Agent portraits is the one tab that is the team's rather than the person's:
// how the team's agents look, chosen by its organisation's owners and admins
// and read by everybody else (docs/standards/scoped-settings.md).
export const APPEARANCE_TABS = ['colours', 'sections', 'styles', 'portraits'] as const

export const AppearancePage = () => {
  const { t } = useTranslation('settings')
  const [tab, selectTab] = useTabParam('tab', APPEARANCE_TABS, 'colours')
  const [uploadOpen, setUploadOpen] = useState(false)
  const { data: settings } = useThemeSettings()
  const canUpload = settings?.canManageTeam || settings?.canManageOrganization
  const { me } = useAuthSession()
  const context = `${me?.user.id}:${me?.context.teamId}`
  useEffect(() => setUploadOpen(false), [context])
  return (
    <SettingsPanel title={t('appearance.title')}>
      <div className="settings-content-stack">
        <div><TabBar ariaLabel={t('appearance.title')} idPrefix="appearance"
          items={APPEARANCE_TABS.map(value => ({ value, label: t(`appearance.tabs.${value}`) }))}
          onChange={selectTab} value={tab} /></div>
        <div aria-labelledby={`appearance-tab-${tab}`} id={`appearance-tabpanel-${tab}`} role="tabpanel">
          {tab === 'colours' ? <ColoursPanel key={context} onUpload={canUpload ? () => setUploadOpen(true) : undefined} /> : null}
          {tab === 'sections' ? <SectionsPanel key={context} /> : null}
          {tab === 'styles' ? <div className="settings-content-stack"><NavigationStylePanel /><TypePanel /><AppIconPanel /></div> : null}
          {tab === 'portraits' ? <AgentPortraitsSettings key={context} /> : null}
        </div>
      </div>
      {uploadOpen && settings ? <UploadThemeDialog open onClose={() => setUploadOpen(false)}
        canManageOrganization={settings.canManageOrganization} canManageTeam={settings.canManageTeam} /> : null}
    </SettingsPanel>
  )
}
