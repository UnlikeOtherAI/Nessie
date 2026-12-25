/**
 * Writes the words the hosted Admin screens need from `Intl` and Hermes does not have
 * (src/admin-host/browser/intl/data.json), and what ICU itself answers with them (answers.json), which the
 * tests compare with. Both come from the ICU data of the Node that runs this, in one run, so a test never
 * depends on the ICU of the Node that runs the test. Run it again to take the words of a newer ICU.
 *
 *   node scripts/generate-admin-intl.mjs
 */
import { writeFileSync } from 'node:fs'

const LOCALES = ['cs', 'de', 'en-GB', 'en-US', 'es', 'fr', 'it']
const UNITS = ['second', 'minute', 'hour', 'day', 'week', 'month', 'quarter', 'year']
/** One number of each plural form any of the languages has. */
const SAMPLES = [1, 2, 5, 1.5, 1_000_000]
const LETTERS = [...'abcdefghijklmnopqrstuvwxyz']
const PAIRS = LETTERS.flatMap(first => LETTERS.map(second => first + second))
const TAGS = ['en-GB', 'en-US', 'es-419', 'fr-CA', 'pt-BR', 'pt-PT', 'zh-Hans', 'zh-Hant', 'yue', 'fil', 'haw']

const named = (locale, type, codes) => {
  const names = new Intl.DisplayNames([locale], { type, fallback: 'none' })
  return Object.fromEntries(codes.flatMap(code => {
    const name = names.of(code)
    return name ? [[code, name]] : []
  }))
}

const relativeTime = (locale, unit, style) => {
  const always = new Intl.RelativeTimeFormat(locale, { style })
  const auto = new Intl.RelativeTimeFormat(locale, { style, numeric: 'auto' })
  const plural = new Intl.PluralRules(locale)
  const template = value => always.formatToParts(value, unit)
    .map((part, index, parts) => part.type === 'literal' ? part.value
      : parts.findIndex(item => item.unit) === index ? '{0}' : '').join('')
  const forms = sign => Object.fromEntries(SAMPLES.map(value => [plural.select(value), template(sign * value)]))
  const words = Object.fromEntries([-2, -1, 0, 1, 2].flatMap(value => {
    const text = auto.format(value, unit)
    return text === always.format(value, unit) ? [] : [[value, text]]
  }))
  return { past: forms(-1), future: forms(1), words }
}

const LIST_TYPES = ['conjunction', 'disjunction', 'unit']
const LIST_STYLES = ['long', 'short', 'narrow']

/** What stands between two items, between the first of more, and before the last. */
const separators = (locale, type, style) => {
  const format = new Intl.ListFormat(locale, { type, style })
  const between = list => format.formatToParts(list).filter(part => part.type === 'literal').map(part => part.value)
  const [pair] = between(['X', 'Y'])
  const [first, middle, last] = between(['W', 'X', 'Y', 'Z'])
  if (first !== middle || format.format(['X', 'Y']) !== `X${pair}Y`) {
    throw new Error(`${locale} ${type} ${style} lists need more than three separators`)
  }
  return [pair, middle, last]
}

const locales = Object.fromEntries(LOCALES.map(locale => [locale, {
  regions: named(locale, 'region', PAIRS.map(pair => pair.toUpperCase())),
  languages: named(locale, 'language', [...PAIRS, ...TAGS]),
  relative: Object.fromEntries(['long', 'short'].map(style => [style,
    Object.fromEntries(UNITS.map(unit => [unit, relativeTime(locale, unit, style)]))])),
  lists: Object.fromEntries(LIST_TYPES.map(type => [type,
    Object.fromEntries(LIST_STYLES.map(style => [style, separators(locale, type, style)]))])),
}]))

const PLURAL_VALUES = [
  ...Array(31).keys(), 80, 81, 100, 101, 102, 103, 111, 112, 113, 121, 800, 1000, 1_000_000, 2_000_000,
]
/** Spanish words that change the word before them, and words that only look as if they did. */
const LISTS = [
  [], ['Ana'], ['Ana', 'Isabel'], ['Ana', 'Otto'], ['Ana', 'hombre'], ['Ana', 'hijo'], ['Ana', 'hiato'], ['7', '8'],
  ['10', '11'], ['10', '110'], ['Ana', 'Eva', 'Pablo'], ['a', 'b', 'c', 'hielo'], ['a', 'b', 'c', 'India'],
]
/** Below a thousand, so the answer has no digit group, which the running engine writes. */
const TIMES = [-21, -5, -2, -1, 0, 1, 2, 5]
const each = (...lists) => lists.reduce((all, list) => all.flatMap(row => list.map(item => [...row, item])), [[]])

const answers = {
  icu: process.versions.icu,
  plurals: each(LOCALES, ['cardinal', 'ordinal']).map(([locale, type]) => {
    const rules = new Intl.PluralRules(locale, { type })
    const values = type === 'cardinal' ? [...PLURAL_VALUES, 0.5, 1.5, 2.25] : PLURAL_VALUES
    return { locale, type, categories: rules.resolvedOptions().pluralCategories,
      forms: values.map(value => [value, rules.select(value)]) }
  }),
  lists: each(LOCALES, LIST_TYPES, LIST_STYLES).map(([locale, type, style]) => {
    const format = new Intl.ListFormat(locale, { type, style })
    return { locale, type, style, texts: LISTS.map(list => [list, format.format(list)]) }
  }),
  times: each(LOCALES, ['long', 'short'], ['auto', 'always'], UNITS).map(([locale, style, numeric, unit]) => {
    const format = new Intl.RelativeTimeFormat(locale, { style, numeric })
    return { locale, style, numeric, unit, texts: TIMES.map(value => [value, format.format(value, unit)]) }
  }),
  names: each(LOCALES, [['region', ['CZ', 'GB', 'US', 'XK']], ['language', ['cs', 'pt', 'en-GB', 'zh-Hans']]])
    .map(([locale, [type, codes]]) => {
      const names = new Intl.DisplayNames(locale, { type })
      return { locale, type, texts: codes.map(code => [code, names.of(code)]) }
    }),
  numbers: each(LOCALES, [{}, { style: 'currency', currency: 'EUR' }, { style: 'percent' }], [0, 1.1, -1.1, 1234567.89])
    .map(([locale, options, value]) => {
      const format = new Intl.NumberFormat(locale, options)
      const decimal = new Intl.NumberFormat(locale).formatToParts(1.1).find(part => part.type === 'decimal').value
      return { locale, text: format.format(value), decimal, parts: format.formatToParts(value) }
    }),
}

const write = (name, value) => writeFileSync(
  new URL(`../src/admin-host/browser/intl/${name}`, import.meta.url), `${JSON.stringify(value)}\n`)
write('data.json', { timeZones: Intl.supportedValuesOf('timeZone'), locales })
write('answers.json', answers)
