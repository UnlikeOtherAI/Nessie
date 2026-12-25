import { AppState, Clipboard, Dimensions, Platform } from 'react-native'
import { APP_VARIANT, AUTH_CALLBACK_URL } from '../../app-variant'
import { isNativeFileExportAvailable } from '../../lib/native-file-storage'
import { getAppIcon, isAppIconSwitchAvailable } from '../../../modules/nessie-app-icon'
import { hostDocument } from './document'
import { HostCustomEvent, HostEvent, HostEventTarget } from './events'
import { hostLocation, readShell } from './location'
import { hostMatchMedia, watchMedia } from './media'
import { hostFetch } from './requests'
import { hostLocalStorage, hostSessionStorage } from './storage'

const target = new HostEventTarget()

let language = 'en-GB'
/** The language the app is shown in. A browser would answer with the person's list. */
export const setNavigatorLanguage = (next: string): void => { language = next }

export const hostNavigator = {
  clipboard: {
    // React Native still ships this and marks it deprecated. No clipboard package is installed.
    writeText: async (text: string): Promise<void> => Clipboard.setString(text),
  },
  get language(): string { return language },
  get languages(): readonly string[] { return [language] },
  // The app has no reachability API. A request that fails says so itself.
  onLine: true,
  platform: Platform.OS === 'ios' ? (Platform.isPad ? 'iPad' : 'iPhone') : 'Android',
  userAgent: `NessieApp (${Platform.OS} ${Platform.Version})`,
}

const formFactor = (): string => {
  if (Platform.OS === 'ios' && Platform.isPad) return 'ipad'
  const { width, height } = Dimensions.get('window')
  return Math.min(width, height) >= 600 ? 'tablet' : 'phone'
}

const own = {
  document: hostDocument,
  fetch: hostFetch,
  localStorage: hostLocalStorage,
  sessionStorage: hostSessionStorage,
  navigator: hostNavigator,
  matchMedia: hostMatchMedia,
  addEventListener: target.addEventListener.bind(target),
  removeEventListener: target.removeEventListener.bind(target),
  dispatchEvent: target.dispatchEvent.bind(target),
  /** A link opens over the app. Null tells the caller it got no window to steer, as a blocked popup does. */
  open: (url?: string | URL): null => {
    if (url && String(url) !== 'about:blank') readShell()?.browse(new URL(String(url), hostLocation.href).href)
    return null
  },
  /** The bridge the page used. The messages are the same, and they are handled in this process. */
  ReactNativeWebView: { postMessage: (message: string): void => readShell()?.post(message) },
  /** What this app can do for a screen. Only what a controller asks about is stated. */
  __nessieNativeShell: {
    app: APP_VARIANT.id,
    appIcon: isAppIconSwitchAvailable(),
    authCallbackUrl: AUTH_CALLBACK_URL,
    connectorAuthorizationAcknowledgement: true,
    consentReturn: true,
    drawsPictures: true,
    fileExport: isNativeFileExportAvailable(),
    nativeReleaseNotes: 1,
    navigationTabs: true,
    platform: Platform.OS,
    get formFactor(): string { return formFactor() },
  },
  __nessieNativeAppIcon: isAppIconSwitchAvailable() ? getAppIcon() : undefined,
  __nessieNativeAppForeground: true,
  /** The app dictates on the device, and has a screen for it (`../dictation-messages.ts`). */
  __nessieLocalDictation: true,
  __nessieNativeDictationControls: true,
}

type HostWindow = typeof globalThis & typeof own & {
  readonly innerHeight: number; readonly innerWidth: number
}

/**
 * Timers, `crypto`, `Intl` and the other standards come from the real global object behind it. What a page
 * has and an app does not is defined here, so no library mistakes the app for a browser.
 */
export const hostWindow = Object.create(globalThis, {
  ...Object.getOwnPropertyDescriptors(own),
  location: { get: () => hostLocation, set: (url: string) => hostLocation.assign(url) },
  innerHeight: { get: () => Dimensions.get('window').height },
  innerWidth: { get: () => Dimensions.get('window').width },
  window: { get: () => hostWindow },
  self: { get: () => hostWindow },
  parent: { get: () => hostWindow },
  top: { get: () => hostWindow },
}) as HostWindow

export const announce = (type: string, detail?: unknown): void => {
  target.dispatchEvent(new HostCustomEvent(type, { detail }))
}

/** Sends what a page would hear when it is shown, hidden, resized or short of memory. */
export const watchWindow = (): (() => void) => {
  const stopMedia = watchMedia(() => target.dispatchEvent(new HostEvent('resize')))
  let visible = !hostDocument.hidden
  const settle = () => {
    const foreground = !['background', 'inactive'].includes(AppState.currentState)
    if (hostWindow.__nessieNativeAppForeground !== foreground) {
      hostWindow.__nessieNativeAppForeground = foreground
      announce('nessie:native-app-foreground', foreground)
      target.dispatchEvent(new HostEvent(foreground ? 'focus' : 'blur'))
    }
    if (visible !== !hostDocument.hidden) {
      visible = !hostDocument.hidden
      hostDocument.dispatchEvent(new HostEvent('visibilitychange'))
    }
  }
  settle()
  const subscriptions = [
    AppState.addEventListener('change', settle),
    AppState.addEventListener('memoryWarning', () => announce('nessie:memory-warning')),
  ]
  return () => {
    stopMedia()
    for (const subscription of subscriptions) subscription.remove()
  }
}
