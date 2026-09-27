export const LANGUAGES = [
  { code: 'en-GB', emoji: '🇬🇧', nativeName: 'English (UK)' },
  { code: 'en-US', emoji: '🇺🇸', nativeName: 'English (US)' },
  { code: 'cs', emoji: '🇨🇿', nativeName: 'Čeština' },
  { code: 'de', emoji: '🇩🇪', nativeName: 'Deutsch' },
  { code: 'fr', emoji: '🇫🇷', nativeName: 'Français' },
  { code: 'it', emoji: '🇮🇹', nativeName: 'Italiano' },
  { code: 'es', emoji: '🇪🇸', nativeName: 'Español' },
] as const

export type Language = (typeof LANGUAGES)[number]['code']
export const DEFAULT_LANGUAGE: Language = 'en-GB'

export const isLanguage = (value: unknown): value is Language =>
  typeof value === 'string' && LANGUAGES.some((language) => language.code === value)

/** Use the first supported language in the browser's ordered UI preferences. */
export const languageFromInterface = (locales: readonly string[]): Language | null => {
  for (const value of locales) {
    const [base, ...subtags] = value.trim().replaceAll('_', '-').toLowerCase().split('-')
    if (base === 'en') return subtags.includes('us') ? 'en-US' : 'en-GB'
    if (base === 'cs' || base === 'de' || base === 'fr' || base === 'it' || base === 'es') {
      return base
    }
  }
  return null
}

/** Country is only a fallback when the browser offers no supported UI language. */
export const languageFromCountry = (country: unknown): Language | null => {
  if (typeof country !== 'string') return null
  const code = country.trim().toUpperCase()
  if (code === 'US') return 'en-US'
  if (code === 'GB' || code === 'IE' || code === 'AU' || code === 'NZ') return 'en-GB'
  if (code === 'CZ') return 'cs'
  if (code === 'DE' || code === 'AT' || code === 'LI') return 'de'
  if (code === 'FR' || code === 'MC') return 'fr'
  if (code === 'IT' || code === 'SM' || code === 'VA') return 'it'
  if ([
    'ES', 'MX', 'AR', 'BO', 'CL', 'CO', 'CR', 'CU', 'DO', 'EC', 'GT', 'HN',
    'NI', 'PA', 'PY', 'PE', 'SV', 'UY', 'VE',
  ].includes(code)) return 'es'
  return null
}
