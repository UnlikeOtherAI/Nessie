import data from './data.json'

export type Supported = keyof typeof data.locales
type Forms = Partial<Record<Intl.LDMLPluralRule, string>>
export type RelativeUnit = { past: Forms; future: Forms; words: Record<string, string> }
export type LocaleWords = {
  regions: Record<string, string>
  languages: Record<string, string>
  relative: Record<'long' | 'short', Record<string, RelativeUnit>>
  /** What stands between two items, between the first of more, and before the last. Czech keeps "a" with the next. */
  lists: Record<'conjunction' | 'disjunction' | 'unit', Record<'long' | 'short' | 'narrow', readonly string[]>>
}

export const { timeZones } = data
export const localeWords = (locale: Supported): LocaleWords => data.locales[locale] as LocaleWords

const supported = Object.keys(data.locales) as Supported[]
/** What a bare language means, as in CLDR's likely subtags. */
const REGIONS: Record<string, string> = { cs: 'CZ', de: 'DE', en: 'US', es: 'ES', fr: 'FR', it: 'IT' }

const match = (wanted: string): Supported | undefined => {
  if (/^en$/i.test(wanted)) return 'en-US'
  return supported.find(locale => locale.toLowerCase() === wanted.toLowerCase())
    // Any other English is closer to the British catalogue: "a, b and c".
    ?? supported.find(locale => locale.split('-')[0] === wanted.split('-')[0]?.toLowerCase())
}

/** The first locale with words, or the device's, or British English, which is Nessie's default. */
export const chooseLocale = (wanted?: string | readonly string[] | Intl.Locale): Supported => {
  const list = wanted === undefined ? [] : Array.isArray(wanted) ? wanted : [String(wanted)]
  for (const locale of [...list, Intl.DateTimeFormat().resolvedOptions().locale]) {
    const found = match(String(locale))
    if (found) return found
  }
  return 'en-GB'
}

/** Only the parts of a language tag Admin reads: the language, the region and the likely region. */
export class HostLocale {
  readonly baseName: string
  readonly language: string
  readonly region: string | undefined

  constructor(tag: string) {
    const [language = '', ...rest] = tag.split('-u-')[0]?.split('-') ?? []
    if (!/^[a-z]{2,8}$/i.test(language)) throw new RangeError(`Incorrect locale information provided: ${tag}`)
    this.language = language.toLowerCase()
    this.region = rest.find(part => /^(?:[a-z]{2}|\d{3})$/i.test(part))?.toUpperCase()
    this.baseName = [this.language, ...rest].join('-')
  }

  maximize(): HostLocale {
    const region = REGIONS[this.language]
    return this.region || !region ? this : new HostLocale(`${this.baseName}-${region}`)
  }

  toString(): string {
    return this.baseName
  }
}
