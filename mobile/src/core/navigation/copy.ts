import type { NativeLocale } from '../../i18n/native'

import cs from './locales/cs.json'
import de from './locales/de.json'
import enGB from './locales/en-GB.json'
import enUS from './locales/en-US.json'
import es from './locales/es.json'
import fr from './locales/fr.json'
import it from './locales/it.json'

/** Words for the tabs and the menus the core draws, taken from the web app's own catalogues. */
export type NavigationCopy = typeof enGB

const CATALOGUES: Record<NativeLocale, NavigationCopy> = { 'en-GB': enGB, 'en-US': enUS, cs, de, es, fr, it }

export const navigationCopy = (locale: NativeLocale): NavigationCopy => CATALOGUES[locale]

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
