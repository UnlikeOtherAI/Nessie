import { requireOptionalNativeModule } from 'expo-modules-core'

/**
 * Android full screen and iPhone Duo geometry. Older builds keep their
 * ordinary window when the corresponding native method is unavailable.
 */

type DuoLayout = { left: number; right: number; railTop: number }

type NessieImmersiveNativeModule = {
  isSupported?: () => boolean
  setFullScreen?: (enabled: boolean) => Promise<void>
  getDuoLayout?: () => DuoLayout | null
  addListener?: (event: 'onDuoWindowChange', listener: () => void) => { remove: () => void }
}

const nativeModule = requireOptionalNativeModule<NessieImmersiveNativeModule>('NessieImmersive')

export const isNativeFullScreenAvailable = (): boolean => nativeModule?.isSupported?.() === true

export const getDuoLayout = (): DuoLayout | null => nativeModule?.getDuoLayout?.() ?? null

export const observeDuoWindow = (listener: () => void): (() => void) => {
  const subscription = nativeModule?.getDuoLayout && nativeModule.addListener?.('onDuoWindowChange', listener)
  return () => { subscription?.remove() }
}

/**
 * Ask Android to hide (or restore) the system bars. Failures are swallowed on
 * purpose: the window is a system resource the app does not own, and a refused
 * request is a slightly smaller screen, never a broken shell.
 */
export const setNativeFullScreen = (enabled: boolean): void => {
  void nativeModule?.setFullScreen?.(enabled).catch(() => undefined)
}
