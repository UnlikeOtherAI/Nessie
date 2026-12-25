import { useEffect, useState } from 'react'
import { Keyboard, Platform } from 'react-native'

/**
 * Whether the Android soft keyboard is up.
 *
 * The iPhone needs a height (ios-keyboard-overlap.ts). Android shortens the
 * window itself, so here the fact is enough: the dock is behind the keyboard,
 * and the screens stop keeping a band clear for it.
 *
 * "Did", not "will": Android has no pre-animation keyboard event, and the
 * clearance this drives is a layout value rather than a frame that has to
 * travel with the keyboard.
 */
export const useAndroidKeyboardOpen = (): boolean => {
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (Platform.OS !== 'android') return undefined
    const show = Keyboard.addListener('keyboardDidShow', () => setOpen(true))
    const hide = Keyboard.addListener('keyboardDidHide', () => setOpen(false))
    return () => {
      show.remove()
      hide.remove()
    }
  }, [])

  return open
}
