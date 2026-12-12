import { useEffect, useState } from 'react'
import { ciPreferenceKey, readCiPreferences, type CiPreferences } from './ci-preferences'

/** The owning panel is keyed by the server's admitted user/team scope. */
export const useCiPreferences = (scope: string) => {
  const key = ciPreferenceKey(scope)
  const [value, setValue] = useState(() => {
    try { return readCiPreferences(window.localStorage.getItem(key)) }
    catch { return readCiPreferences(null) }
  })
  const [saved, setSaved] = useState(true)
  useEffect(() => {
    const changed = (event: StorageEvent) => {
      if (event.key === key || event.key === null) setValue(readCiPreferences(event.newValue))
    }
    window.addEventListener('storage', changed)
    return () => window.removeEventListener('storage', changed)
  }, [key])
  const update = (next: CiPreferences) => {
    setValue(next)
    try { window.localStorage.setItem(key, JSON.stringify(next)); setSaved(true) }
    catch { setSaved(false) }
  }
  return { value, update, saved }
}
