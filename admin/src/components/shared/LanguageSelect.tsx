import { useTranslation } from 'react-i18next'
import { LANGUAGES, isLanguage, type Language } from '../../i18n/languages'

/** The account menu and in-context language editor share the same supported choices. */
export const LanguageSelect = ({ value, onChange, className = 'admin-input admin-input-compact max-w-[150px]' }: {
  value: Language; onChange: (language: Language) => void; className?: string
}) => {
  const { t } = useTranslation('accountMenu')
  return <select aria-label={t('language')} className={className} value={value}
    onChange={event => { if (isLanguage(event.target.value)) onChange(event.target.value) }}>
    {LANGUAGES.map(option => <option key={option.code} value={option.code}>
      {option.emoji} {option.nativeName}
    </option>)}
  </select>
}
