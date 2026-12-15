import { useTranslation } from 'react-i18next'
import { useFontScale, type FontScale } from '../../../providers/FontScaleProvider'
import { TabBar } from '../../../components/primitives/TabBar'
import { SettingsGroup, SettingsRow } from '../../../components/shared/SettingsRows'

const PREVIEW_SIZE: Record<FontScale, string> = {
  small: '14px',
  medium: '16px',
  large: '18px',
}

export const TypePanel = () => {
  const { t } = useTranslation('settings')
  const { fontScale, scales, setFontScale } = useFontScale()

  return (
    <SettingsGroup title={t('appearance.textSize.group')}>
      <SettingsRow
        description={t('appearance.textSize.description')}
        title={t('appearance.textSize.title')}
      >
        <TabBar<FontScale>
          ariaLabel={t('appearance.textSize.title')}
          items={scales.map((option) => ({
            icon: <span aria-hidden="true" className="leading-none text-[color:var(--tx2)]"
              style={{ fontSize: PREVIEW_SIZE[option.id] }}>Aa</span>,
            label: t(`appearance.textSizes.${option.id}.label`),
            value: option.id,
          }))}
          onChange={setFontScale}
          role="radiogroup"
          size="sm"
          value={fontScale}
        />
      </SettingsRow>
    </SettingsGroup>
  )
}
