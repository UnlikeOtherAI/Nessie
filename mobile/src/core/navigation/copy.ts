import type { NativeLocale } from '../../i18n/native'
import type enGB from './locales/en-GB.json'

/** Words for the tabs and the menus the core draws, taken from the web app's own catalogues. */
export type NavigationCopy = typeof enGB

const LOADERS: Record<NativeLocale, () => NavigationCopy> = {
  'en-GB': () => require('./locales/en-GB.json') as NavigationCopy,
  'en-US': () => require('./locales/en-US.json') as NavigationCopy,
  cs: () => require('./locales/cs.json') as NavigationCopy,
  de: () => require('./locales/de.json') as NavigationCopy,
  es: () => require('./locales/es.json') as NavigationCopy,
  fr: () => require('./locales/fr.json') as NavigationCopy,
  it: () => require('./locales/it.json') as NavigationCopy,
}

export const navigationCopy = (locale: NativeLocale): NavigationCopy => LOADERS[locale]()

export type CountForms = { one: string; few: string; other: string }

export const fill = (text: string, values: Readonly<Record<string, string | number>>): string =>
  text.replace(/\{\{(\w+)\}\}/g, (whole, name: string) => name in values ? String(values[name]) : whole)

/** Hermes has no `Intl.PluralRules`, so the forms of the seven languages the app ships are chosen here. */
export const counted = (forms: CountForms, count: number, locale: NativeLocale): string => {
  const form = locale === 'cs' ? (count === 1 ? 'one' : count >= 2 && count <= 4 ? 'few' : 'other')
    : locale === 'fr' ? (count < 2 ? 'one' : 'other')
      : count === 1 ? 'one' : 'other'
  return fill(forms[form], { count })
}
