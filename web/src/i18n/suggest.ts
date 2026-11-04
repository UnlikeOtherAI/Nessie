// Which language to offer a visitor, from the country their address is in.
//
// Only an offer: the visitor answers it, and nothing switches by itself — a
// crawler, a VPN user and a traveller all keep the page they asked for. Each
// country lists the languages the site has for it, most widely read first.
// Where a country reads more than one, the browser's own ordered preferences
// pick between them; otherwise the first is offered.

import { isLocaleCode, type LocaleCode } from './locales'

const arabic: LocaleCode[] = ['ar']
const arabicFrench: LocaleCode[] = ['ar', 'fr']
const spanish: LocaleCode[] = ['es']

const countryLocales: Record<string, LocaleCode[]> = {
  AD: ['ca', 'es'], AE: arabic, AL: ['sq'], AO: ['pt'], AR: spanish, AT: ['de'], AU: ['en-gb'],
  AX: ['sv'], BA: ['bs', 'hr', 'sr'], BE: ['nl', 'fr', 'de'], BG: ['bg'], BH: arabic, BO: spanish,
  BR: ['pt'], BY: ['ru'], CA: ['en-us', 'fr'], CH: ['de', 'fr', 'it'], CL: spanish, CN: ['zh'],
  CO: spanish, CR: spanish, CU: spanish, CY: ['el', 'tr'], CZ: ['cs'], DE: ['de'], DK: ['da'],
  DO: spanish, DZ: arabicFrench, EC: spanish, EE: ['et', 'ru'], EG: arabic, ES: ['es', 'ca'],
  FI: ['fi', 'sv'], FO: ['da'], FR: ['fr'], GB: ['en-gb'], GG: ['en-gb'], GI: ['en-gb'],
  GL: ['da'], GR: ['el'], GT: spanish, HN: spanish, HR: ['hr'], HU: ['hu'], ID: ['id'],
  IE: ['en-gb', 'ga'], IM: ['en-gb'], IN: ['en-gb', 'hi'], IQ: arabic, IS: ['is'], IT: ['it'],
  JE: ['en-gb'], JO: arabic, JP: ['ja'], KG: ['ru'], KR: ['ko'], KW: arabic, KZ: ['ru'],
  LB: arabicFrench, LI: ['de'], LT: ['lt'], LU: ['fr', 'de'], LV: ['lv', 'ru'], LY: arabic,
  MA: arabicFrench, MC: ['fr'], MD: ['ro', 'ru'], ME: ['sr'], MK: ['mk', 'sq'], MR: arabic,
  MT: ['en-gb', 'mt'], MX: spanish, MZ: ['pt'], NI: spanish, NL: ['nl'], NO: ['no'],
  NZ: ['en-gb'], OM: arabic, PA: spanish, PE: spanish, PH: ['en-us'], PL: ['pl'], PR: ['en-us', 'es'],
  PS: arabic, PT: ['pt'], PY: spanish, QA: arabic, RO: ['ro'], RS: ['sr'], RU: ['ru'],
  SA: arabic, SD: arabic, SE: ['sv'], SG: ['en-gb', 'zh'], SI: ['sl'], SK: ['sk'], SM: ['it'],
  SV: spanish, SY: arabic, TN: arabicFrench, TR: ['tr'], UA: ['uk'], US: ['en-us', 'es'],
  UY: spanish, VA: ['it'], VE: spanish, XK: ['sq', 'sr'], YE: arabic, ZA: ['en-gb'],
}

/** A browser language tag as one of the site's locales, if the site has it. */
export const localeFromLanguageTag = (tag: string): LocaleCode | null => {
  const [base = '', ...subtags] = tag.trim().replaceAll('_', '-').toLowerCase().split('-')
  if (base === 'en') return subtags.includes('us') ? 'en-us' : 'en-gb'
  // Norwegian arrives as `nb`, `nn` or `no`; the site has one Norwegian.
  if (base === 'nb' || base === 'nn') return 'no'
  return isLocaleCode(base) ? base : null
}

export const suggestLocale = (country: string | null, browserLanguages: readonly string[]): LocaleCode | null => {
  const candidates = country ? countryLocales[country.toUpperCase()] : undefined
  if (!candidates) return null
  for (const tag of browserLanguages) {
    const preferred = localeFromLanguageTag(tag)
    if (preferred && candidates.includes(preferred)) return preferred
  }
  return candidates[0] ?? null
}
