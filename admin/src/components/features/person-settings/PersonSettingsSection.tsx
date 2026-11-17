import { PERSON_COLOURS, type PersonColour } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { SettingsGroup, SettingsRow } from '../../shared/SettingsRows'
import { FormOfAddressField } from './FormOfAddressField'
import { PersonColourChoice } from './PersonColourChoice'

/**
 * Settings › Profile: the person's colour and what agents call them, the work
 * doorway to the same two settings the family's Me page draws
 * (docs/standards/person-settings.md).
 */
export const PersonSettingsSection = () => {
  const { t } = useTranslation('settings')
  const names = Object.fromEntries(PERSON_COLOURS.map((colour) =>
    [colour, t(`personSettings.colours.${colour}`)])) as Record<PersonColour, string>
  return (
    <SettingsGroup description={t('personSettings.description')} title={t('personSettings.title')}>
      <SettingsRow description={t('personSettings.colourHint')} layout="stacked" title={t('personSettings.colour')}>
        <PersonColourChoice labels={{ ariaLabel: t('personSettings.colour'), names, saveFailed: t('personSettings.colourFailed') }} />
      </SettingsRow>
      <SettingsRow layout="stacked" title={t('personSettings.formOfAddress')}>
        <FormOfAddressField
          labels={{
            label: t('personSettings.formOfAddressLabel'),
            hint: t('personSettings.formOfAddressHint'),
            placeholder: t('personSettings.formOfAddressPlaceholder'),
            save: t('personSettings.save'),
            saved: t('personSettings.saved'),
            saveFailed: t('personSettings.formOfAddressFailed'),
          }}
        />
      </SettingsRow>
    </SettingsGroup>
  )
}
