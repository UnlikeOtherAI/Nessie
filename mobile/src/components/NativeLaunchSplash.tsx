import { useEffect, useRef } from 'react'
import * as SplashScreen from 'expo-splash-screen'

export const LAUNCH_SPLASH_FADE_MS = 220

// Hold the single native launch screen (the centred app icon) until the first
// usable surface is ready, then fade it straight out with no second graphic
// splash in between.
if (typeof SplashScreen.setOptions === 'function') {
  SplashScreen.setOptions({ duration: LAUNCH_SPLASH_FADE_MS, fade: true })
}
void SplashScreen.preventAutoHideAsync().catch(() => undefined)

export const NativeLaunchSplash = ({ pending }: { pending: boolean }): null => {
  const hidden = useRef(false)

  useEffect(() => {
    if (pending || hidden.current) return undefined
    let cancelled = false
    let innerFrame: number | null = null
    // Let UIKit commit a painted frame of the native menu or web surface
    // before the native launch screen begins its cross-fade.
    const outerFrame = requestAnimationFrame(() => {
      innerFrame = requestAnimationFrame(() => {
        if (cancelled || hidden.current) return
        hidden.current = true
        void SplashScreen.hideAsync().catch(() => undefined)
      })
    })
    return () => {
      cancelled = true
      cancelAnimationFrame(outerFrame)
      if (innerFrame !== null) cancelAnimationFrame(innerFrame)
    }
  }, [pending])

  return null
}
