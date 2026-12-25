import { chooseLocale, localeWords, type LocaleWords, type RelativeUnit, type Supported } from './locale'
import { HostPluralRules } from './plural'

type ListType = keyof LocaleWords['lists']
type ListStyle = keyof LocaleWords['lists'][ListType]

/** Spanish changes the word before the same sound: "Ana e Isabel", "siete u ocho". */
const joining = (locale: Supported, separator: string, next: string): string => {
  if (locale !== 'es') return separator
  if (separator === ' y ' && /^(?:i|hi(?![ae]))/i.test(next)) return ' e '
  if (separator === ' o ' && /^(?:o|ho|8|11(?: |$))/i.test(next)) return ' u '
  return separator
}

export class HostListFormat {
  private readonly locale: Supported
  private readonly separators: readonly string[]

  constructor(locales?: string | readonly string[], options: { type?: ListType; style?: ListStyle } = {}) {
    this.locale = chooseLocale(locales)
    this.separators = localeWords(this.locale).lists[options.type ?? 'conjunction'][options.style ?? 'long']
  }

  format(list: Iterable<string>): string {
    return this.formatToParts(list).map(part => part.value).join('')
  }

  formatToParts(list: Iterable<string>): Array<{ type: 'element' | 'literal'; value: string }> {
    const items = [...list]
    const [pair = '', middle = '', last = ''] = this.separators
    return items.flatMap((value, index) => {
      const element = { type: 'element' as const, value }
      if (index === 0) return [element]
      const separator = items.length === 2 ? pair : index < items.length - 1 ? middle : last
      return [{ type: 'literal' as const, value: joining(this.locale, separator, value) }, element]
    })
  }
}

export class HostRelativeTimeFormat {
  private readonly locale: Supported
  private readonly numbers: Intl.NumberFormat
  private readonly plural: HostPluralRules
  private readonly units: Record<string, RelativeUnit>
  private readonly auto: boolean

  constructor(locales?: string | readonly string[], options: Intl.RelativeTimeFormatOptions = {}) {
    this.locale = chooseLocale(locales)
    this.numbers = new Intl.NumberFormat(this.locale)
    this.plural = new HostPluralRules(this.locale)
    this.units = localeWords(this.locale).relative[options.style === 'long' || !options.style ? 'long' : 'short']
    this.auto = options.numeric === 'auto'
  }

  format(value: number, unit: Intl.RelativeTimeFormatUnit): string {
    const words = this.units[unit.replace(/s$/, '')]
    if (!words) throw new RangeError(`Invalid unit argument for format() '${unit}'`)
    const own = this.auto ? words.words[String(value)] : undefined
    if (own !== undefined) return own
    const forms = value < 0 || Object.is(value, -0) ? words.past : words.future
    const form = forms[this.plural.select(value)] ?? forms.other ?? '{0}'
    return form.replace('{0}', this.numbers.format(Math.abs(value)))
  }

  resolvedOptions() {
    return { locale: this.locale, numeric: this.auto ? 'auto' : 'always' }
  }
}

export class HostDisplayNames {
  private readonly names: Record<string, string>
  private readonly type: string
  private readonly fallback: 'code' | 'none'

  constructor(locales: string | readonly string[] | undefined, options: Intl.DisplayNamesOptions) {
    const words = localeWords(chooseLocale(locales))
    this.type = options.type
    this.fallback = options.fallback ?? 'code'
    if (options.type !== 'region' && options.type !== 'language') {
      throw new RangeError(`Intl.DisplayNames has no ${options.type} names in this app`)
    }
    this.names = options.type === 'region' ? words.regions : words.languages
  }

  of(code: string): string | undefined {
    const own = this.type === 'region' ? this.names[code.toUpperCase()] : this.language(code)
    return own ?? (this.fallback === 'code' ? code : undefined)
  }

  private language(tag: string): string | undefined {
    const [language = '', ...rest] = tag.split('-')
    return this.names[[language.toLowerCase(), ...rest].join('-')] ?? this.names[language.toLowerCase()]
  }
}
