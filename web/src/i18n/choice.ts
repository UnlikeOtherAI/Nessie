// What a visitor has already said about language, so they are asked once.
// Browser storage only: it never leaves the device, and losing it costs
// nothing worse than the offer appearing again.

import { isLocaleCode, type LocaleCode } from './locales'

const CHOSEN_KEY = 'nessie.web.locale'
const ANSWERED_KEY = 'nessie.web.localeOffer'

const read = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

const write = (key: string, value: string) => {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Private windows and blocked storage: the offer may simply come back.
  }
}

/** A language the visitor picked themselves, from the menu or by accepting the offer. */
export const chosenLocale = (): LocaleCode | null => {
  const value = read(CHOSEN_KEY)
  return isLocaleCode(value) ? value : null
}

export const rememberChosenLocale = (code: LocaleCode) => write(CHOSEN_KEY, code)

/** The language last offered and turned down; a different suggestion is offered afresh. */
export const declinedOffer = (): string | null => read(ANSWERED_KEY)

export const rememberDeclinedOffer = (code: LocaleCode) => write(ANSWERED_KEY, code)
