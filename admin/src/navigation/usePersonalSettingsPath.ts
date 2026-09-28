import { useCallback } from 'react'
import { useLocation } from 'react-router-dom'
import { personalSettingsPath } from './personal-settings-path'

/** Keep links inside the settings context the reader explicitly opened. */
export const usePersonalSettingsPath = () => {
  const { pathname } = useLocation()
  return useCallback((path: string) => personalSettingsPath(path, pathname), [pathname])
}
