import { useTranslation } from 'react-i18next'
import { isLanguage, type Language } from '../../i18n/languages'
import { interfaceLanguages } from '../../i18n/interface-languages'
import { useTeamInterface } from '../../facades/team/interface'
import { Select, type ControlSize } from './FormControls'

/**
 * The account menu and in-context language editor share the same supported
 * choices; a family offers the languages its interface is published in.
 */
export const LanguageSelect = ({ value, onChange, size = 'compact', className = 'max-w-[150px]' }: {
  value: Language; onChange: (language: Language) => void; size?: ControlSize; className?: string
}) => {
  const { t } = useTranslation('accountMenu')
  const languages = interfaceLanguages(useTeamInterface())
  return <Select aria-label={t('language')} className={className} size={size} value={value}
    onChange={event => { if (isLanguage(event.target.value)) onChange(event.target.value) }}>
    {languages.map(option => <option key={option.code} value={option.code}>
      {option.emoji} {option.nativeName}
    </option>)}
  </Select>
}
