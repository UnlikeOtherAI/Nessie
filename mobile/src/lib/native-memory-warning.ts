import { useEffect, useRef } from 'react'
import { AppState, Platform } from 'react-native'
import { onAndroidMemoryTrim } from '../components/AndroidPages'
import { releaseDictationEngine } from './local-dictation'

/**
 * Releases JS-held engines, offline renderers, help caches, and hidden screen
 * layers when iOS sends `memoryWarning` or Android sends `onTrimMemory`.
 */
export const useNativeMemoryWarning = (onTrim?: () => void): void => {
  const callback = useRef(onTrim)
  callback.current = onTrim

  useEffect(() => {
    if (Platform.OS === 'ios') {
      const subscription = AppState.addEventListener('memoryWarning', () => {
        void releaseDictationEngine()
        callback.current?.()
      })
      return () => subscription.remove()
    }
    if (Platform.OS === 'android') {
      return onAndroidMemoryTrim(() => {
        void releaseDictationEngine()
        const { releaseClientRenderer } = require('./android-client-renderer.android') as
          typeof import('./android-client-renderer.android')
        releaseClientRenderer()
        const { releaseHelpCatalogCache } = require('../core/services/help-words.android') as
          typeof import('../core/services/help-words.android')
        releaseHelpCatalogCache()
        callback.current?.()
      })
    }
    return undefined
  }, [])
}
