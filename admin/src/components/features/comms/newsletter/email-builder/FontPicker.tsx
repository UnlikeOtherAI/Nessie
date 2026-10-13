import { useTranslation } from 'react-i18next'

import { Select } from '../../../../shared/FormControls'
import { FormField } from '../../../../shared/FormField'
import { GOOGLE_FONTS, fallbackName, fontStack, type FontCategory } from '../email-fonts'
import { useGoogleFont } from './EmailRender'

const CATEGORIES: FontCategory[] = ['sans-serif', 'serif', 'display', 'handwriting', 'monospace']

/**
 * The email's font, from Google Fonts, grouped the way Google groups them.
 * The line under it says what readers whose mail app ignores web fonts will
 * see instead, so nobody is surprised by Gmail.
 */
export const FontPicker = ({ onChange, value }: { onChange: (family: string) => void; value: string }) => {
  const { t } = useTranslation('commsNewsletter')
  useGoogleFont(value)
  return (
    <div className="grid gap-2">
      <FormField help={t('builder.style.fontFallback', { fallback: fallbackName(value) })} label={t('builder.style.font')}>
        <Select onChange={(event) => onChange(event.target.value)} value={value}>
          {CATEGORIES.map((category) => (
            <optgroup key={category} label={t(`builder.style.fontCategory.${category}`)}>
              {GOOGLE_FONTS.filter((font) => font.category === category).map((font) => (
                <option key={font.family} value={font.family}>{font.family}</option>
              ))}
            </optgroup>
          ))}
        </Select>
      </FormField>
      <p className="rounded border border-[color:var(--sep)] px-3 py-2 text-base" style={{ fontFamily: fontStack(value) }}>
        {t('builder.style.fontSample')}
      </p>
    </div>
  )
}
