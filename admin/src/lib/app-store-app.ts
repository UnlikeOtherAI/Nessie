import { isReactNativeWebView, readNativeShellInfo } from './native-shell'

type AppStoreShellWindow = Window & { __nessieAppStore?: unknown }

/**
 * True inside an app Apple distributes: the iOS app, and the Mac App Store
 * build of Nessie Desktop, whose shell publishes `__nessieAppStore` before the
 * document loads. Both are structural facts the shells state, never a user
 * agent guess.
 *
 * These apps sell nothing. Apple requires its own in-app purchase for anything
 * bought inside an app (App Store guideline 3.1.1), and Nessie's credits,
 * plans and add-ons are sold by UOA, so the web, the Developer ID Mac app and
 * Android keep every purchase control and these apps show none.
 */
export const isAppStoreApp = (): boolean => {
  if (typeof window === 'undefined') return false
  if ((window as AppStoreShellWindow).__nessieAppStore === true) return true
  return isReactNativeWebView() && readNativeShellInfo()?.platform === 'ios'
}
