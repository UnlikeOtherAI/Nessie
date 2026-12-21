import type { AndroidHandoff } from '../lib/use-android-start'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Platform, StyleSheet } from 'react-native'
import { NATIVE_DEV_SECTIONS } from '@nessie/screen-bar'
import { AndroidPage, AndroidPageLayers, hasAndroidPages, retireAndroidScope } from './AndroidPages'
import { AndroidAdmissions, isComposePage } from '../lib/android-pages'
import { requireOptionalNativeModule } from 'expo-modules-core'
import { type NativeChatAction } from '../../modules/nessie-chat'
import { getChatModule, getChatScreen } from '../../modules/nessie-chat/platform'
import type { NativeLocale } from '../i18n/native'
import { isNativeFileExportSource } from '../lib/native-file-export'
import { installNativeChatDictation, type ChatDictationModule } from '../lib/native-chat-dictation-install'
import type { NativeShellPresentation } from './native-shell-presentation'
import { nativeChatApiOrigin, nativeChatGrant } from '../lib/native-chat-origin'
import { ADMIN_URL, APP_VARIANT } from '../app-variant'
import {
  claimsNativeClientsStack, nativeChatShellCapabilities, readNativeClientsSections,
  resolveChatPreviewEnabled, type NativeShellInfo,
} from '../lib/native-shell'
import { nativeChatPalette } from './native-chat-palette'
import {
  NATIVE_STACK_IDLE, parseNativeStackTop, type NativeStackMessage, type NativeStackTop,
} from '../lib/native-stack'

type ColumnBounds = { left: number; top: number; width: number; height: number }
type Destination = {
  generation: string; key: string; address: string; parent: string | null; kind: 'chat' | 'menu' | 'web'
  depth?: number; clientsStack?: boolean; apiOrigin?: string
}
type Admission = {
  owner: string; path: string; generation: string; routeKey?: string; sheetFor?: string; hasSections?: boolean
}
type Column = {
  generation?: string; routeKey?: string; kind: 'panel' | 'menu'; owner: string; epoch: number
  revision: number; json: string; bounds: ColumnBounds
}

type Grant = {
  owner: string; path: string; generation: string; userId: string; token: string
  teamId: string; organizationId: string; apiOrigin: string; teamGoogleReviewURL?: string; sections?: string
}
export const chatApiOrigin = nativeChatApiOrigin(ADMIN_URL, process.env.EXPO_PUBLIC_CHAT_API_ORIGIN)
const installedChat = APP_VARIANT.id === 'nessie' && chatApiOrigin ? getChatModule() : null
export const chatPreviewEnabled = resolveChatPreviewEnabled({
  installed: Boolean(installedChat && !hasAndroidPages),
  platform: Platform.OS,
  dev: __DEV__,
  releaseChannel: process.env.EXPO_PUBLIC_RELEASE_CHANNEL,
  envValue: process.env.EXPO_PUBLIC_NATIVE_CHAT_PREVIEW,
})
/**
 * The app presents the page's screens, web ones included, in a system navigation
 * stack (modules/nessie-chat/ios/PhoneStack.swift): every screen on an iPhone, the
 * detail beside its own list column on an iPad. The stack reduces the page's
 * messages itself, so they are handed to it one by one in the order they came.
 */
const hasNativeStack = Platform.OS === 'ios' && installedChat?.phoneStackVersion === 1
  && typeof installedChat.stackMessage === 'function'
/**
 * The Clients sections this build draws natively (modules/nessie-chat/ios/Clients).
 * Only a build with the native stack pushes them, so none are offered without it.
 */
const nativeClientsSections = hasNativeStack
  && (chatPreviewEnabled || typeof installedChat?.admitClients === 'function')
  ? readNativeClientsSections(installedChat?.clientsSections) : []
/**
 * The Dev screens this build draws natively: pushed by the same stack as Clients on iOS
 * (modules/nessie-chat/ios/DevRoute.swift), drawn over the page in Android's preview (android-ui/dev).
 */
const nativeDevSections = nativeClientsSections.length || (Platform.OS === 'android' && chatPreviewEnabled)
  ? readNativeClientsSections(installedChat?.devSections) : []
const androidPages = Boolean(hasAndroidPages && installedChat)
const chatModule = chatPreviewEnabled || nativeClientsSections.length || androidPages ? installedChat : null
export const nativeChatCapabilities = (formFactor: NativeShellInfo['formFactor']) => ({
  androidPages: androidPages && formFactor !== 'ipad' ? 2 as const : false,
  ...nativeChatShellCapabilities({
    formFactor, chatPreview: chatPreviewEnabled, hasNativeStack,
    hasClientsLandscape: installedChat?.clientsLandscapeVersion === 1 && typeof installedChat.admitClients === 'function',
    nativeClients: nativeClientsSections, nativeDev: nativeDevSections, chatApiOrigin,
  }),
  ...(androidPages ? { nativeDev: [...NATIVE_DEV_SECTIONS] } : {}),
})
export const sendNativeStack = (message: NativeStackMessage): void => {
  if (hasNativeStack) chatModule?.stackMessage?.(JSON.stringify(message))
}
const presentsCreation = (path: string) => {
  const clean = path.split('?')[0] ?? ''
  return clean === '/channels/new' || clean === '/compose/channel' || clean === '/compose/project'
    || clean === '/compose/ticket' || clean === '/compose/clients-contacts' || clean === '/compose/clients-list'
    || clean === '/compose/clients-channel' || clean === '/compose/clients-intro'
}
const presentsSheet = (path: string) => path === '/account-menu' || presentsCreation(path)
const Screen = chatModule ? getChatScreen() : null
const hasCreationPresenter = Boolean(chatModule?.presentCreation && chatModule.addListener)

function NativeCreationPresentation({ owner, palette }: { owner: string; palette: Record<string, string> }) {
  useEffect(() => { chatModule?.presentCreation?.(owner, palette) }, [owner, palette])
  return null
}

// Keep the credential out of view props, navigation state, logs and persistent storage.
export function useNativeChatPreview(
  runScript: (script: string) => void, locale: NativeLocale, refreshStatusInk: () => void,
  formFactor: NativeShellInfo['formFactor'],
) {
  const capabilities = nativeChatCapabilities(formFactor)
  const nativePages = capabilities.androidPages && !chatPreviewEnabled
  const androidRoute = useRef(new AndroidAdmissions())
  const handoff = useRef<(AndroidHandoff & {
    owner?: string; generation?: string; awaitingSections?: boolean
  }) | undefined>(undefined)
  const queueHandoff = (pending?: AndroidHandoff) => { handoff.current = pending }
  const [painted, setPainted] = useState<string | null>(null)
  const [editingOwner, setEditingOwner] = useState<string>()
  const sendAction = useCallback((event: NativeChatAction) => {
    runScript(`window.dispatchEvent(new CustomEvent('nessie:native-chat-navigation',{detail:${JSON.stringify(event)}}))`)
  }, [runScript])
  useEffect(() => {
    if (!hasCreationPresenter) return
    const subscription = chatModule?.addListener?.('onCreation', sendAction)
    return () => subscription?.remove()
  }, [sendAction])
  useEffect(() => {
    const subscription = chatModule?.addListener?.('onStatusInk', refreshStatusInk)
    return () => subscription?.remove()
  }, [refreshStatusInk])
  // The message box dictates through the app's own on-device dictation, never a second engine.
  useEffect(() => {
    if (!androidPages) return
    const { installClientRenderer } = require('../lib/android-client-renderer.android') as typeof import('../lib/android-client-renderer.android')
    return installClientRenderer(requireOptionalNativeModule('NessieAndroidChat'))
  }, [])

  useEffect(() => installNativeChatDictation(androidPages
    ? requireOptionalNativeModule<ChatDictationModule>('NessieAndroidChat') : chatPreviewEnabled ? chatModule : null), [])
  useEffect(() => {
    if (chatPreviewEnabled) {
      type Preferences = { setPreferencesAsync(v: object): Promise<void> }
      const preferences = requireOptionalNativeModule<Preferences>('DevMenuPreferences')
      void preferences?.setPreferencesAsync({ showFloatingActionButton: false }).catch(() => undefined)
    }
  }, [])
  const [admissions, setAdmissions] = useState<Admission[]>([])
  const [destination, setDestination] = useState<Destination | null>(null)
  const [columns, setColumnState] = useState<Column[]>([])
  // The native stack is told about a list or a screen at once, and can answer (a list says it
  // is on screen) before React has committed the state that message caused. What a native
  // event is checked against is therefore kept beside the state, never read from a render.
  const liveColumns = useRef<Column[]>([])
  const liveAdmissions = useRef<Admission[]>([])
  const clientsStackGeneration = useRef<string | null>(null)
  const canUseClientsStack = capabilities.nativeClients.length > 0
  const clientsStackActive = () => canUseClientsStack && clientsStackGeneration.current !== null
  const stackActive = () => capabilities.nativeStack || clientsStackActive()
  const setColumns = (change: (current: Column[]) => Column[]) => {
    liveColumns.current = change(liveColumns.current)
    setColumnState(liveColumns.current)
  }
  const setScreens = (change: (current: Admission[]) => Admission[]) => {
    liveAdmissions.current = change(liveAdmissions.current)
    setAdmissions(liveAdmissions.current)
  }
  const [webMenuOpen, setWebMenuOpen] = useState(false)
  const [creationOwner, setCreationOwner] = useState<string | null>(null)
  const [stackTop, setStackTop] = useState<NativeStackTop>(NATIVE_STACK_IDLE)
  // The outgoing native scene remains mounted while the next menu obtains its command owner.
  const drawnScope = useRef<string | undefined>(undefined)
  const unavailableMenus = useRef(new Set<string>())
  const nextEpoch = useRef(0)
  const epoch = useRef<number | undefined>(undefined)
  const revisions = useRef(new Map<string, number>())
  const documentReady = (source: string) => {
    if (!chatModule || !isNativeFileExportSource(source, ADMIN_URL)) return
    const current = epoch.current ?? ++nextEpoch.current
    epoch.current = current
    const notifyReady = "window.dispatchEvent(new Event('nessie:native-chat-ready'));"
    runScript('window.__nessieNativeChatEpoch=' + current + ';' + notifyReady)
  }
  const retire = useCallback(() => {
    androidRoute.current = new AndroidAdmissions()
    setPainted(null)
    epoch.current = undefined
    revisions.current.clear()
    drawnScope.current = undefined
    unavailableMenus.current.clear()
    setCreationOwner(null)
    sendNativeStack({ t: 'reset' })
    clientsStackGeneration.current = null
    // The native stack decides whether `reset` clears a cached cold-start home
    // or leaves it on screen while the WebView boots, and reports its own state.
    if (!capabilities.nativeStack) setStackTop(NATIVE_STACK_IDLE)
    liveColumns.current = []
    liveAdmissions.current = []
    chatModule?.retire(''); setAdmissions([]); setColumnState([]); setDestination(null); setWebMenuOpen(false)
  }, [capabilities.nativeStack])
  const leaveClientsStack = useCallback(() => {
    if (clientsStackGeneration.current === null) return
    clientsStackGeneration.current = null
    sendNativeStack({ t: 'reset' })
    for (const { owner } of liveAdmissions.current) chatModule?.retire(owner)
    liveAdmissions.current = []
    liveColumns.current = []
    drawnScope.current = undefined
    unavailableMenus.current.clear()
    setDestination(null)
    setAdmissions([])
    setColumnState([])
    setStackTop(NATIVE_STACK_IDLE)
    setWebMenuOpen(false)
  }, [])
  useEffect(() => {
    if (!canUseClientsStack && !capabilities.nativeStack) leaveClientsStack()
  }, [canUseClientsStack, capabilities.nativeStack, leaveClientsStack])
  useEffect(() => {
    if (!androidPages || chatPreviewEnabled || nativePages) return
    androidRoute.current.leave()
    setPainted(null)
    for (const { owner } of liveAdmissions.current) chatModule?.retire(owner)
    liveAdmissions.current = []
    setAdmissions([])
    setWebMenuOpen(false)
  }, [nativePages])
  const receiveColumn = (raw: unknown, source: string) => {
    if (!chatModule || (!nativePages && !chatPreviewEnabled && !stackActive())
      || !isNativeFileExportSource(source, ADMIN_URL) || !raw || typeof raw !== 'object') return
    const { type, owner, epoch: sourceEpoch, retire: remove, bounds, model, revision,
      generation, routeKey, departing, ownColumn } = raw as {
      type?: string; owner: string; generation?: string; routeKey?: string; epoch?: number
      retire?: boolean; departing?: boolean; ownColumn?: boolean; bounds?: ColumnBounds
      model?: { entries?: unknown[]; controls?: unknown[] }; revision: number
    }
    const kind = type === 'nessie:channel-panel' ? 'panel' : 'menu'
    const scopedClients = !capabilities.nativeStack && clientsStackActive()
    if (kind === 'panel' && ((!chatPreviewEnabled && !nativePages) || scopedClients)) return
    if (scopedClients && (generation !== clientsStackGeneration.current || typeof routeKey !== 'string')) return
    if (typeof owner !== 'string' || !/^[a-f0-9-]{36}$/i.test(owner)) return
    if (!epoch.current || sourceEpoch !== epoch.current || !Number.isSafeInteger(revision)
      || revision <= (revisions.current.get(owner) ?? 0)) return
    revisions.current.set(owner, revision)
    if (remove || !bounds || !['top', 'left', 'width', 'height'].every(key => {
      const value = bounds[key as keyof ColumnBounds]
      return Number.isFinite(value) && value >= -1 && value <= 16384
    }) || !Array.isArray(kind === 'panel' ? model?.controls : model?.entries)) {
      if (kind === 'menu' && routeKey && !departing) unavailableMenus.current.add(routeKey)
      if (stackActive()) sendNativeStack({ t: 'regionGone', owner })
      setColumns(current => current.filter(column => column.owner !== owner))
      return
    }
    if (kind === 'menu' && routeKey && generation) {
      unavailableMenus.current.delete(routeKey)
      drawnScope.current = generation
    }
    if (stackActive()) {
      if (kind === 'panel') sendNativeStack({ t: 'panel', owner, revision, bounds, panel: model })
      else if (routeKey && generation) {
        sendNativeStack({ t: 'menu', owner, generation, routeKey, revision, model, bounds, own: ownColumn === true })
      } else sendNativeStack({ t: 'column', owner, revision, model, bounds })
    }
    const column: Column = { kind, owner, generation, routeKey, epoch: sourceEpoch, revision, bounds,
      json: JSON.stringify({ model, revision }) }
    setColumns(current => [...current.filter(other => other.owner !== owner), column])
  }
  const receive = (raw: unknown, source: string) => {
    if (!chatModule || !isNativeFileExportSource(source, ADMIN_URL) || !raw || typeof raw !== 'object') return
    const data = raw as Grant & {
      epoch?: number; destination?: Destination; routeKey?: string; sheetFor?: string
      routeBase?: string; teamGoogleReviewURL?: string
      retireScope?: string; retire?: boolean; denied?: boolean; accounts?: unknown[]
    }
    if (!epoch.current || data.epoch !== epoch.current) return
    if (data.destination) {
      const next = data.destination
      if (['menu', 'chat', 'web'].includes(next.kind) && typeof next.generation === 'string'
        && typeof next.key === 'string' && typeof next.address === 'string' && next.address.startsWith('/')
        && (next.parent === null || typeof next.parent === 'string')) {
        if (nativePages) {
          if (next.apiOrigin !== chatApiOrigin) return
          androidRoute.current.move(next)
          const stale = liveAdmissions.current.filter(page => !androidRoute.current.admits(page))
          for (const page of stale) {
            androidRoute.current.retire(page.owner)
            chatModule.retire(page.owner)
          }
          if (stale.length) {
            setPainted(owner => stale.some(page => page.owner === owner) ? null : owner)
            setScreens(prev => prev.filter(page => androidRoute.current.admits(page)))
          }
          return
        }
        const clients = claimsNativeClientsStack(capabilities, next)
        if (clients) {
          clientsStackGeneration.current = next.generation
        } else if (capabilities.nativeStack) {
          clientsStackGeneration.current = null
        } else {
          if (!chatPreviewEnabled && next.apiOrigin !== chatApiOrigin) return
          leaveClientsStack()
        }
        if (!chatPreviewEnabled && !clients) return
        if (next.kind === 'web' || drawnScope.current !== next.generation) drawnScope.current = undefined
        for (const key of unavailableMenus.current) if (key !== next.key) unavailableMenus.current.delete(key)
        if (stackActive()) sendNativeStack({ t: 'destination', kind: next.kind, key: next.key, address: next.address,
          parent: next.parent, generation: next.generation,
          clientsSplit: clients && formFactor === 'large-phone-landscape',
          depth: typeof next.depth === 'number' && Number.isSafeInteger(next.depth) && next.depth > 0 ? next.depth : 0 })
        setDestination(next)
      }
      return
    }
    if (typeof data.retireScope === 'string' && data.retireScope.length > 0) {
      const scope = data.retireScope
      if (handoff.current?.generation === scope) queueHandoff()
      if (nativePages) { androidRoute.current.retireScope(scope); retireAndroidScope(scope) }
      if (clientsStackGeneration.current === scope) {
        if (capabilities.nativeStack) clientsStackGeneration.current = null
        else leaveClientsStack()
      }
      if (drawnScope.current === scope) drawnScope.current = undefined
      unavailableMenus.current.clear()
      if (capabilities.nativeStack) sendNativeStack({ t: 'retireScope', generation: scope })
      chatModule.retireScope(scope)
      setScreens(current => current.filter(screen => screen.generation !== scope))
      setColumns(current => current.filter(column => column.generation !== scope))
      setDestination(current => current?.generation === scope ? null : current)
      return
    }
    if (typeof data.owner !== 'string' || !/^[a-fA-F0-9-]{36}$/.test(data.owner)) return
    if (Array.isArray(data.accounts)) {
      if (chatPreviewEnabled || (nativePages && liveAdmissions.current.some(page => page.owner === data.owner
          && androidRoute.current.admits(page)))) chatModule.accounts(data.owner, JSON.stringify(data.accounts))
      return
    }
    if (data.retire) {
      if (nativePages) {
        if (handoff.current?.owner === data.owner) queueHandoff()
        androidRoute.current.retire(data.owner)
        setPainted(owner => owner === data.owner ? null : owner)
      }
      if (!chatPreviewEnabled && !liveAdmissions.current.some(screen => screen.owner === data.owner)) return
      if (data.denied) setDestination(current => current?.key === data.routeKey ? null : current)
      if (stackActive()) sendNativeStack({ t: 'retire', owner: data.owner })
      chatModule.retire(data.owner)
      setScreens(prev => prev.filter(item => item.owner !== data.owner))
    } else if (chatApiOrigin) {
      const grant = nativeChatGrant(data, ADMIN_URL, chatApiOrigin, source)
      if (!grant) return
      const previewGrant = chatPreviewEnabled && (capabilities.nativeStack
        || !clientsStackActive() || data.path === '/account-menu')
      if (nativePages) {
        if (!isComposePage(grant.path ?? '', formFactor === 'tablet') || !androidRoute.current.admits(data)) return
        chatModule.admit(grant, chatApiOrigin)
        const pending = handoff.current
        if (pending && !data.sheetFor) {
          const scope = [grant.userId, grant.organizationId, grant.teamId]
          if (scope.some((value, index) => pending.scope[index] !== value)
            || (pending.generation && pending.generation !== grant.generation)
            || (pending.owner && pending.owner !== data.owner)) queueHandoff()
          else if (pending.awaitingSections && grant.sections && pending.action && grant.path === pending.path) {
            queueHandoff()
            sendAction({ ...pending.action, owner: data.owner })
          }
          else {
            pending.owner = data.owner
            pending.generation = data.generation
          }
        }
      } else if (!previewGrant) {
        if (clientsStackGeneration.current !== data.generation
          || !chatModule.admitClients?.(grant, chatApiOrigin)) return
      } else chatModule.admit(grant, chatApiOrigin)
      if (data.path !== '/channels-home' && !presentsSheet(data.path)) drawnScope.current = data.generation
      // The grant first: the stack looks a conversation's session up by the owner it is told here.
      if (stackActive()) {
        if (data.path === '/channels-home') {
          sendNativeStack({ t: 'home', owner: data.owner, generation: data.generation })
        } else if (!presentsSheet(data.path)) {
          sendNativeStack({ t: 'admit', owner: data.owner, path: data.path,
            routeKey: typeof data.routeKey === 'string' ? data.routeKey : null, generation: data.generation })
        }
      }
      const screen = { owner: data.owner, path: data.path, routeKey: data.routeKey, generation: data.generation,
        sheetFor: data.sheetFor, hasSections: Boolean(data.sections) }
      setScreens(prev => [...prev.filter(item => item.owner !== data.owner), screen])
    }
  }
  const home = admissions.find(item => item.path === '/channels-home' && item.generation === destination?.generation)
  const screens = admissions.filter(item => item.path !== '/channels-home')
  const sheets = screens.filter(item => nativePages ? item.sheetFor !== undefined : presentsSheet(item.path))
  const nativeSheetOpen = sheets.length > 0
  const overlayOpen = webMenuOpen || nativeSheetOpen
  const homeShowing = Boolean(home && destination?.kind === 'menu' && destination.address === '/channels'
    && !webMenuOpen)
  const nativeChannelsRoot = Boolean(home && creationOwner === home.owner)
  const androidPage = nativePages
    ? screens.find(item => !item.sheetFor && androidRoute.current.admits(item)) : undefined
  const active = nativePages ? androidRoute.current.presented(androidPage, painted)
    : destination ? destination.kind === 'chat'
      : screens.some(screen => !presentsSheet(screen.path) && (!androidPages || chatPreviewEnabled))
  const menu = destination?.kind === 'menu' ? columns.find(column => column.kind === 'menu'
      && column.generation === destination.generation && column.routeKey === destination.key) : undefined
  const preparingMenu = destination?.kind === 'menu' && drawnScope.current === destination.generation
    && !unavailableMenus.current.has(destination.key)
  const coversWeb = !webMenuOpen && (active || (!nativePages && (Boolean(menu) || preparingMenu)))
  const renderSheets = (theme: NativeShellPresentation) => {
    if (!Screen) return null
    const palette = nativeChatPalette(theme, 0, locale)
    if (nativePages) {
      const sheet = sheets.at(-1)
      return sheet && androidRoute.current.admits(sheet) ? <AndroidPage key={sheet.owner} owner={sheet.owner} presented
        palette={{ ...palette, sheet: 'true' }} onAction={({ nativeEvent }) => {
          if (sheet.owner === nativeEvent.owner && androidRoute.current.admits(sheet)) sendAction(nativeEvent)
        }} /> : null
    }
    // Keep sheet owners mounted across content changes, so their dismissal can
    // reach the web handler even when a transient menu or the native home shows.
    return sheets.map(({ owner, path }) => hasCreationPresenter && presentsCreation(path)
      ? <NativeCreationPresentation key={owner} owner={owner} palette={palette} />
      : <Screen key={owner} owner={owner} palette={palette} style={styles.account} onAction={({ nativeEvent }) => {
        if (nativeEvent.owner === owner) sendAction(nativeEvent)
      }} />)
  }
  /** What the Channels home asks of the shell; anything else is the page's to answer. */
  const homeAction = (nativeEvent: NativeChatAction, owner: string) => {
    if (nativeEvent.id === 'team-picker') runScript('window.__nessieToggleTeamMenu?.(16)')
    else if (nativeEvent.id === 'account') runScript('window.__nessieToggleAccountMenu?.()')
    else if (nativeEvent.id === 'present-account-web') runScript('window.__nessieOpenWebAccountMenu?.()')
    else if (nativeEvent.id === 'create' && nativeEvent.value.startsWith('channel:')) {
      const projectId = nativeEvent.value.slice('channel:'.length)
      runScript(`window.__nessieCreateChannelForProject?.(${JSON.stringify(projectId)})`)
    } else if (nativeEvent.id === 'create' && ['project', 'channel', 'message', 'ticket'].includes(nativeEvent.value)) {
      runScript(`window.__nessieCreateFromPhoneMenu?.(${JSON.stringify(nativeEvent.value)})`)
    } else if (nativeEvent.id === 'creation-available') {
      if (nativeEvent.value === 'true') setCreationOwner(owner)
      else setCreationOwner(current => current === owner ? null : current)
    } else if (nativeEvent.id === 'status-ink') refreshStatusInk()
    else sendAction(nativeEvent)
  }
  const send = ({ nativeEvent }: { nativeEvent: NativeChatAction }) => {
    if (nativeEvent.id === 'defer-push') {
      const admitted = liveAdmissions.current.find(page => page.owner === nativeEvent.owner)
      if (admitted && (!nativePages || androidRoute.current.admits(admitted))) {
        setEditingOwner(current => nativeEvent.value === 'true' ? nativeEvent.owner
          : current === nativeEvent.owner ? undefined : current)
      }
      return
    }
    if (webMenuOpen && !(nativePages && (nativeEvent.id === 'renew' || nativeEvent.id === 'present-web'))) return
    const column = liveColumns.current.find(item => nativeEvent.owner === item.kind + '/' + item.owner)
    if (column) {
      if (nativeEvent.columnRevision !== column.revision) return
      const detail = { owner: column.owner, epoch: column.epoch, revision: column.revision, id: nativeEvent.id,
        to: nativeEvent.value || undefined }
      const name = 'nessie:' + column.kind + (nativeEvent.id === 'presented' ? '-presented' : '-command')
      runScript(`window.dispatchEvent(new CustomEvent('${name}',{detail:${JSON.stringify(detail)}}))`)
    } else if (liveAdmissions.current.some(screen => screen.owner === nativeEvent.owner
      && screen.path !== '/channels-home')) {
      const owner = liveAdmissions.current.find(item => item.owner === nativeEvent.owner)
      if (nativePages && owner && (owner.path === '/channels' || nativeEvent.id === 'team-picker'
        || nativeEvent.id === 'account' || nativeEvent.id === 'create')) homeAction(nativeEvent, owner.owner)
      else sendAction(nativeEvent)
    }
  }
  const renderHome = (theme: NativeShellPresentation, bottom: number, creationClearance: number) => {
    if (!Screen || !home) return null
    return <Screen key={home.owner} owner={home.owner}
      palette={{ ...nativeChatPalette(theme, bottom, locale), creationClearance: String(creationClearance) }}
      style={StyleSheet.absoluteFill} onAction={({ nativeEvent }) => {
        if (nativeEvent.owner === home.owner) homeAction(nativeEvent, home.owner)
      }} />
  }
  /**
   * The navigation stack: one view, for as long as the shell is on screen. `onShell` hears
   * what the iPad's own column asks of the shell: a section, something to create.
   */
  const renderStack = (
    theme: NativeShellPresentation, bottom: number, creationClearance: number,
    onShell?: (id: string, value: string) => void,
  ) => {
    if (!Screen || !stackActive()) return null
    return <Screen owner="stack"
      palette={{ ...nativeChatPalette(theme, bottom, locale), creationClearance: String(creationClearance) }}
      style={StyleSheet.absoluteFill} onAction={({ nativeEvent }) => {
        if (nativeEvent.owner === 'stack') {
          const top = nativeEvent.id === 'state' ? parseNativeStackTop(nativeEvent.value) : null
          if (top) setStackTop(current => current.kind === top.kind && current.depth === top.depth
            && current.bar === top.bar ? current : top)
          else if (nativeEvent.id !== 'state') onShell?.(nativeEvent.id, nativeEvent.value)
          return
        }
        const owner = liveAdmissions.current.find(item => item.path === '/channels-home'
          && item.owner === nativeEvent.owner)
        if (owner) homeAction(nativeEvent, owner.owner)
        else send({ nativeEvent })
      }} />
  }
  // Rebind an outstanding navigation or menu action to the painted, freshly authenticated owner.
  const onAndroidReady = (event: NativeChatAction) => {
    setPainted(event.owner)
    sendAction(event)
    const pending = handoff.current
    if (!pending || pending.owner !== event.owner || !androidPage || androidPage.owner !== event.owner) return
    queueHandoff()
    if (androidPage.path === pending.path) {
      // A section intent also needs the route's current panel model for Admin to validate it.
      if (pending.action?.id === 'present-web' && pending.action.value.endsWith('?tab=triggers')
        && !androidPage.hasSections) {
        handoff.current = { ...pending, awaitingSections: true }
        return
      }
      if (pending.action) homeAction({ ...pending.action, owner: event.owner }, event.owner)
    } else if (androidPage.path === '/channels') {
      if (pending.action) handoff.current = { ...pending, owner: undefined }
      sendAction({ owner: event.owner, id: 'navigate', value: pending.path })
    }
  }
  const render = (
    bottom: number, theme: NativeShellPresentation, stackLayer: boolean, header: number, covered: boolean,
  ) => {
    if (nativePages) {
      if (stackLayer) return null
      return <AndroidPageLayers page={androidPage}
        listRight={theme.listColumn?.section === 'channels' ? theme.listColumn.right : undefined}
        palette={nativeChatPalette(theme, bottom, locale)}
        tablet={formFactor === 'tablet' || formFactor === 'large-phone-landscape'} columns={columns}
        hidden={webMenuOpen || nativeSheetOpen} covered={covered} painted={painted} admissions={androidRoute.current}
        send={send} onReady={onAndroidReady} />
    }
    if (!Screen || !chatPreviewEnabled) return null
    const palette = nativeChatPalette(theme, bottom, locale)
    const page = screens.find(screen => screen.routeKey === destination?.key
      && screen.generation === destination?.generation
      && !presentsSheet(screen.path))
    // The iPhone draws every destination in its navigation stack; this view is Android's.
    if (stackLayer && destination && Platform.OS !== 'ios') {
      return <>
        <Screen key={destination.generation} owner="navigation" palette={palette}
          navigation={JSON.stringify({ ...destination, owner: page?.owner ?? null,
            menuOwner: menu?.owner ?? null, menu: menu && JSON.parse(menu.json), bounds: menu?.bounds, header })}
          pointerEvents={coversWeb ? 'auto' : 'none'} accessibilityElementsHidden={!coversWeb} importantForAccessibility={coversWeb ? 'auto' : 'no-hide-descendants'}
          style={[StyleSheet.absoluteFill, !coversWeb && styles.covered]}
          onAction={send} />
      </>
    }
    if (stackLayer) return null
    return <>
      {!webMenuOpen && !screens.length && columns.filter(column => column !== menu).map(column => (
        <Screen key={column.owner} owner={column.kind + '/' + column.owner}
          {...(column.kind === 'panel' ? { panel: column.json } : { column: column.json })}
          palette={palette} style={{ position: 'absolute', ...column.bounds }} onAction={send} />
      ))}
      {!destination && screens.filter(item => !presentsSheet(item.path)).map(({ owner }) => (
        <Screen key={owner} owner={owner} palette={palette}
          accessibilityElementsHidden={webMenuOpen} pointerEvents={webMenuOpen ? 'none' : 'auto'}
          style={[StyleSheet.absoluteFill, webMenuOpen && styles.covered]}
          onAction={send} />
      ))}
    </>
  }
  // A dialog or menu the page opened while a native screen is on top shows over that screen.
  // A native page or sheet also suspends the page's chrome, so it is not counted as one.
  const webOverlay = (suspended: boolean) => webMenuOpen || (suspended && screens.length === 0)
  // Keep the frame geometry stable while a web popover covers chat. A WebView
  // resize dismisses the section switcher, including the tap that just opened it.
  return { queueHandoff, receiveColumn, documentReady, active, homeShowing, nativeChannelsRoot, nativeSheetOpen,
    stackActive, overlayOpen, renderHome, renderSheets, renderStack, stackTop, webOverlay,
    androidAddress: androidPage?.path,
    deferPush: nativePages
      ? nativeSheetOpen || Boolean(androidPage && editingOwner === androidPage.owner)
      : Boolean(editingOwner && destination?.kind === 'chat' && screens.some(screen =>
        screen.owner === editingOwner && screen.routeKey === destination.key
        && screen.generation === destination.generation)),
    stableFrame: Boolean(destination), coversWeb,
    receive, render, retire, setWebMenuOpen }
}
const styles = StyleSheet.create({ covered: { opacity: 0 }, account: { position: 'absolute', height: 1, width: 1 } })
