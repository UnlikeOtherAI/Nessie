// Guarded localStorage helpers. Private browsing, full quota, and blocked site
// data all throw on access, so every read/write/remove stays safely contained.

export const readStoredString = (key: string): string | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage.getItem(key)
  } catch {
    return null
  }
}

export const writeStoredString = (key: string, value: string): boolean => {
  try {
    if (typeof window === 'undefined') return false
    window.localStorage.setItem(key, value)
    return window.localStorage.getItem(key) === value
  } catch {
    return false
  }
}

export const readStored = (key: string): unknown => {
  try {
    if (typeof window === 'undefined') return null
    const raw = window.localStorage.getItem(key)
    return raw === null ? null : (JSON.parse(raw) as unknown)
  } catch {
    return null
  }
}

export const writeStored = (key: string, value: unknown): boolean => {
  try {
    const serialized = JSON.stringify(value)
    if (serialized === undefined) return false
    return writeStoredString(key, serialized)
  } catch {
    return false
  }
}

export const removeStored = (key: string): boolean => {
  try {
    if (typeof window === 'undefined') return false
    window.localStorage.removeItem(key)
    return window.localStorage.getItem(key) === null
  } catch {
    return false
  }
}
