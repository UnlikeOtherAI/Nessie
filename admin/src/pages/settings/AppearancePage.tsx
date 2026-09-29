import { useTranslation } from 'react-i18next'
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
  return (
    <SettingsPanel eyebrow={t('security.yourSettings')} title={t('appearance.title')}>
      <div className="grid gap-4">
        <NavigationStylePanel />
        <ColoursPanel />
        <TypePanel />
        <AppIconPanel />
      </div>
    </SettingsPanel>
  )
}
