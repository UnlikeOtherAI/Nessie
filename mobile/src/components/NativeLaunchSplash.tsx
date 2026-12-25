import { useEffect, useRef } from 'react'
import * as SplashScreen from 'expo-splash-screen'

const LAUNCH_SPLASH_FADE_MS = 220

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
    let innerFrame: number | null = null
    // Let the system commit a painted frame of the first screen before the
    // launch screen begins its cross-fade.
    const outerFrame = requestAnimationFrame(() => {
      innerFrame = requestAnimationFrame(() => {
        hidden.current = true
        void SplashScreen.hideAsync().catch(() => undefined)
      })
    })
    return () => {
      cancelAnimationFrame(outerFrame)
      if (innerFrame !== null) cancelAnimationFrame(innerFrame)
    }
  }, [pending])

  return null
}
