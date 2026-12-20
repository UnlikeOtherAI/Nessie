import { useEffect } from 'react'
import { AppState, Platform } from 'react-native'
import { releaseDictationEngine } from './local-dictation'
import { resetNativeAvatarCache } from './native-avatar-source'

/** WebKit and the React Native host own separate caches on iOS. */
export const useNativeMemoryWarning = (runScript: (script: string) => void): void => {
  useEffect(() => {
    if (Platform.OS !== 'ios') return
    const subscription = AppState.addEventListener('memoryWarning', () => {
      resetNativeAvatarCache()
      void releaseDictationEngine()
      runScript("window.dispatchEvent(new Event('nessie:memory-warning'));")
    })
    return () => subscription.remove()
  }, [runScript])
}
