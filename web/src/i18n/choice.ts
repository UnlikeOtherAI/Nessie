// An explicit language preference, stored only on the visitor's device.
import { isLocaleCode, type LocaleCode } from './locales'

const CHOSEN_KEY = 'nessie.web.locale'
export const LANGUAGE_QUERY_KEY = 'nessie-language'
let pageChoice: LocaleCode | null = null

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
    return window.localStorage.getItem(key) === value
  } catch {
    return false
  }
}

/** A language the visitor picked themselves, from the menu or an earlier accepted offer. */
export const chosenLocale = (): LocaleCode | null => {
  if (pageChoice) return pageChoice
  const explicit = new URLSearchParams(window.location.search).get(LANGUAGE_QUERY_KEY)
  if (isLocaleCode(explicit)) {
    pageChoice = explicit
    return explicit
  }
  const value = read(CHOSEN_KEY)
  return isLocaleCode(value) ? value : null
}

/** Returns whether the choice can survive a later visit without a URL marker. */
export const rememberChosenLocale = (code: LocaleCode): boolean => {
  pageChoice = code
  return write(CHOSEN_KEY, code)
}
