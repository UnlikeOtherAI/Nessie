// Every language nessie.works is published in.
//
// British English is the default and lives at the root; every other language
// lives under its own lowercase code (`/cs`, `/en-us`, `/ja`). One language,
// one page set — there is no Swiss French or Austrian German. The single
// exception is English, where British and American spelling both ship.
//
// `code` is the URL segment and the catalog directory. `tag` is the BCP 47
// tag written to `<html lang>` and `hreflang`.

export type LocaleCode =
  | 'en-gb' | 'en-us' | 'ar' | 'bg' | 'bs' | 'ca' | 'cs' | 'da' | 'de' | 'el' | 'es' | 'et' | 'fi'
  | 'fr' | 'ga' | 'hi' | 'hr' | 'hu' | 'id' | 'is' | 'it' | 'ja' | 'ko' | 'lt' | 'lv' | 'mk' | 'mt'
  | 'nl' | 'no' | 'pl' | 'pt' | 'ro' | 'ru' | 'sk' | 'sl' | 'sq' | 'sr' | 'sv' | 'tr' | 'uk' | 'zh'

export type Locale = {
  code: LocaleCode
  tag: string
  /** The language's own name for itself — what a speaker looks for in a list. */
  name: string
  /** The English name, so a search in English finds it too. */
  english: string
  flag: string
  dir: 'ltr' | 'rtl'
}

const ltr = (code: LocaleCode, tag: string, name: string, english: string, flag: string): Locale => ({
  code, dir: 'ltr', english, flag, name, tag,
})

export const DEFAULT_LOCALE: LocaleCode = 'en-gb'

export const LOCALES: readonly Locale[] = [
  ltr('en-gb', 'en-GB', 'English (UK)', 'English (UK)', '🇬🇧'),
  ltr('en-us', 'en-US', 'English (US)', 'English (US)', '🇺🇸'),
  { code: 'ar', dir: 'rtl', english: 'Arabic', flag: '🇸🇦', name: 'العربية', tag: 'ar' },
  ltr('bg', 'bg', 'Български', 'Bulgarian', '🇧🇬'),
  ltr('bs', 'bs', 'Bosanski', 'Bosnian', '🇧🇦'),
  // No regional-indicator flag exists for Catalonia; Andorra is the one
  // country whose sole official language is Catalan.
  ltr('ca', 'ca', 'Català', 'Catalan', '🇦🇩'),
  ltr('cs', 'cs', 'Čeština', 'Czech', '🇨🇿'),
  ltr('da', 'da', 'Dansk', 'Danish', '🇩🇰'),
  ltr('de', 'de', 'Deutsch', 'German', '🇩🇪'),
  ltr('el', 'el', 'Ελληνικά', 'Greek', '🇬🇷'),
  ltr('es', 'es', 'Español', 'Spanish', '🇪🇸'),
  ltr('et', 'et', 'Eesti', 'Estonian', '🇪🇪'),
  ltr('fi', 'fi', 'Suomi', 'Finnish', '🇫🇮'),
  ltr('fr', 'fr', 'Français', 'French', '🇫🇷'),
  ltr('ga', 'ga', 'Gaeilge', 'Irish', '🇮🇪'),
  ltr('hi', 'hi', 'हिन्दी', 'Hindi', '🇮🇳'),
  ltr('hr', 'hr', 'Hrvatski', 'Croatian', '🇭🇷'),
  ltr('hu', 'hu', 'Magyar', 'Hungarian', '🇭🇺'),
  ltr('id', 'id', 'Bahasa Indonesia', 'Indonesian', '🇮🇩'),
  ltr('is', 'is', 'Íslenska', 'Icelandic', '🇮🇸'),
  ltr('it', 'it', 'Italiano', 'Italian', '🇮🇹'),
  ltr('ja', 'ja', '日本語', 'Japanese', '🇯🇵'),
  ltr('ko', 'ko', '한국어', 'Korean', '🇰🇷'),
  ltr('lt', 'lt', 'Lietuvių', 'Lithuanian', '🇱🇹'),
  ltr('lv', 'lv', 'Latviešu', 'Latvian', '🇱🇻'),
  ltr('mk', 'mk', 'Македонски', 'Macedonian', '🇲🇰'),
  ltr('mt', 'mt', 'Malti', 'Maltese', '🇲🇹'),
  ltr('nl', 'nl', 'Nederlands', 'Dutch', '🇳🇱'),
  ltr('no', 'nb', 'Norsk', 'Norwegian', '🇳🇴'),
  ltr('pl', 'pl', 'Polski', 'Polish', '🇵🇱'),
  ltr('pt', 'pt', 'Português', 'Portuguese', '🇵🇹'),
  ltr('ro', 'ro', 'Română', 'Romanian', '🇷🇴'),
  ltr('ru', 'ru', 'Русский', 'Russian', '🇷🇺'),
  ltr('sk', 'sk', 'Slovenčina', 'Slovak', '🇸🇰'),
  ltr('sl', 'sl', 'Slovenščina', 'Slovenian', '🇸🇮'),
  ltr('sq', 'sq', 'Shqip', 'Albanian', '🇦🇱'),
  // Latin script: what Serbian business sites mostly publish in, and readable
  // across Serbia and Montenegro.
  ltr('sr', 'sr-Latn', 'Srpski', 'Serbian', '🇷🇸'),
  ltr('sv', 'sv', 'Svenska', 'Swedish', '🇸🇪'),
  ltr('tr', 'tr', 'Türkçe', 'Turkish', '🇹🇷'),
  ltr('uk', 'uk', 'Українська', 'Ukrainian', '🇺🇦'),
  ltr('zh', 'zh-Hans', '简体中文', 'Chinese (Simplified)', '🇨🇳'),
]

const byCode = new Map(LOCALES.map((locale) => [locale.code, locale]))

export const isLocaleCode = (value: unknown): value is LocaleCode =>
  typeof value === 'string' && byCode.has(value as LocaleCode)

export const localeFor = (code: LocaleCode): Locale => byCode.get(code) ?? byCode.get(DEFAULT_LOCALE)!

/** The locale a path belongs to: its first segment when that is a locale code, else the default. */
export const localeFromPath = (pathname: string): LocaleCode => {
  const first = pathname.split('/')[1]?.toLowerCase()
  return first && first !== DEFAULT_LOCALE && isLocaleCode(first) ? first : DEFAULT_LOCALE
}

/** The path prefix a locale's pages live under: nothing for the default. */
export const localePrefix = (code: LocaleCode): string => (code === DEFAULT_LOCALE ? '' : `/${code}`)
