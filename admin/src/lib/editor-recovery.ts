import { readStored, removeStored, writeStored } from './draft-storage'

type Snapshot = { slot: string; savedAt: number; value: unknown }

/**
 * Each write gets a new slot. A slow save or pagehide can retire only the
 * snapshot this editor read, never words written in a second tab. Prefer this
 * tab on reload. A fresh tab can also recover edits after a browser restart.
 * Keys already include the API, person, organisation, team and document.
 */
export const editorRecovery = () => {
  let observed: Snapshot | null = null
  let currentKey: string | null = null

  const read = (key: string): unknown => {
    currentKey = key
    observed = null
    const prefix = key + ':recovery:'
    let preferred: string | null = null
    try { preferred = window.sessionStorage.getItem(prefix) } catch { /* Shared storage may still work. */ }
    let slots: string[] = []
    try { slots = Object.keys(window.localStorage).filter(k => k.startsWith(prefix)) } catch { /* Unavailable. */ }
    for (const slot of slots) {
      const data = readStored(slot)
      if (!data || typeof data !== 'object' || !('value' in data)
        || !('savedAt' in data) || typeof data.savedAt !== 'number') continue
      if (!observed || data.savedAt > observed.savedAt || preferred === slot) {
        observed = { slot, savedAt: data.savedAt, value: data.value }
      }
      if (preferred === slot) break
    }
    if (!observed) {
      const value = readStored(key)
      if (value !== null) observed = { slot: key, savedAt: 0, value }
    }
    return observed?.value ?? null
  }

  const forget = (key: string) => {
    if (!observed || currentKey !== key) return true
    const { slot, value } = observed
    // An older client might still write to the original shared key.
    if (slot === key && JSON.stringify(readStored(key)) !== JSON.stringify(value)) return true
    if (!removeStored(slot)) return false
    try {
      const prefix = key + ':recovery:'
      if (window.sessionStorage.getItem(prefix) === slot) window.sessionStorage.removeItem(prefix)
    } catch { /* Optional reload preference. */ }
    observed = null
    return true
  }

  const write = (key: string, value: unknown) => {
    const prefix = key + ':recovery:'
    const slot = prefix + crypto.randomUUID()
    const savedAt = Date.now()
    if (!writeStored(slot, { savedAt, value })) return false
    forget(key)
    currentKey = key
    observed = { slot, savedAt, value }
    try { window.sessionStorage.setItem(prefix, slot) } catch { /* Optional reload preference. */ }
    return true
  }
  return { read, forget, write }
}
