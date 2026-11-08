import { useSyncExternalStore } from 'react'
import { nativeKelpieNonce } from '../../../lib/native-kelpie'

const subscribe = (changed: () => void): (() => void) => {
  window.addEventListener('nessie:native-shell-info', changed)
  return () => window.removeEventListener('nessie:native-shell-info', changed)
}

/** The browser capability can arrive after the shell's other metadata has stopped changing. */
export const useNativeKelpieAvailable = (): boolean =>
  useSyncExternalStore(subscribe, nativeKelpieNonce, () => null) !== null
