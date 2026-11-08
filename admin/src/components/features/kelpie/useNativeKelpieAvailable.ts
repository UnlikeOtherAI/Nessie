import { useNativeShellInfo } from '../../../navigation/mobile-shell'
import { nativeKelpieNonce } from '../../../lib/native-kelpie'

/** Refresh each shared browser surface when its native host publishes a document capability. */
export const useNativeKelpieAvailable = (): boolean => {
  useNativeShellInfo()
  return nativeKelpieNonce() !== null
}
