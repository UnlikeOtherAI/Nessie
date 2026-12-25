import { useEffect } from 'react'
import { AppState, BackHandler, Linking, Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo-modules-core'
import { chatModule } from '../../components/NativeScreens'
import { startDevInspector } from '../../lib/dev-inspector'
import { reportMobileFault } from '../../lib/error-reporting'
import { installNativeChatDictation } from '../../lib/native-chat-dictation-install'
import {
  dismissNativeNotificationCards, subscribeToCallPushCancellation, subscribeToPushNavigation,
  takeInitialPushNavigationPath,
} from '../../lib/push-notifications'
import { installDrawings } from '../services/drawing/service'
import type { AppCore } from './app-core'
import { shakeReporter } from './shake-report'

const dismissCards = (): void => {
  dismissNativeNotificationCards().catch((error: unknown) => reportMobileFault('push_clear_failed', error))
}

/** Hands the core everything the system says: links, tapped notifications, Back, and the app's own front and back. */
export const useShellEvents = (core: AppCore): void => {
  useEffect(() => {
    const open = (url: string | null): void => { if (url) core.links.receiveUrl(url) }
    Linking.getInitialURL().then(open, (error: unknown) => reportMobileFault('push_initial_read_failed', error))
    const subscription = Linking.addEventListener('url', ({ url }) => open(url))
    return () => subscription.remove()
  }, [core])

  useEffect(() => {
    let stop: (() => void) | undefined
    try {
      stop = subscribeToPushNavigation(address => core.links.receivePush(address))
    } catch (error) {
      reportMobileFault('push_navigation_failed', error)
    }
    try {
      const address = takeInitialPushNavigationPath()
      if (address) core.links.receivePush(address)
    } catch (error) {
      reportMobileFault('push_initial_read_failed', error)
    }
    return () => stop?.()
  }, [core])

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      const foreground = state === 'active'
      core.setForeground(foreground)
      if (!foreground) return
      dismissCards()
    })
    return () => subscription.remove()
  }, [core])

  // Registered before any page's own, which React Native therefore asks first.
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined
    const subscription = BackHandler.addEventListener('hardwareBackPress', core.back)
    return () => subscription.remove()
  }, [core])
}

/** Shaking the device opens Feedback with a picture of the screen, while `ready` says a page is in front. */
export const useShakeReport = (core: AppCore, ready: boolean): void => {
  useEffect(() => {
    const module = chatModule
    if (!ready || !module) return undefined
    const report = shakeReporter({
      session: () => core.store.session()?.generation ?? null,
      photograph: generation => module.takeScreenshot(generation),
      open: core.navigation.link,
      failed: error => reportMobileFault('screenshot_failed', error),
    })
    const subscription = module.addListener('onShake', () => { void report() })
    return () => subscription.remove()
  }, [core, ready])
}

/** What the installed native modules need of JavaScript, whoever is signed in. */
export const useNativeModules = (): void => {
  useEffect(() => { startDevInspector() }, [])
  useEffect(() => subscribeToCallPushCancellation(), [])
  useEffect(() => {
    if (Platform.OS !== 'android') return undefined
    const { installClientRenderer } = require('../../lib/android-client-renderer.android') as
      typeof import('../../lib/android-client-renderer.android')
    return installClientRenderer(requireOptionalNativeModule('NessieAndroidChat'))
  }, [])
  // The message box dictates through the app's own on-device dictation, never a second engine.
  useEffect(() => installNativeChatDictation(chatModule), [])
  useEffect(() => installDrawings(chatModule), [])
}
