import { useTranslation } from 'react-i18next'
import { AppIconPanel } from './appearance/AppIconPanel'
import { ColoursPanel } from './appearance/ColoursPanel'
import { SettingsPanel } from '../../components/shared/SettingsPanel'
import { TypePanel } from './appearance/TypePanel'

/**
 * Colours and text size are stacked rather than sub-tabbed: each is one short
 * group of choices, and a page with fewer than three concerns has sections,
 * not tabs.
 */
export const AppearancePage = () => {
  const { t } = useTranslation('settings')
  return (
    <SettingsPanel eyebrow={t('security.yourSettings')} title={t('appearance.title')}>
      <div className="grid gap-4">
        <ColoursPanel />
        <TypePanel />
        <AppIconPanel />
      </div>
    </SettingsPanel>
  )
}
