import { NATIVE_ADMIN_PAGES } from '@nessie/screen-bar'
import type { AppIconVariant } from '../../modules/nessie-app-icon'
import { IPHONE_TAB_BAR_HEIGHT } from './iphone-tab-bar'
import { SCREEN_SECTIONS } from './navigation-tabs'

export type NativeShellInfo = {
  /**
   * The Home Screen icon in effect, or null when this build cannot switch it
   * (nessie-app-icon). Published with every load, because a reload starts a
   * page that has never heard the answer to an earlier switch.
   */
  chatApiOrigin?: string
  teamPicker?: boolean
  channelsHome?: boolean
  chatPreview?: boolean
  androidPages?: boolean | 2
  /**
   * This build presents the page's screens in a system navigation stack: all
   * of them on a phone, the detail beside its own list column on an iPad.
   */
  nativeStack?: boolean
  /**
   * The Clients sections this build draws natively (`ClientsSection` in
   * modules/nessie-chat/ios/Clients/ClientsRoute.swift). The page routes only these.
   */
  nativeClients?: string[]
  /**
   * The Dev screens this build draws natively (`DevSection` in
   * modules/nessie-chat/ios/DevRoute.swift, and android-ui/dev). On iOS they ride
   * the same handoff as Clients, so a build offers them only where it offers
   * Clients in a stack. Android draws them over the page, in the chat preview.
   */
  nativeDev?: string[]
  nativeAdmin?: string[]
  /** The Projects screens this build draws natively (`ProjectsSection`). */
  nativeProjects?: string[]
  nativeFinance?: string[]
  /**
   * The Nessie Family screens this build draws natively (`FamilySection` in
   * modules/nessie-chat/ios/Family/FamilyRoute.swift and android/.../family).
   * Only the family app has any.
   */
  nativeFamily?: string[]
  appIcon: AppIconVariant | null
  bottomInset: number
  clientId: string
  formFactor: 'ipad' | 'tablet' | 'large-phone-landscape' | 'phone'
  platform: string
  pendingPushPath: string | null
  sideTabs?: boolean
  /**
   * Whether this build can place a CallKit call. The admin asks before it
   * offers the call button a native path, because an older installed build has
   * the button and not the module.
   */
  voiceCall: boolean
  /** This shell reports whether the OS accepted a hosted authorization URL. */
  connectorAuthorizationAcknowledgement: boolean
  fileExport: boolean
  /**
   * This app's own sign-in return (`AUTH_CALLBACK_URL`). The admin asks the
   * provider to return there, since each app owns only its own scheme.
   */
  authCallbackUrl: string
  /** Which app this build is (`APP_VARIANT.id`: `nessie` or `family`); the family app's page routes under `/app`. */
  app: string
}

/**
 * React Native WebView expects an injected script to produce a value. Keep the
 * sentinel on its own line: a builder may end in an expression or IIFE without
 * a terminator, where a space would change the JavaScript grammar.
 */
const CLIENTS_SECTION = /^[a-zA-Z][a-zA-Z0-9]{0,31}$/

/** The module's advertised Clients or Dev sections, kept to well-formed names and at most 32 of them. */
export const readNativeClientsSections = (value: unknown): string[] => Array.isArray(value)
  ? [...new Set(value.filter((item): item is string => typeof item === 'string' && CLIENTS_SECTION.test(item)))]
    .slice(0, 32)
  : []

/**
 * iOS builds ship native Channels, Clients and the unified system navigation stack
 * by default unless explicitly opted out (`EXPO_PUBLIC_NATIVE_CHAT_PREVIEW=0`).
 * Android keeps the legacy RN preview opt-in while Compose pages roll out separately.
 */
export const resolveChatPreviewEnabled = ({
  installed, platform, dev, releaseChannel, envValue,
}: {
  installed: boolean; platform: string; dev: boolean; releaseChannel?: string; envValue?: string
}): boolean => {
  if (!installed) return false
  if (platform === 'ios') return envValue !== '0'
  return (dev || releaseChannel === 'direct') && envValue === '1'
}

/** Both the initial document and later display updates advertise the same capabilities. */
export const nativeChatShellCapabilities = ({
  formFactor, chatPreview, hasNativeStack, hasClientsLandscape, nativeClients, nativeDev = [],
  nativeProjects = [], chatApiOrigin,
}: {
  formFactor: NativeShellInfo['formFactor']; chatPreview: boolean; hasNativeStack: boolean
  hasClientsLandscape?: boolean; nativeClients: string[]; nativeDev?: string[]
  nativeProjects?: string[]; chatApiOrigin?: string
}) => {
  const hasStackLayout = hasNativeStack && (formFactor === 'phone' || formFactor === 'ipad')
  const clientsLandscape = hasNativeStack && hasClientsLandscape && formFactor === 'large-phone-landscape'
  const stackSections = (hasStackLayout && nativeClients.length > 0)
    || (chatPreview && !hasNativeStack && formFactor === 'phone')
  return {
    chatPreview: chatPreview && formFactor !== 'tablet', chatApiOrigin,
    nativeStack: chatPreview && hasStackLayout,
    nativeClients: hasStackLayout || clientsLandscape ? nativeClients : [],
    // Dev and Projects have no landscape column of their own, so a turned phone shows them on the page.
    nativeDev: stackSections ? nativeDev : [],
    nativeProjects: stackSections ? nativeProjects : [],
  }
}

/** The document must confirm the build's scope and API even when the chat preview is enabled. */
export const claimsNativeClientsStack = (
  capabilities: Pick<NativeShellInfo, 'nativeClients' | 'chatApiOrigin'>,
  destination: { clientsStack?: boolean; apiOrigin?: string },
): boolean => Boolean(capabilities.nativeClients?.length && capabilities.chatApiOrigin
  && destination.clientsStack === true && destination.apiOrigin === capabilities.chatApiOrigin)

export const wrapNativeWebViewScript = (script: string): string => `${script}\ntrue;`

export const createNativePushSurfaceClientId = (): string => {
  const fragment = (): string => Math.floor(Math.random() * 0x1_0000_0000)
    .toString(16)
    .padStart(8, '0')
  const random = `${fragment()}${fragment()}${fragment()}${fragment()}`
  return `${random.slice(0, 8)}-${random.slice(8, 12)}-4${random.slice(13, 16)}-8${random.slice(17, 20)}-${random.slice(20, 32)}`
}

// The hosted admin projects a screen onto an older installed shell's last
// accepted section. Publish this build's actual tab set before web content
// loads so it can send `comms` directly to shells that have the sixth tab.
export const nativeShellInfoScript = (info: NativeShellInfo): string => {
  // An iPad that draws its own sections and list column needs neither the page's rail nor its toolbar.
  const padStack = info.nativeStack === true && info.formFactor === 'ipad'
  const sidebar = !padStack && (info.formFactor === 'ipad' || info.formFactor === 'tablet')
  const sections = readNativeClientsSections(info.nativeClients)
  const clients = info.platform === 'ios' && info.app === 'nessie'
    && (info.formFactor === 'phone' || info.formFactor === 'ipad' || info.formFactor === 'large-phone-landscape')
    && sections.length > 0 && info.chatApiOrigin
  const financeSections = readNativeClientsSections(info.nativeFinance)
  const finance = clients
    || (info.androidPages === 2 && info.platform === 'android' && info.app === 'nessie' && info.chatApiOrigin)
  const devSections = readNativeClientsSections(info.nativeDev)
  const projectsSections = readNativeClientsSections(info.nativeProjects)
  const previewPages = info.platform === 'android' && info.app === 'nessie' && info.formFactor === 'phone'
    && info.chatPreview && info.chatApiOrigin
  const androidCompose = info.androidPages === 2 && info.app === 'nessie' && info.platform === 'android'
    && info.chatApiOrigin
  const dev = ((clients && info.formFactor !== 'large-phone-landscape') || previewPages || androidCompose)
    && devSections.length > 0
  const projects = ((clients && info.formFactor !== 'large-phone-landscape') || previewPages || androidCompose)
    && projectsSections.length > 0
  const admin = Object.keys(NATIVE_ADMIN_PAGES).filter(id =>
    Array.isArray(info.nativeAdmin) && info.nativeAdmin.includes(id))
  const adminSupported = info.app === 'nessie' && info.chatApiOrigin && admin.length > 0 && (
    (info.platform === 'ios' && info.chatPreview && (
      (info.nativeStack && ['phone', 'ipad'].includes(info.formFactor))
      || (info.formFactor === 'large-phone-landscape' && clients)))
    || (info.platform === 'android' && info.androidPages === 2 && info.formFactor !== 'ipad'))
  // Nessie Family draws its own sections: in the system stack on iOS, as Compose pages on Android.
  const familySections = readNativeClientsSections(info.nativeFamily)
  const familyPages = info.app === 'family' && info.platform === 'android' && info.androidPages === 2
    && info.formFactor !== 'ipad' && info.chatApiOrigin
  const family = info.app === 'family' && info.chatApiOrigin && familySections.length > 0
    && ((info.platform === 'ios' && info.nativeStack && info.chatPreview) || familyPages)
  const chatCapabilities = {
    ...((info.platform === 'ios' && info.nativeStack || info.platform === 'android' && info.androidPages === 2)
      && info.app === 'nessie' ? { nativeReleaseNotes: 1 } : {}),
    ...(adminSupported ? { nativeAdmin: admin } : {}),
    ...(info.androidPages && info.platform === 'android' && info.app === 'nessie' && info.chatApiOrigin
      && (info.formFactor === 'phone' || (info.androidPages === 2 && info.formFactor !== 'ipad'))
      ? { androidPages: info.androidPages === 2 ? 2 : 1, chatApiOrigin: info.chatApiOrigin,
        ...(info.androidPages === 2 ? { menuColumns: 1, channelPanels: 1, conversationSections: 1 } : {}) } : {}),
    ...(info.nativeStack ? { nativeStack: 1 } : {}),
    ...(info.chatPreview ? { chatPreview: 2, menuColumns: 1, channelPanels: 1, conversationSections: 1 } : {}),
    ...(info.chatPreview || clients ? { chatApiOrigin: info.chatApiOrigin } : {}),
    ...(clients ? { nativeClients: sections } : {}),
    ...(dev ? { nativeDev: devSections } : {}),
    ...(projects ? { nativeProjects: projectsSections } : {}),
    ...(finance && financeSections.length ? { nativeFinance: financeSections } : {}),
    ...(family && familyPages ? { androidPages: 2, chatApiOrigin: info.chatApiOrigin } : {}),
    ...(family ? { nativeFamily: familySections } : {}),
  }
  return `
window.__nessieLocalDictation = true;
window.__nessieNativeDictationControls = true;
window.__nessieNativeShell = { ...${JSON.stringify(chatCapabilities)}, ${info.channelsHome ? 'channelsHome: 1, ' : ''}${info.teamPicker ? 'teamPicker: 1, ' : ''}appIcon: ${JSON.stringify(info.appIcon !== null)}, ${info.sideTabs ? 'sideTabs: true, ' : ''}bottomInset: ${
  JSON.stringify(info.bottomInset)
}, tabletToolbar: ${JSON.stringify(sidebar)}, navigation: ${JSON.stringify(sidebar ? 'sidebar' : 'tabs')}, platform: ${JSON.stringify(info.platform)}, formFactor: ${JSON.stringify(info.formFactor)}, voiceCall: false, scopedVoiceCall: ${JSON.stringify(info.voiceCall)}, connectorAuthorizationAcknowledgement: ${JSON.stringify(info.connectorAuthorizationAcknowledgement)}, fileExport: ${JSON.stringify(info.fileExport)}, authCallbackUrl: ${JSON.stringify(info.authCallbackUrl)}, app: ${JSON.stringify(info.app)}, consentReturn: true, linkShare: true, projectShortcuts: true, navigationTabs: true, screenSections: ${JSON.stringify(SCREEN_SECTIONS)} };
window.__nessieNativeAppForeground = true;
${info.appIcon ? `window.__nessieNativeAppIcon = ${JSON.stringify(info.appIcon)};` : ''}
window.__nessiePushSurfaceClientId = ${JSON.stringify(info.clientId)};
${info.pendingPushPath ? `window.__nessiePendingPushPath = ${JSON.stringify(info.pendingPushPath)};` : ''}
try { window.dispatchEvent(new Event('nessie:native-shell-info')); } catch (e) {}
${info.pendingPushPath ? `try {
  window.dispatchEvent(new CustomEvent('nessie:native-push-path', {
    detail: ${JSON.stringify(info.pendingPushPath)},
  }));
} catch (e) {}` : ''}
true;
`
}

// While the keyboard is up the WebView frame ends at its top edge, above the
// tab bar and the home indicator, so there is nothing left to clear — keeping
// the clearance would open a tab-bar-sized gap between composer and keyboard.
export const nativePhoneTabBarClearanceScript = (
  bottomInset: number, keyboardOpen = false, sideTabs = false,
): string => {
  const safeBottomInset = Number.isFinite(bottomInset) ? Math.max(0, bottomInset) : 0
  const clearance = keyboardOpen ? 0 : (sideTabs ? 0 : IPHONE_TAB_BAR_HEIGHT) + safeBottomInset
  return `
try {
  document.documentElement.style.setProperty(
    '--nessie-native-phone-tabbar-clearance',
    ${JSON.stringify(`${clearance}px`)},
  );
} catch (e) {}
true;
`
}

/**
 * The Android dock's clearance, republished whenever it changes.
 *
 * The injected stylesheet (webview-inject.ts) publishes the dock's resting
 * height for the first paint; this is the live value — it follows the safe
 * area, and it falls to zero on the routes that draw no dock. The admin owns
 * the selectors that spend it (`--nessie-native-bottom-overlay`,
 * admin/src/styles.css), and an inline property on the document element is
 * what lets this value beat the stylesheet's own.
 */
export const nativeAndroidDockClearanceScript = (clearance: number): string => {
  const safeClearance = Number.isFinite(clearance) ? Math.max(0, clearance) : 0
  return `
try {
  document.documentElement.style.setProperty(
    '--nessie-native-bottom-overlay',
    ${JSON.stringify(`${safeClearance}px`)},
  );
} catch (e) {}
true;
`
}

/**
 * The list column's own bottom clearance, so the last row of a channel list
 * stays reachable above the native creation control floating over it. The
 * admin owns the selector that consumes it (admin/src/styles.css): only the
 * app knows which wrapper holds the column, and this publishes the value.
 */
export const nativeListColumnClearanceScript = (clearance: number): string => {
  const safeClearance = Number.isFinite(clearance) ? Math.max(0, clearance) : 0
  return `
try {
  document.documentElement.style.setProperty(
    '--nessie-native-list-column-clearance',
    ${JSON.stringify(`${safeClearance}px`)},
  );
} catch (e) {}
true;
`
}

/**
 * The WebView can be alive while its React application is still mounting. Keep
 * the notification route on `window` as well as emitting the event: the React
 * bridge reads the cached value when it becomes ready, rather than losing a
 * one-shot injected navigation call during startup.
 */
export const nativePushPathScript = (path: string | null): string => path
  ? `
window.__nessiePendingPushPath = ${JSON.stringify(path)};
// A warm notification tap can arrive while React is replacing an effect. Drive
// the installed navigator synchronously when it exists; the retained value and
// event below remain the cold-start and remount fallback.
try {
  if (typeof window.__nessieNavigate === 'function') {
    window.__nessieNavigate(${JSON.stringify(path)});
  }
} catch (e) {}
try {
  window.dispatchEvent(new CustomEvent('nessie:native-push-path', {
    detail: ${JSON.stringify(path)},
  }));
} catch (e) {}
true;
`
  : `delete window.__nessiePendingPushPath;`

export const nativeAppForegroundScript = (foreground: boolean): string => `
window.__nessieNativeAppForeground = ${JSON.stringify(foreground)};
try {
  window.dispatchEvent(new CustomEvent('nessie:native-app-foreground', {
    detail: ${JSON.stringify(foreground)},
  }));
} catch (e) {}
true;
`
