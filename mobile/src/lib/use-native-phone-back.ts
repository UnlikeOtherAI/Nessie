import { useCallback, useEffect, useRef } from 'react'
import { BackHandler } from 'react-native'
import { nativeHardwareBackScript } from './native-phone-navigation'

type RunScript = (script: string) => void

export type NativePhoneBack = {
  // Record the latest `nessie:back-state` the admin posted for its route.
  noteBackState: (hasBackDepth: boolean) => void
  noteTransientMenu: (active: boolean) => void
}

// Android hardware Back first closes any open web menu, on phones and tablets.
// Otherwise the latest screen/back report selects the shared route Back; a root
// with no open menu yields to the platform default. iOS has no hardware key.
export const useNativePhoneBack = (
  enabled: boolean, runScript: RunScript, contentGeneration: string | null,
): NativePhoneBack => {
  const hasBackDepthRef = useRef(false)
  const menuActiveRef = useRef(false)
  const noteTransientMenu = useCallback((active: boolean) => { menuActiveRef.current = active }, [])

  const noteBackState = useCallback((hasBackDepth: boolean): void => {
    hasBackDepthRef.current = hasBackDepth
  }, [])

  useEffect(() => {
    if (!enabled) return undefined
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      const script = nativeHardwareBackScript(hasBackDepthRef.current, menuActiveRef.current, contentGeneration)
      if (script === null) return false
      menuActiveRef.current = false
      runScript(script)
      return true
    })
    return () => subscription.remove()
  }, [contentGeneration, enabled, runScript])

  return { noteBackState, noteTransientMenu }
}
