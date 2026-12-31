import AsyncStorage from '@react-native-async-storage/async-storage'
import { requireOptionalNativeModule } from 'expo-modules-core'
import { Linking, Platform } from 'react-native'
import { nativeConsentCallbackUrl } from '@nessie/schemas/team-interface'
import { ADMIN_URL, APP_DISPLAY_NAME, APP_VARIANT, AUTH_CALLBACK_URL } from '../../app-variant'
import { isAndroidLowRamDevice, rememberAndroidLaunch, retireAndroidScope } from '../../components/AndroidPages'
import {
  clearCachedNativeHome, readStartupNativeTheme, saveStartupNativeTabs, saveStartupNativeTheme,
} from '../../components/NativeChannelsHome'
import { chatApiOrigin, chatModule, sendNativeStack } from '../../components/NativeScreens'
import {
  nativeShellPresentationFor, reduceNativeShellPresentation, startupThemeSnapshot,
} from '../../components/native-shell-presentation'
import { nativeCopyFor, type NativeLocale } from '../../i18n/native'
import { belongsToPageConsent } from '../../lib/android-consent'
import { localDictation } from '../../lib/local-dictation'
import { reportMobileFault } from '../../lib/error-reporting'
import { installShell } from '../services/installed'
import { requireSessionModule } from '../session/module'
import type { CoreLayout } from './address'
import { AndroidScreens } from './android-screens'
import { AppCore, type ScreenModule } from './app-core'
import { ShellChrome } from './chrome'
import { forgetEarlierBuilds } from './earlier-builds'
import type { MailboxOrders } from './menu-controller'
import { menuSources } from './menu-sources'
import { KEPT_TABS } from './scene'
import { StackPublisher } from './stack-publisher'
import { FoldStorage, NavigationStorage } from './storage'

/** The core with the one presenter of this platform. The other is null. */
export type RunningCore = { core: AppCore; android: AndroidScreens | null; stack: StackPublisher | null }

const report = (error: unknown): void => {
  if (__DEV__) console.warn('[core]', error)
  reportMobileFault('js_unhandled', error)
}

/** Both halves of the native side: the transport that holds the bearers, and on Android the pages' own caches. */
const screenModule = (): ScreenModule => {
  const module = chatModule
  if (!module) throw new Error('This build has no native screens, so the app core has nothing to show.')
  return {
    admit: (grant, origin) => module.admit(grant, origin),
    retire: owner => module.retire(owner),
    retireScope: generation => {
      module.retireScope(generation)
      retireAndroidScope(generation)
    },
    keepReads: (origin, userId, teams) => module.keepReads(origin, userId, teams),
    accounts: (owner, json) => module.accounts(owner, json),
    // On Android a page with another session starts again. A project's overview and its board keep their place.
    followsQuery: page => Platform.OS === 'ios' || /^\/projects\/[^/]+(?:\/board)?$/.test(page),
  }
}

const createChrome = (): ShellChrome => {
  const blank = nativeShellPresentationFor(APP_VARIANT.chrome)
  const last = readStartupNativeTheme()
  return new ShellChrome(last ? reduceNativeShellPresentation(blank, last) : blank, blank)
}

/** The order the native Mail screens read (`ClientsMailboxOrder.swift`, `MailboxOrder.kt`). */
const mailboxOrders = (apiOrigin: string): MailboxOrders | undefined => {
  const native = requireOptionalNativeModule<{
    mailboxOrder(origin: string, user: string, organization: string, team: string): string[]
    saveMailboxOrder(origin: string, user: string, organization: string, team: string, ids: string[]): void
  }>(Platform.OS === 'android' ? 'NessieAndroidPages' : 'NessieChat')
  return native ? {
    read: (user, organization, team) => native.mailboxOrder(apiOrigin, user, organization, team),
    write: (user, organization, team, ids) => native.saveMailboxOrder(apiOrigin, user, organization, team, ids),
  } : undefined
}

/** Keeps the tabs and the team's colours for the first frame of the next cold start. */
const keepAppearance = ({ chrome, navigation, store }: AppCore): void => {
  let tabs = ''
  navigation.subscribe(() => {
    const { sections } = navigation.getView()
    const next = sections ? JSON.stringify(sections.tabs) : ''
    if (next === tabs) return
    tabs = next
    if (!sections) return
    saveStartupNativeTabs(sections.tabs)
  })
  let theme = ''
  chrome.subscribe(() => {
    const state = chrome.getState()
    // Signing out forgets the colours, so the same team saves them again when it is back.
    if (!store.session()) theme = ''
    // The app's own colours are no team's, and a signed-out screen keeps nothing.
    if (!state.themed || !store.session()) return
    const snapshot = startupThemeSnapshot(state)
    const next = JSON.stringify(snapshot)
    if (next === theme) return
    theme = next
    saveStartupNativeTheme(snapshot)
  })
}

const create = (layout: CoreLayout, locale: NativeLocale): RunningCore => {
  if (!chatApiOrigin) throw new Error('This build names no API origin that native screens may use.')
  const app = APP_VARIANT.id === 'family' ? 'family' : 'nessie'
  const screens = screenModule()
  const chrome = createChrome()
  const android = Platform.OS === 'android' ? new AndroidScreens(isAndroidLowRamDevice() ? 2 : KEPT_TABS) : null
  const stack = android ? null : new StackPublisher(sendNativeStack, stackChrome(chrome, locale))
  const presenter = android ?? stack
  if (!presenter) throw new Error('This platform has no presenter for the app core.')
  const shell = installShell({
    app, apiOrigin: chatApiOrigin, callbackUrl: AUTH_CALLBACK_URL, report,
    showAssistant: state => chatModule?.assistant(state),
  })
  const core = new AppCore({
    links: {
      app, adminUrl: ADMIN_URL, authCallbackUrl: AUTH_CALLBACK_URL, consentCallbackUrl: nativeConsentCallbackUrl(app),
    },
    appName: APP_DISPLAY_NAME,
    apiOrigin: chatApiOrigin,
    session: requireSessionModule({ apiOrigin: chatApiOrigin, adminOrigin: new URL(ADMIN_URL).origin }),
    screens, presenter, chrome, layout, locale,
    menus: menuSources({ homeWidgets: Platform.OS === 'ios' && APP_VARIANT.id !== 'family' }),
    storage: new NavigationStorage(report, AsyncStorage),
    folds: new FoldStorage(report, AsyncStorage),
    orders: mailboxOrders(chatApiOrigin),
    forget: everything => {
      clearCachedNativeHome(!everything)
      if (everything) rememberAndroidLaunch(false)
    },
    remember: () => rememberAndroidLaunch(true),
    openOutside: url => { Linking.openURL(url).catch(report) },
    openDictation: () => { void localDictation({ action: 'open' }).catch(report) },
    ownConsent: belongsToPageConsent,
    report,
    slots: shell.slots,
    services: shell.services,
  })
  shell.attach(core)
  keepAppearance(core)
  forgetEarlierBuilds([ADMIN_URL, chatApiOrigin], report)
  return { core, android, stack }
}

/** What the iPad's sections column shows beside the tabs. */
export const stackChrome = (chrome: ShellChrome, locale: NativeLocale) => {
  const { attentionBadges, creationOffers } = chrome.getState()
  return { copy: nativeCopyFor(locale), badges: attentionBadges, offers: creationOffers }
}

let running: RunningCore | null = null

/** One core for the life of the process: a remounted shell finds its screens and its session as they were. */
export const runningCore = (layout: CoreLayout, locale: NativeLocale): RunningCore =>
  running ??= create(layout, locale)

export { report as reportCoreFault }
