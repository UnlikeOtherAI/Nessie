import { useTranslation } from 'react-i18next'
import { LANGUAGES, isLanguage, type Language } from '../../i18n/languages'
import { Select, type ControlSize } from './FormControls'

/** The account menu and in-context language editor share the same supported choices. */
export const LanguageSelect = ({ value, onChange, size = 'compact', className = 'max-w-[150px]' }: {
  value: Language; onChange: (language: Language) => void; size?: ControlSize; className?: string
}) => {
  const { t } = useTranslation('accountMenu')
  return <Select aria-label={t('language')} className={className} size={size} value={value}
    onChange={event => { if (isLanguage(event.target.value)) onChange(event.target.value) }}>
    {LANGUAGES.map(option => <option key={option.code} value={option.code}>
      {option.emoji} {option.nativeName}
    </option>)}
  </Select>
}
