// An explicit language preference, stored only on the visitor's device.
import { isLocaleCode, type LocaleCode } from './locales'

const CHOSEN_KEY = 'nessie.web.locale'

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
    // Private windows and blocked storage: the selection still works for this page.
  }
}

/** A language the visitor picked themselves, from the menu or an earlier accepted offer. */
export const chosenLocale = (): LocaleCode | null => {
  const value = read(CHOSEN_KEY)
  return isLocaleCode(value) ? value : null
}

export const rememberChosenLocale = (code: LocaleCode) => write(CHOSEN_KEY, code)
