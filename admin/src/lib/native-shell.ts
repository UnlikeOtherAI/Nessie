/**
 * The native shell's own globals: is this page inside the React Native
 * WebView, and what did that shell tell us about itself.
 *
 * Pure reads of `window`, deliberately free of React and of the navigation
 * layout, because the transport modules (`session-client`, `haptics`,
 * `open-external-url`, `reload-shortcut`, `disable-zoom`, `external-auth`) ask
 * the same question and must not depend on a layout hook to do it. The hooks
 * that turn these facts into a layout live in `navigation/mobile-shell.ts`.
 */

import {
  INTERFACE_APP_BASE_PATH, INTERFACE_NATIVE_APP_SCHEMES, TeamInterfaceSchema, type InterfaceApp, type TeamInterface,
} from '@nessie/schemas/team-interface'

import { getBaseUrl } from './api-base-url'
import {
  isAndroidPage, isComposePage, isNativeFamilyAddress, nativeAdminPage, nativeFinanceSection,
} from '@nessie/screen-bar'
import { readDesktopPlatform } from './desktop'
import { invokeDesktop } from './desktop-invoke'

export type NativeShellInfo = {
  nativeReleaseNotes?: 1
  androidPages?: 1 | 2
  nativeAdmin?: string[]
  teamPicker?: 1
  channelsHome?: 1
  channelPanels?: 1
  /** The conversation picker supports Tickets and the DM reader's Triggers. */
  conversationSections?: 1
  menuColumns?: 1
  chatApiOrigin?: string
  chatPreview?: 2
  /** This shell presents every phone screen, web ones included, in one system navigation stack. */
  nativeStack?: 1
  /**
   * The Clients sections this build draws natively, by wire name
   * (`NativeClientsSection`, navigation/native-clients-routes.ts).
   */
  nativeClients?: string[]
  /**
   * The Dev screens this build draws natively, by wire name
   * (`NativeDevSection`, navigation/native-dev-routes.ts).
   */
  nativeDev?: string[]
  /**
   * The Projects screens this build draws natively, by wire name
   * (`NativeProjectsSection`, navigation/native-projects-routes.ts).
   */
  nativeProjects?: string[]
  nativeFinance?: string[]
  /**
   * The Nessie Family screens this build draws natively, by wire name
   * (`NativeFamilySection`, navigation/native-family-routes.ts). Only the
   * Nessie Family app advertises them.
   */
  nativeFamily?: string[]
  projectShortcuts?: boolean
  navigationTabs?: boolean
  navigation?: 'sidebar' | 'tabs'
  tabletToolbar?: boolean
  platform?: string
  formFactor?: 'ipad' | 'phone' | string
  /** Sections accepted by this installed shell's nessie:screen parser. */
  screenSections?: string[]
  /** Whether this shell reports OS acceptance for hosted authorization URLs. */
  connectorAuthorizationAcknowledgement?: boolean
  /** This shell can finish account consent in its system authentication session. */
  consentReturn?: boolean
  /** Bounded byte export to the operating system save/share sheet. */
  fileExport?: boolean
  linkShare?: boolean
  /** This shell paints an `AdminDrawing` and crops a chosen photo itself, so no canvas is needed. */
  drawsPictures?: boolean
  /** This installed app's own sign-in return; absent on shells older than Nessie Family's sign-in. */
  authCallbackUrl?: string
  /** Which installed app this is (`nessie` or `family`, its build variant); absent on older shells. */
  app?: string
}

type NativeShellWindow = Window & {
  ReactNativeWebView?: { postMessage: (data: string) => void }
  __nessieNativeShell?: NativeShellInfo
  __nessiePendingPushPath?: unknown
}

export const NATIVE_SHELL_INFO_EVENT = 'nessie:native-shell-info'

// Single shared window listener for all hooks that observe shell info changes,
// avoiding O(N) duplicate window listeners across mounted overlays and rows.
const shellInfoListeners = new Set<() => void>()
const dispatchShellInfo = () => {
  for (const listener of shellInfoListeners) listener()
}
export const subscribeNativeShellInfo = (listener: () => void): (() => void) => {
  if (typeof window === 'undefined') return () => undefined
  if (shellInfoListeners.size === 0) {
    window.addEventListener(NATIVE_SHELL_INFO_EVENT, dispatchShellInfo)
  }
  shellInfoListeners.add(listener)
  return () => {
    shellInfoListeners.delete(listener)
    if (shellInfoListeners.size === 0) {
      window.removeEventListener(NATIVE_SHELL_INFO_EVENT, dispatchShellInfo)
    }
  }
}

// True inside the React Native WebView shell (the mobile app). The shell injects
// a `ReactNativeWebView` global that backs the postMessage bridge. Mirrors the
// desktop `isDesktopApp()` check in ./desktop.ts.
export const isReactNativeWebView = (): boolean =>
  typeof window !== 'undefined' && 'ReactNativeWebView' in window

/**
 * A route message also acknowledges WebView startup. Report the login gate
 * while the session resolves, keeping the browser's actual URL intact.
 */
export const nativeShellRoutePath = (
  { pathname, search }: { pathname: string; search: string },
  authenticated: boolean,
): string => {
  if (!authenticated && pathname !== '/login' && pathname !== '/bootstrap') return '/login'
  return `${pathname}${search}`
}

/** Send the selected UI language even on the sign-in screen, before account chrome exists. */
export const publishNativeLanguage = (language: string): void => {
  if (readDesktopPlatform() !== null) {
    // The Mac wrapper renames its menu; every wrapper says its own refusals in this language.
    // Older installed wrappers can still load this admin; their standard menu stays usable.
    void invokeDesktop('desktop_set_menu_language', { language }).catch(() => undefined)
  }
  if (!isReactNativeWebView()) return
  ;(window as NativeShellWindow).ReactNativeWebView?.postMessage(
    JSON.stringify({ type: 'nessie:locale', language }),
  )
}

// A full refresh belongs to the native frame: it remounts the WebView with a
// cache-busting URL instead of asking the hosted page to reload itself.
export const requestNativeFullRefresh = (): void => {
  if (!isReactNativeWebView()) return
  if (!window.dispatchEvent(new Event('nessie:admin-full-refresh', { cancelable: true }))) return
  ;(window as NativeShellWindow).ReactNativeWebView?.postMessage(
    JSON.stringify({ type: 'nessie:full-refresh' }),
  )
}

/** Tell the native shell that EntryStageSurface has mounted so splash artwork can yield early. */
export const publishNativeEntryReady = (): void => {
  if (!isReactNativeWebView()) return
  ;(window as NativeShellWindow).ReactNativeWebView?.postMessage(
    JSON.stringify({ type: 'nessie:entry-ready' }),
  )
}

// The native shell writes a tapped notification target before the SPA exists,
// then emits an event. Reading the retained path closes the startup race where
// the event arrives before React has subscribed.
export const readNativePendingPushPath = (): string | null => {
  if (typeof window === 'undefined') return null
  const path = (window as NativeShellWindow).__nessiePendingPushPath
  return typeof path === 'string' && path.startsWith('/') ? path : null
}

export const readNativeShellInfo = (): NativeShellInfo | null => {
  if (typeof window === 'undefined') return null
  return (window as NativeShellWindow).__nessieNativeShell ?? null
}

const matchesNativeApi = (info: NativeShellInfo | null): boolean => {
  if (!info?.chatApiOrigin) return false
  try {
    const api = new URL(getBaseUrl() || window.location.origin, window.location.origin)
    return api.href === info.chatApiOrigin + '/'
  } catch { return false }
}

/** Only hand chat to a build admitted to the same API as the signed-in admin. */
export const supportsNativeChat = (info = readNativeShellInfo()): boolean =>
  info?.chatPreview === 2 && matchesNativeApi(info)

export const supportsConversationSections = (info = readNativeShellInfo()): boolean =>
  info?.channelPanels === 1 && info.conversationSections === 1

/** The Nessie Family app, with the family screens its build draws. It draws none of the work app's. */
const advertisesFamily = (info: NativeShellInfo | null): boolean =>
  info?.app === 'family' && Array.isArray(info.nativeFamily)
  && info.nativeFamily.some(section => typeof section === 'string')

/** Standalone Compose screens use the scoped route grant, without an iOS navigation stack. */
export function supportsAndroidPages(info = readNativeShellInfo()): boolean {
  const family = advertisesFamily(info) && info?.androidPages === 2
  return (info?.app === 'nessie' || family) && info?.platform === 'android' && matchesNativeApi(info)
    && ((info.androidPages === 1 && info.formFactor === 'phone')
      || (info.androidPages === 2 && ['phone', 'tablet', 'large-phone-landscape'].includes(info.formFactor ?? '')))
}

/**
 * The family screens an installed Nessie Family app draws natively: pushed in
 * the system stack on iOS, drawn as Compose pages on Android. None in the work
 * app, in a browser, or in a build that is not admitted to the page's API.
 */
export const nativeFamilySections = (info = readNativeShellInfo()): ReadonlySet<string> => {
  if (!info || !advertisesFamily(info)) return new Set()
  const drawn = info.platform === 'android' ? supportsAndroidPages(info)
    : info.platform === 'ios' && nativeStackForm(info) !== null
  if (!drawn) return new Set()
  return new Set((info.nativeFamily ?? []).filter((section): section is string => typeof section === 'string'))
}

export function isNativeAdminRoute(address: string, info = readNativeShellInfo()): boolean {
  const page = nativeAdminPage(address)
  if (!page || info?.app !== 'nessie' || !Array.isArray(info.nativeAdmin) || !info.nativeAdmin.includes(page)) return false
  return info.platform === 'android' ? info.androidPages === 2 && supportsAndroidPages(info)
    : info.platform === 'ios' && nativeStackForm(info, 'admin') !== null
}

export function isAndroidNativePage(address: string, info = readNativeShellInfo()): boolean {
  // A family address is the Nessie Family app's alone, and that app draws nothing else.
  if (info?.app === 'family' || /^\/family(?:[/?]|$)/.test(address)) {
    const section = isNativeFamilyAddress(address)
    return section !== null && info?.platform === 'android' && nativeFamilySections(info).has(section)
  }
  // The builds that take their addresses from the web draw the calendar as it was before it had shifts.
  if (/^\/calendar(?:[/?]|$)/.test(address)) return false
  if ((address === '/projects' || address.startsWith('/projects/'))
    && info?.androidPages === 2 && !info.nativeProjects?.length) return false
  const finance = nativeFinanceSection(address, info?.formFactor === 'tablet')
  if (/^\/(?:admin|settings)\//.test(address) && !finance) {
    return info?.platform === 'android' && isNativeAdminRoute(address, info)
  }
  if (finance && !info?.nativeFinance?.includes(finance)) return false
  if (info?.androidPages === 2 && !info.nativeDev?.includes('fleetDashboard')
    && /^\/dev\/builderella\/?\?/.test(address)) return false
  if (info?.androidPages === 2 && !info.nativeDev?.includes('deepTest')
    && /^\/dev\/deeptest(?:[/?]|$)/.test(address)) return false
  if (address.startsWith('/dev') && info?.androidPages === 2 && !info.nativeDev?.includes('session')) {
    const [path, search] = address.split('?')
    const view = new URLSearchParams(search).get('view')
    if (path === '/dev' && info.formFactor !== 'tablet') return false
    if (path === '/dev/machines' && view && view !== 'capacity') return false
    if (path?.startsWith('/dev/computers/') && view !== 'availability') return false
    if (!/^\/dev(?:\/(?:work|t3|machines|computers)(?:\/|$)|$)/.test(path ?? '')) return false
    if (new URLSearchParams(search).has('source')) return false
  }
  return supportsAndroidPages(info) && (info?.androidPages === 2
    ? isComposePage(address, info.formFactor === 'tablet') : isAndroidPage(address))
}

/**
 * The shell owns the motion between screens and draws the navigation bars;
 * the page hands each screen over instead of sliding its own layers
 * (`navigation/native-stack.ts`). A phone has one stack for everything. An
 * iPad has the section's list in a column of its own and a stack beside it.
 */
export const nativeStackForm = (
  info = readNativeShellInfo(), scope: NativeStackScope | boolean = false,
): 'phone' | 'pad' | 'phone-split' | null => {
  if (!info) return null
  const clients = (scope === true || scope === 'clients') && supportsNativeClientsStack(info)
  const dev = scope === 'dev' && supportsNativeDevStack(info)
  const projects = scope === 'projects' && supportsNativeProjectsStack(info)
  const finance = scope === 'finance' && supportsNativeFinanceStack(info)
  if (info.formFactor === 'large-phone-landscape') {
    const admin = scope === 'admin' && supportsAdminPhoneStack(info)
    return clients ? 'phone-split' : finance || admin ? 'phone' : null
  }
  if (!(info.nativeStack === 1 && supportsNativeChat(info)) && !clients && !dev && !projects && !finance) return null
  return info.formFactor === 'phone' ? 'phone' : info.formFactor === 'ipad' ? 'pad' : null
}

/** The section a regular build hands over without the chat preview. */
export type NativeStackScope = 'clients' | 'dev' | 'projects' | 'finance' | 'admin'

/** Keep the scoped stack mounted before the phone switches orientation, just as for Finance. */
export const supportsAdminPhoneStack = (info = readNativeShellInfo()): boolean =>
  (info?.formFactor === 'large-phone-landscape' || (info?.formFactor === 'phone' && info.nativeStack === 1))
  && supportsNativeClientsStack(info) && supportsNativeChat(info)
  && Array.isArray(info.nativeAdmin) && info.nativeAdmin.length > 0

export const supportsNativeFinanceStack = (info = readNativeShellInfo()): boolean =>
  supportsNativeClientsStack(info) && Array.isArray(info?.nativeFinance) && info.nativeFinance.length > 0

export const isNativeFinanceRoute = (address: string, info = readNativeShellInfo()): boolean => {
  const section = nativeFinanceSection(address, info?.formFactor === 'ipad')
  return section !== null && supportsNativeFinanceStack(info) && info?.nativeFinance?.includes(section) === true
}

export const supportsNativeStack = (info = readNativeShellInfo()): boolean => nativeStackForm(info) !== null

/** Regular iOS builds can hand over Clients without enabling the chat preview. */
export const supportsNativeClientsStack = (info = readNativeShellInfo()): boolean =>
  info?.app === 'nessie' && info.platform === 'ios'
  && (info.formFactor === 'phone' || info.formFactor === 'ipad' || info.formFactor === 'large-phone-landscape')
  && Array.isArray(info.nativeClients) && info.nativeClients.some(section => typeof section === 'string')
  && matchesNativeApi(info)

/**
 * A build that hands Clients over can hand Dev over the same way, on a phone
 * held upright and on an iPad. A turned phone shows Dev on the page: only
 * Clients has a column of its own there.
 */
export const supportsNativeDevStack = (info = readNativeShellInfo()): boolean =>
  supportsNativeClientsStack(info) && info?.formFactor !== 'large-phone-landscape'
  && Array.isArray(info?.nativeDev) && info.nativeDev.some(section => typeof section === 'string')

/** A build that hands Clients over can hand Projects over the same way, on phone and iPad. */
export const supportsNativeProjectsStack = (info = readNativeShellInfo()): boolean =>
  supportsNativeClientsStack(info) && info?.formFactor !== 'large-phone-landscape'
  && Array.isArray(info?.nativeProjects) && info.nativeProjects.some(section => typeof section === 'string')

/** The Projects screens an installed build draws natively; none where it cannot hand Projects over. */
export const nativeProjectsSections = (info = readNativeShellInfo()): ReadonlySet<string> => {
  if (!info || !Array.isArray(info.nativeProjects)) return new Set()
  const previewPages = info.app === 'nessie' && info.platform === 'android' && info.formFactor === 'phone'
    && supportsNativeChat(info)
  if (!previewPages && !nativeStackForm(info, 'projects')) return new Set()
  return new Set(info.nativeProjects.filter((section): section is string => typeof section === 'string'))
}

/** The Dev screens an installed build draws as native screens; none where it cannot hand Dev over. */
export const nativeDevSections = (info = readNativeShellInfo()): ReadonlySet<string> => {
  if (!info || !Array.isArray(info.nativeDev)) return new Set()
  // An Android phone draws its native pages over the page, in the chat preview; iOS pushes them in its stack.
  const previewPages = info.app === 'nessie' && info.platform === 'android' && info.formFactor === 'phone'
    && supportsNativeChat(info)
  if (!previewPages && !nativeStackForm(info, 'dev')) return new Set()
  // iOS draws Dev's menu from the page's own list, like every other section's. Builds that also
  // advertise a separate Dev menu screen keep it unused.
  return new Set(info.nativeDev.filter((section): section is string => typeof section === 'string'
    && !(section === 'menu' && info.platform === 'ios')))
}

/**
 * The Clients sections an installed build draws as native screens. Only a build
 * that hands chat to the same API and presents the native stack is trusted with
 * them, so an older or mismatched shell keeps every Clients page on the web.
 */
export const nativeClientsSections = (info = readNativeShellInfo()): ReadonlySet<string> => {
  if (!info || !Array.isArray(info.nativeClients) || !nativeStackForm(info, true)) {
    return new Set()
  }
  return new Set(info.nativeClients.filter((section): section is string => typeof section === 'string'))
}

/**
 * The interface app an installed app is: Nessie Family is the family
 * address's app, served from its folder, wherever its WebView's document came
 * from (the address itself, the cached release or the dev server). Nessie,
 * and shells that name no app, are null.
 */
export const nativeInterfaceApp = (info: NativeShellInfo | null = readNativeShellInfo()): InterfaceApp | null => {
  const parsed = TeamInterfaceSchema.safeParse(info?.app)
  return parsed.success && INTERFACE_NATIVE_APP_SCHEMES[parsed.data]
    ? { interface: parsed.data, basePath: INTERFACE_APP_BASE_PATH } : null
}

/** The installed mobile app's team scope. Older shells never declared an app. */
export const nativeTeamInterface = (info: NativeShellInfo | null = readNativeShellInfo()): TeamInterface | null => {
  if (info?.app === 'nessie') return 'work'
  return nativeInterfaceApp(info)?.interface ?? null
}
