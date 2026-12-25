import assert from 'node:assert/strict'
import { test } from 'node:test'

import answers from './answers.json'
import { HostLocale } from './locale'
import { splitNumber } from './number-parts'
import { HostPluralRules } from './plural'
import { formattingWhole } from './whole-numbers'
import { HostDisplayNames, HostListFormat, HostRelativeTimeFormat } from './words'

/** What ICU answered in the run of scripts/generate-admin-intl.mjs that also wrote data.json. */
type Answers = {
  plurals: Array<{ locale: string; type: 'cardinal' | 'ordinal'; categories: string[]; forms: Array<[number, string]> }>
  lists: Array<{
    locale: string; type: 'conjunction' | 'disjunction' | 'unit'; style: 'long' | 'short' | 'narrow'
    texts: Array<[string[], string]>
  }>
  times: Array<{
    locale: string; style: 'long' | 'short'; numeric: 'auto' | 'always'; unit: Intl.RelativeTimeFormatUnit
    texts: Array<[number, string]>
  }>
  names: Array<{ locale: string; type: 'region' | 'language'; texts: Array<[string, string]> }>
  numbers: Array<{ locale: string; text: string; decimal: string; parts: Intl.NumberFormatPart[] }>
}
const icu = answers as unknown as Answers

test('an engine that takes no BigInt formats one, and is never given a rounded amount', () => {
  const engine = new Intl.NumberFormat('en-US')
  const format = formattingWhole(value => {
    if (typeof value === 'bigint') throw new TypeError('Cannot convert BigInt to number')
    return engine.format(value)
  })
  assert.equal(format(50_000n), '50,000')
  assert.equal(format(-4_503_599_627_370_496n), '-4,503,599,627,370,496')
  assert.equal(format(1.5), '1.5')
  assert.equal(format(9_007_199_254_740_993n), '9007199254740993')
})

test('plural forms match ICU', () => {
  for (const { locale, type, categories, forms } of icu.plurals) {
    const own = new HostPluralRules(locale, { type })
    for (const [value, form] of forms) assert.equal(own.select(value), form, `${locale} ${type} ${value}`)
    assert.deepEqual([...own.resolvedOptions().pluralCategories].sort(), [...categories].sort(), `${locale} ${type}`)
  }
})

test('lists match ICU, with its no-break spaces', () => {
  for (const { locale, type, style, texts } of icu.lists) {
    const own = new HostListFormat(locale, { type, style })
    for (const [list, text] of texts) assert.equal(own.format(list), text, `${locale} ${type} ${style} ${list.join()}`)
  }
  assert.equal(new HostListFormat('cs').format(['Ana', 'Isabel']), 'Ana a\u00a0Isabel')
})

test('relative times match ICU', () => {
  for (const { locale, style, numeric, unit, texts } of icu.times) {
    const own = new HostRelativeTimeFormat(locale, { style, numeric })
    for (const [value, text] of texts) {
      assert.equal(own.format(value, unit), text, `${locale} ${style} ${numeric} ${value} ${unit}`)
    }
  }
})

test('names of regions and languages match ICU, and an unknown one keeps its code', () => {
  for (const { locale, type, texts } of icu.names) {
    const own = new HostDisplayNames([locale], { type })
    for (const [code, name] of texts) assert.equal(own.of(code), name, `${locale} ${code}`)
  }
  assert.equal(new HostDisplayNames('cs', { type: 'region' }).of('QX'), 'QX')
})

test('a bare language has a likely region', () => {
  assert.equal(new HostLocale('cs').maximize().region, 'CZ')
  assert.equal(new HostLocale('en-GB').maximize().region, 'GB')
  assert.equal(new HostLocale('xx').maximize().region, undefined)
  assert.throws(() => new HostLocale('1'), RangeError)
})

test('a formatted number splits as ICU splits it', () => {
  for (const { locale, text, decimal, parts } of icu.numbers) {
    assert.deepEqual(splitNumber(text, decimal), parts, `${locale} ${text}`)
  }
})
