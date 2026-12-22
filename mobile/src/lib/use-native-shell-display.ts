import { useEffect, useState } from 'react'
import { AppState, Dimensions, Platform, useWindowDimensions } from 'react-native'
import * as ScreenOrientation from 'expo-screen-orientation'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { getDuoLayout, observeDuoWindow, setNativeFullScreen } from '../../modules/nessie-immersive'
import { APP_VARIANT } from '../app-variant'
import { useIosKeyboardOverlap } from './ios-keyboard-overlap'
import { useAndroidKeyboardOpen } from './android-keyboard'
import type { NativeShellInfo } from './native-shell'
import { isLandscape, isLargeLandscapeWindow, supportsLargeDisplayRotation } from './phone-orientation'

const IS_IPAD = Platform.OS === 'ios' && Platform.isPad
const IS_ANDROID = Platform.OS === 'android'
const USE_EXPO_ORIENTATION = IS_ANDROID
  || (Platform.OS === 'ios' && !IS_IPAD && Number.parseInt(Platform.Version, 10) < 27)

/** Native display changes never remount the persistent WebView. */
export const useNativeShellDisplay = () => {
  const insets = useSafeAreaInsets()
  const { height: windowHeight, width: windowWidth } = useWindowDimensions()
  const [duoLayout, setDuoLayout] = useState(getDuoLayout)
  useEffect(() => {
    const sync = () => setDuoLayout(getDuoLayout())
    sync()
    return observeDuoWindow(sync)
  }, [windowWidth, windowHeight, insets.left, insets.right, insets.top, insets.bottom])
  // Android tablet classification uses the physical display so split-screen
  // tablets retain their sidebar.
  const screenDimensions = Dimensions.get('screen')
  const displayCanRotate = supportsLargeDisplayRotation({
    height: screenDimensions.height,
    isPad: IS_IPAD,
    width: screenDimensions.width,
  })
  // On iPhone Duo, React Native's screen can still describe the outer display.
  // Use the window's actual space to choose the split chrome.
  const largePhoneLandscape = Platform.OS === 'ios' && !IS_IPAD && isLargeLandscapeWindow({
    height: windowHeight,
    width: windowWidth,
  })
  const tablet = IS_IPAD || (IS_ANDROID && displayCanRotate)
  const nativeFormFactor: NativeShellInfo['formFactor'] = IS_IPAD ? 'ipad'
    : tablet ? 'tablet'
    : largePhoneLandscape ? 'large-phone-landscape' : 'phone'
  // Android's own orientation question, asked of the window rather than the
  // screen so a split-screen or freeform host is answered honestly. It is a
  // separate flag from `largePhoneLandscape`, which gates the iOS two-column
  // lane only: here the window shape decides how much height the dock spends.
  const androidLandscape = IS_ANDROID && isLandscape({
    height: windowHeight,
    width: windowWidth,
  })
  useEffect(() => {
    if (!USE_EXPO_ORIENTATION) return
    // iOS 27+ uses the UIKit scene delegate. Android reapplies the lock when
    // a foldable switches between its cover and inner displays.
    const orientation = displayCanRotate
      ? ScreenOrientation.unlockAsync()
      : ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP)
    void orientation.catch(() => undefined)
  }, [displayCanRotate])

  // Android draws Nessie over the whole screen — no status bar across the top,
  // no system taskbar across the bottom — rather than merely under them. The
  // screen's shape is the signal to ask again: Android forgets a hidden-bars
  // request across a configuration change, which is exactly when these numbers
  // move, and it forgets it again on the way back from the background.
  const androidScreenShape = IS_ANDROID ? `${windowWidth}x${windowHeight}` : ''
  useEffect(() => {
    if (androidScreenShape === '') return undefined
    setNativeFullScreen(true)
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') setNativeFullScreen(true)
    })
    return () => subscription.remove()
  }, [androidScreenShape])

  const { overlap: keyboardOverlap, forget: forgetKeyboard } = useIosKeyboardOverlap(windowWidth, windowHeight)
  const keyboardOpen = keyboardOverlap > 0
  const androidKeyboardOpen = useAndroidKeyboardOpen()

  return {
    androidKeyboardOpen, androidLandscape, forgetKeyboard, insets, keyboardOpen, keyboardOverlap,
    duoLayout: APP_VARIANT.id === 'nessie' ? duoLayout : null,
    largePhoneLandscape, nativeFormFactor, screenDimensions, tablet, windowHeight, windowWidth,
  }
}

export type NativeShellDisplay = ReturnType<typeof useNativeShellDisplay>
