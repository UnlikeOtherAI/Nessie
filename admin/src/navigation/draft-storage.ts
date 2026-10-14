// Private mode, a full quota and a browser with site data blocked all throw
// here rather than returning null, so every access is guarded.
export const readStored = (key: string): unknown => {
  try {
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
    window.localStorage.setItem(key, serialized)
    return window.localStorage.getItem(key) === serialized
  } catch {
    // Nothing to do: the draft still lives in memory for this mount.
    return false
  }
}

export const removeStored = (key: string): boolean => {
  try {
    window.localStorage.removeItem(key)
    return window.localStorage.getItem(key) === null
  } catch {
    // Same as above — a store we cannot write is a store we cannot clear.
    return false
  }
}

