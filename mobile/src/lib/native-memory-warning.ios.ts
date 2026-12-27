import { useEffect } from 'react'
import { AppState, Platform } from 'react-native'
import { clearDrawingCache } from '../core/services/drawing/service'
import { releaseHelpCatalogCache } from '../core/services/help-words'
import { releaseDictationEngine } from './local-dictation'

/** Drops JS caches and off-screen grants on iOS memory warnings and backgrounding. */
export const useNativeMemoryWarning = (onTrim?: () => void): void => {
  useEffect(() => {
    if (Platform.OS !== 'ios') return undefined
    const warning = AppState.addEventListener('memoryWarning', () => {
      clearDrawingCache()
      releaseHelpCatalogCache()
      onTrim?.()
      void releaseDictationEngine()
    })
    const state = AppState.addEventListener('change', next => {
      if (next !== 'background') return
      clearDrawingCache()
      releaseHelpCatalogCache()
    })
    return () => {
      warning.remove()
      state.remove()
    }
  }, [onTrim])
}
