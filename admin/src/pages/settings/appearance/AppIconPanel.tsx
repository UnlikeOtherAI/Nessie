import { useTranslation } from 'react-i18next'
import { SettingsGroup, SettingsRow } from '../../../components/shared/SettingsRows'
import {
  requestNativeAppIcon,
  useNativeAppIcon,
  type AppIconVariant,
} from '../../../facades/native-app-icon'

const OPTIONS: Array<{ id: AppIconVariant; label: string; src: string }> = [
  { id: 'dark', label: 'dark', src: '/app-icon-dark.png' },
  { id: 'light', label: 'light', src: '/app-icon-light.png' },
]

/**
 * The Home Screen icon, offered only inside an iOS build that can switch it.
 * The selection follows what the phone reports, not the tap: iOS may refuse.
 */
export const AppIconPanel = () => {
  const { t } = useTranslation('settings')
  const { available, icon } = useNativeAppIcon()
  if (!available) return <SettingsGroup title={t('appearance.appIcon.group')}>
    <SettingsRow description={t('appearance.appIcon.availableInApp')} title={t('appearance.appIcon.title')}>
      {null}
    </SettingsRow>
  </SettingsGroup>

  return (
    <SettingsGroup title={t('appearance.appIcon.group')}>
      <SettingsRow
        description={t('appearance.appIcon.description')}
        title={t('appearance.appIcon.title')}
      >
        <div aria-label={t('appearance.appIcon.title')} className="flex items-center gap-2" role="group">
          {OPTIONS.map((option) => {
            const selected = icon === option.id
            return (
              <button key={option.id} aria-pressed={selected}
                aria-label={t(`appearance.appIcon.${option.label}`)}
                className={`settings-choice-button${selected ? ' is-selected' : ''}`}
                onClick={() => requestNativeAppIcon(option.id)} type="button">
                <img alt="" className="h-7 w-7 rounded-[22%]" src={option.src} />
              </button>
            )
          })}
        </div>
      </SettingsRow>
    </SettingsGroup>
  )
}
