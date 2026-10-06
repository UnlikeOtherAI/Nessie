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

/**
 * Navigation style, colours and text size are stacked rather than sub-tabbed:
 * each is one short group of choices, so the page is sections, not tabs. The
 * navigation style leads, because it decides how the rest of the app is laid
 * out.
 */
export const AppearancePage = () => {
  const { t } = useTranslation('settings')
  const [uploadOpen, setUploadOpen] = useState(false)
  const { data: settings } = useThemeSettings()
  const canUpload = settings?.canManageTeam || settings?.canManageOrganization
  const { me } = useAuthSession()
  const context = `${me?.user.id}:${me?.context.teamId}`
  useEffect(() => setUploadOpen(false), [context])
  return (
    <SettingsPanel eyebrow={t('security.yourSettings')} title={t('appearance.title')}
      actions={canUpload ? [{ id: 'upload-theme', label: t('appearance.custom.upload'),
        primary: true, priority: 0, onSelect: () => setUploadOpen(true) }] : []}>
      <div className="grid gap-4">
        <NavigationStylePanel />
        <ColoursPanel key={context} />
        <TypePanel />
        <AppIconPanel />
      </div>
      {uploadOpen && settings ? <UploadThemeDialog open onClose={() => setUploadOpen(false)}
        canManageOrganization={settings.canManageOrganization} canManageTeam={settings.canManageTeam} /> : null}
    </SettingsPanel>
  )
}
