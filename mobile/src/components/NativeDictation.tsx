import { useCallback, useEffect, useState } from 'react'
import { DeviceEventEmitter, Linking, PermissionsAndroid, Platform } from 'react-native'

/**
 * Lightweight launcher for the dictation modal. Defers loading the dictation UI,
 * PhoneKeyboard, expo-camera QR pairing, and locale tables until first opened.
 */
export const NativeDictation = ({ standalone = false }: { standalone?: boolean }) => {
  const [visible, setVisible] = useState(standalone)
  const close = useCallback(() => setVisible(false), [])

  useEffect(() => {
    const subscription = DeviceEventEmitter.addListener('nessie:open-dictation', () => setVisible(true))
    const open = (url: string | null) => {
      // A computer-keyboard pairing link opens here too; the keyboard doorway inside the modal takes the link.
      if (!url || !(/^(nessie|nessie-dictation):\/\/dictation(?:[/?#]|$)/u.test(url)
        || /^nessie-dictation:\/\/pair[/?]/u.test(url))) return
      setVisible(true)
      // The Android keyboard cannot ask for the microphone; it opens this link to have the app ask.
      if (Platform.OS === 'android' && /[?&]request=microphone(?:[&#]|$)/u.test(url)) {
        void PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO).catch(() => undefined)
      }
    }
    void Linking.getInitialURL().then(open)
    const links = Linking.addEventListener('url', ({ url }) => open(url))
    return () => { subscription.remove(); links.remove() }
  }, [])

  if (!visible) return null
  const { NativeDictationModal } = require('./NativeDictationModal') as typeof import('./NativeDictationModal')
  return <NativeDictationModal standalone={standalone} onClose={close} />
}
