import { chooseLocale, type Supported } from './locale'

type Rule = Intl.LDMLPluralRule
/** `n` is the number, `i` its integer digits and `v` how many decimals are shown (CLDR plural operands). */
type Operands = { n: number; i: number; v: number }

const millions = ({ i, v }: Operands): boolean => v === 0 && i !== 0 && i % 1_000_000 === 0

const CARDINAL: Record<string, { rules: Rule[]; select: (operands: Operands) => Rule }> = {
  cs: { rules: ['one', 'few', 'many', 'other'], select: ({ i, v }) =>
    v !== 0 ? 'many' : i === 1 ? 'one' : i >= 2 && i <= 4 ? 'few' : 'other' },
  de: { rules: ['one', 'other'], select: ({ i, v }) => i === 1 && v === 0 ? 'one' : 'other' },
  en: { rules: ['one', 'other'], select: ({ i, v }) => i === 1 && v === 0 ? 'one' : 'other' },
  es: { rules: ['one', 'many', 'other'], select: operands =>
    operands.n === 1 ? 'one' : millions(operands) ? 'many' : 'other' },
  fr: { rules: ['one', 'many', 'other'], select: operands =>
    operands.i === 0 || operands.i === 1 ? 'one' : millions(operands) ? 'many' : 'other' },
  it: { rules: ['one', 'many', 'other'], select: operands =>
    operands.i === 1 && operands.v === 0 ? 'one' : millions(operands) ? 'many' : 'other' },
}

const ORDINAL: Record<string, { rules: Rule[]; select: (operands: Operands) => Rule }> = {
  en: { rules: ['one', 'two', 'few', 'other'], select: ({ n }) => {
    const teen = n % 100 >= 11 && n % 100 <= 13
    return teen ? 'other' : n % 10 === 1 ? 'one' : n % 10 === 2 ? 'two' : n % 10 === 3 ? 'few' : 'other'
  } },
  fr: { rules: ['one', 'other'], select: ({ n }) => n === 1 ? 'one' : 'other' },
  it: { rules: ['many', 'other'], select: ({ n }) => [8, 11, 80, 800].includes(n) ? 'many' : 'other' },
}

const operandsOf = (value: number, minimumDecimals: number): Operands => {
  const n = Math.abs(value)
  const [whole = '0', decimals = ''] = String(n).split('.')
  return { n, i: Number(whole), v: Math.max(decimals.length, minimumDecimals) }
}

export class HostPluralRules {
  private readonly locale: Supported
  private readonly type: 'cardinal' | 'ordinal'
  private readonly minimumFractionDigits: number

  constructor(locales?: string | readonly string[], options: Intl.PluralRulesOptions = {}) {
    this.locale = chooseLocale(locales)
    this.type = options.type ?? 'cardinal'
    this.minimumFractionDigits = options.minimumFractionDigits ?? 0
  }

  static supportedLocalesOf(locales: string | readonly string[]): string[] {
    return typeof locales === 'string' ? [locales] : [...locales]
  }

  select(value: number): Rule {
    return this.own()?.select(operandsOf(value, this.minimumFractionDigits)) ?? 'other'
  }

  resolvedOptions() {
    return { locale: this.locale, type: this.type, pluralCategories: this.own()?.rules ?? ['other'] }
  }

  private own() {
    return (this.type === 'cardinal' ? CARDINAL : ORDINAL)[this.locale.split('-')[0] ?? 'en']
  }
}
