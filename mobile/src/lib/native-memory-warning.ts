import { useEffect } from 'react'
import { AppState, Platform } from 'react-native'
import { releaseDictationEngine } from './local-dictation'

/** iOS says it is short of memory. The screens drop their own caches (`PhoneStack.swift`). */
export const useNativeMemoryWarning = (): void => {
  useEffect(() => {
    if (Platform.OS !== 'ios') return
    const subscription = AppState.addEventListener('memoryWarning', () => { void releaseDictationEngine() })
    return () => subscription.remove()
  }, [])
}
