import { X } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'

import { Select } from '../../shared/FormControls'

export const CLIENT_LANGUAGE_CHOICES = [
  'ar', 'bn', 'cs', 'da', 'de', 'el', 'en', 'en-GB', 'en-US', 'es', 'fi', 'fr',
  'he', 'hi', 'hu', 'id', 'it', 'ja', 'ko', 'ms', 'nl', 'no', 'pl', 'pt',
  'pt-BR', 'ro', 'ru', 'sk', 'sv', 'th', 'tr', 'uk', 'ur', 'vi', 'zh', 'zh-CN',
  'zh-TW',
] as const

export const languageName = (tag: string, locale: string): string => {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(tag) ?? tag
  } catch {
    return tag
  }
}

/** Broad language matching keeps `en` and `en-GB` in the same operator lane. */
export const sharesBaseLanguage = (left: string, right: string): boolean =>
  left.split('-', 1)[0]?.toLowerCase() === right.split('-', 1)[0]?.toLowerCase()

/** ICU calls the und language "root"; Clients presents the translated unknown label instead. */
export const translationSourceLanguageName = (
  tag: string,
  locale: string,
  unknownLanguage: string,
): string => tag === 'und' ? unknownLanguage : languageName(tag, locale)

/** A language tag's likely region gives bilingual message text a compact visual cue. */
export const languageFlagEmoji = (tag: string): string | null => {
  if (tag === 'und') return null
  try {
    const region = new Intl.Locale(tag).maximize().region?.toUpperCase()
    if (!region || region.length !== 2) return null
    const letters = [...region]
    if (letters.some((letter) => letter < 'A' || letter > 'Z')) return null
    return String.fromCodePoint(...letters.map((letter) => 0x1F1E6 + letter.charCodeAt(0) - 65))
  } catch {
    return null
  }
}

/**
 * The languages someone speaks as chips, each with its remove button, then
 * one compact "+ Add a language" select (docs/plans/2026-10-15-clients-ui-simplification.md §4).
 * Every press is a change the caller saves at once; there is no Save. The
 * caller draws the visible row label; `label` names the group for a reader.
 */
export const LanguagePicker = ({ disabled = false, label, onChange, value }: {
  disabled?: boolean
  label: string
  onChange: (languages: string[]) => void
  value: string[]
}) => {
  const { t, i18n } = useTranslation('comms')
  const choices = useMemo(() => CLIENT_LANGUAGE_CHOICES
    .filter((language) => !value.includes(language))
    .map((language) => ({ language, name: languageName(language, i18n.language) }))
    .sort((left, right) => left.name.localeCompare(right.name, i18n.language)), [i18n.language, value])
  return (
    <div aria-label={label} className="flex min-w-0 flex-wrap items-center gap-2" role="group">
      {value.map((language) => (
        <span className="inline-flex min-h-8 items-center gap-1 rounded-full bg-[color:var(--overlay)] pl-3 pr-1 text-sm"
          key={language}>
          {languageName(language, i18n.language)}
          {!disabled ? (
            <button aria-label={t('translation.removeLanguage', { language: languageName(language, i18n.language) })}
              className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-[color:var(--hover)]"
              onClick={() => onChange(value.filter((item) => item !== language))} type="button">
              <X aria-hidden="true" className="h-3.5 w-3.5" />
            </button>
          ) : <span aria-hidden="true" className="w-2" />}
        </span>
      ))}
      {disabled && value.length === 0 ? (
        <span className="text-sm text-[color:var(--tx3)]">{t('translation.noLanguages')}</span>
      ) : null}
      {!disabled && choices.length > 0 ? (
        <Select aria-label={t('translation.addLanguage')} onChange={(event) => {
          if (event.target.value) onChange([...value, event.target.value])
          event.target.value = ''
        }} size="compact" value="">
          <option value="">{`+ ${t('translation.addLanguage')}`}</option>
          {choices.map(({ language, name }) => <option key={language} value={language}>{name}</option>)}
        </Select>
      ) : null}
    </div>
  )
}
