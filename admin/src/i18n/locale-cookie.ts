import { isLanguage, type Language } from './languages'

export const PENDING_LANGUAGE_COOKIE = 'nessie.pending_locale'
const COOKIE_AGE_SECONDS = 30 * 24 * 60 * 60

const cookieAttributes = (): string =>
  `Path=/; SameSite=Lax${window.location.protocol === 'https:' ? '; Secure' : ''}`

export const readPendingLanguage = (): Language | null => {
  try {
    const entry = document.cookie.split(';').map((part) => part.trim()).find((part) =>
      part.startsWith(`${PENDING_LANGUAGE_COOKIE}=`))
    const value = entry?.slice(PENDING_LANGUAGE_COOKIE.length + 1)
    return isLanguage(value) ? value : null
  } catch {
    return null
  }
}

export const writePendingLanguage = (language: Language): void => {
  try {
    document.cookie = `${PENDING_LANGUAGE_COOKIE}=${language}; Max-Age=${COOKIE_AGE_SECONDS}; ${cookieAttributes()}`
  } catch {
    // The in-memory language selection still works when cookies are blocked.
  }
}

export const clearPendingLanguage = (): void => {
  try {
    document.cookie = `${PENDING_LANGUAGE_COOKIE}=; Max-Age=0; ${cookieAttributes()}`
  } catch {
    // An unavailable cookie store has nothing durable to clear.
  }
}
