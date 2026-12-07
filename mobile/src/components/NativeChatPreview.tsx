import { useCallback, useEffect, useRef, useState } from 'react'
import { Platform, StyleSheet } from 'react-native'
import { requireOptionalNativeModule } from 'expo-modules-core'
import { type NativeChatAction } from '../../modules/nessie-chat'
import { getChatModule, getChatScreen } from '../../modules/nessie-chat/platform'
import type { NativeLocale } from '../i18n/native'
import { isNativeFileExportSource } from '../lib/native-file-export'
import { installNativeChatDictation } from '../lib/native-chat-dictation-install'
import type { NativeShellPresentation } from './native-shell-presentation'
import { nativeChatApiOrigin, nativeChatGrant, nativeTeamGoogleReviewURL } from '../lib/native-chat-origin'
import { ADMIN_URL, APP_VARIANT } from '../app-variant'
import { readNativeClientsSections } from '../lib/native-shell'
import { nativeReadableForeground } from '../lib/native-readable-foreground'
import {
  NATIVE_STACK_IDLE, parseNativeStackTop, type NativeStackMessage, type NativeStackTop,
} from '../lib/native-stack'

type ColumnBounds = { left: number; top: number; width: number; height: number }
type Destination = {
  generation: string; key: string; address: string; parent: string | null; kind: 'chat' | 'menu' | 'web'
  depth?: number
}
type Admission = { owner: string; path: string; generation: string; routeKey?: string }
type Column = {
  generation?: string; routeKey?: string; kind: 'panel' | 'menu'; owner: string; epoch: number
  revision: number; json: string; bounds: ColumnBounds
}

type Grant = {
  owner: string; path: string; generation: string; userId: string; token: string
  teamId: string; organizationId: string; apiOrigin: string
}
const chatModule = (__DEV__ || process.env.EXPO_PUBLIC_RELEASE_CHANNEL === 'direct')
  && APP_VARIANT.id === 'nessie' && process.env.EXPO_PUBLIC_NATIVE_CHAT_PREVIEW === '1' ? getChatModule() : null
export const chatApiOrigin = nativeChatApiOrigin(ADMIN_URL, process.env.EXPO_PUBLIC_CHAT_API_ORIGIN)
export const chatPreviewEnabled = Boolean(chatModule && chatApiOrigin)
/**
 * The app presents the page's screens, web ones included, in a system navigation
 * stack (modules/nessie-chat/ios/PhoneStack.swift): every screen on an iPhone, the
 * detail beside its own list column on an iPad. The stack reduces the page's
 * messages itself, so they are handed to it one by one in the order they came.
 */
export const nativeStackEnabled = chatPreviewEnabled && Platform.OS === 'ios'
  && chatModule?.phoneStackVersion === 1 && typeof chatModule.stackMessage === 'function'
/**
 * The Clients sections this build draws natively (modules/nessie-chat/ios/Clients).
 * Only a build with the native stack pushes them, so none are offered without it.
 */
export const nativeClientsSections: string[] = nativeStackEnabled
  ? readNativeClientsSections(chatModule?.clientsSections) : []
export const sendNativeStack = (message: NativeStackMessage): void => {
  if (nativeStackEnabled) chatModule?.stackMessage?.(JSON.stringify(message))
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
) {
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
  useEffect(() => installNativeChatDictation(chatModule), [])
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
    if (!chatPreviewEnabled || !isNativeFileExportSource(source, ADMIN_URL)) return
    const current = epoch.current ?? ++nextEpoch.current
    epoch.current = current
    const notifyReady = "window.dispatchEvent(new Event('nessie:native-chat-ready'));"
    runScript('window.__nessieNativeChatEpoch=' + current + ';' + notifyReady)
  }
  const retire = useCallback(() => {
    epoch.current = undefined
    revisions.current.clear()
    drawnScope.current = undefined
    unavailableMenus.current.clear()
    setCreationOwner(null)
    sendNativeStack({ t: 'reset' })
    liveColumns.current = []
    liveAdmissions.current = []
    chatModule?.retire(''); setAdmissions([]); setColumnState([]); setDestination(null); setWebMenuOpen(false)
  }, [])
  const receiveColumn = (raw: unknown, source: string) => {
    if (!chatModule || !isNativeFileExportSource(source, ADMIN_URL) || !raw || typeof raw !== 'object') return
    const { type, owner, epoch: sourceEpoch, retire: remove, bounds, model, revision,
      generation, routeKey, departing, ownColumn } = raw as {
      type?: string; owner: string; generation?: string; routeKey?: string; epoch?: number
      retire?: boolean; departing?: boolean; ownColumn?: boolean; bounds?: ColumnBounds
      model?: { entries?: unknown[]; controls?: unknown[] }; revision: number
    }
    const kind = type === 'nessie:channel-panel' ? 'panel' : 'menu'
    if (typeof owner !== 'string' || !/^[a-f0-9-]{36}$/i.test(owner)) return
    if (!epoch.current || sourceEpoch !== epoch.current || !Number.isSafeInteger(revision)
      || revision <= (revisions.current.get(owner) ?? 0)) return
    revisions.current.set(owner, revision)
    if (remove || !bounds || !['top', 'left', 'width', 'height'].every(key => {
      const value = bounds[key as keyof ColumnBounds]
      return Number.isFinite(value) && value >= -1 && value <= 16384
    }) || !Array.isArray(kind === 'panel' ? model?.controls : model?.entries)) {
      if (kind === 'menu' && routeKey && !departing) unavailableMenus.current.add(routeKey)
      sendNativeStack({ t: 'regionGone', owner })
      setColumns(current => current.filter(column => column.owner !== owner))
      return
    }
    if (kind === 'menu' && routeKey && generation) {
      unavailableMenus.current.delete(routeKey)
      drawnScope.current = generation
    }
    if (kind === 'panel') sendNativeStack({ t: 'panel', owner, revision, bounds, panel: model })
    else if (routeKey && generation) {
      sendNativeStack({ t: 'menu', owner, generation, routeKey, revision, model, bounds, own: ownColumn === true })
    }
    else sendNativeStack({ t: 'column', owner, revision, model, bounds })
    const column: Column = { kind, owner, generation, routeKey, epoch: sourceEpoch, revision, bounds,
      json: JSON.stringify({ model, revision }) }
    setColumns(current => [...current.filter(other => other.owner !== owner), column])
  }
  const receive = (raw: unknown, source: string) => {
    if (!chatModule || !isNativeFileExportSource(source, ADMIN_URL) || !raw || typeof raw !== 'object') return
    const data = raw as Grant & {
      epoch?: number; destination?: Destination; routeKey?: string
      routeBase?: string; teamGoogleReviewURL?: string
      retireScope?: string; retire?: boolean; denied?: boolean; accounts?: unknown[]
    }
    if (!epoch.current || data.epoch !== epoch.current) return
    if (data.destination) {
      const next = data.destination
      if (['menu', 'chat', 'web'].includes(next.kind) && typeof next.generation === 'string'
        && typeof next.key === 'string' && typeof next.address === 'string' && next.address.startsWith('/')
        && (next.parent === null || typeof next.parent === 'string')) {
        if (next.kind === 'web' || drawnScope.current !== next.generation) drawnScope.current = undefined
        for (const key of unavailableMenus.current) if (key !== next.key) unavailableMenus.current.delete(key)
        sendNativeStack({ t: 'destination', kind: next.kind, key: next.key, address: next.address,
          parent: next.parent, generation: next.generation,
          depth: typeof next.depth === 'number' && Number.isSafeInteger(next.depth) && next.depth > 0 ? next.depth : 0 })
        setDestination(next)
      }
      return
    }
    if (typeof data.retireScope === 'string' && data.retireScope.length > 0) {
      const scope = data.retireScope
      if (drawnScope.current === scope) drawnScope.current = undefined
      unavailableMenus.current.clear()
      sendNativeStack({ t: 'retireScope', generation: scope })
      chatModule.retireScope(scope)
      setScreens(current => current.filter(screen => screen.generation !== scope))
      setColumns(current => current.filter(column => column.generation !== scope))
      setDestination(current => current?.generation === scope ? null : current)
      return
    }
    if (typeof data.owner !== 'string' || !/^[a-fA-F0-9-]{36}$/.test(data.owner)) return
    if (Array.isArray(data.accounts)) { chatModule.accounts(data.owner, JSON.stringify(data.accounts)); return }
    if (data.retire) {
      if (data.denied) setDestination(current => current?.key === data.routeKey ? null : current)
      sendNativeStack({ t: 'retire', owner: data.owner })
      chatModule.retire(data.owner)
      setScreens(prev => prev.filter(item => item.owner !== data.owner))
    } else if (chatApiOrigin && data.apiOrigin === chatApiOrigin) {
      const grant = nativeChatGrant(data)
      if (!grant) return
      if (nativeClientsSections.length && typeof data.routeBase === 'string') {
        grant.adminOrigin = new URL(ADMIN_URL).origin
        const reviewURL = nativeTeamGoogleReviewURL(data.teamGoogleReviewURL, data.routeBase, source, ADMIN_URL, data.path)
        if (reviewURL) grant.teamGoogleReviewURL = reviewURL
      }
      if (data.path !== '/channels-home' && !presentsSheet(data.path)) drawnScope.current = data.generation
      chatModule.admit(grant, chatApiOrigin)
      // The grant first: the stack looks a conversation's session up by the owner it is told here.
      if (data.path === '/channels-home') sendNativeStack({ t: 'home', owner: data.owner, generation: data.generation })
      else if (!presentsSheet(data.path)) {
        sendNativeStack({ t: 'admit', owner: data.owner, path: data.path,
          routeKey: typeof data.routeKey === 'string' ? data.routeKey : null, generation: data.generation })
      }
      const screen = { owner: data.owner, path: data.path, routeKey: data.routeKey, generation: data.generation }
      setScreens(prev => [...prev.filter(item => item.owner !== data.owner), screen])
    }
  }
  const home = admissions.find(item => item.path === '/channels-home' && item.generation === destination?.generation)
  const screens = admissions.filter(item => item.path !== '/channels-home')
  const sheets = screens.filter(item => presentsSheet(item.path))
  const nativeSheetOpen = sheets.length > 0
  const overlayOpen = webMenuOpen || nativeSheetOpen
  const homeShowing = Boolean(home && destination?.kind === 'menu' && destination.address === '/channels'
    && !webMenuOpen)
  const nativeChannelsRoot = Boolean(home && creationOwner === home.owner)
  const active = destination ? destination.kind === 'chat' : screens.some(screen => !presentsSheet(screen.path))
  const menu = destination?.kind === 'menu' ? columns.find(column => column.kind === 'menu'
      && column.generation === destination.generation && column.routeKey === destination.key) : undefined
  const preparingMenu = destination?.kind === 'menu' && drawnScope.current === destination.generation
    && !unavailableMenus.current.has(destination.key)
  const coversWeb = !webMenuOpen && (active || Boolean(menu) || preparingMenu)
  const renderSheets = (theme: NativeShellPresentation) => {
    if (!Screen) return null
    const palette = nativeChatPalette(theme, 0, locale)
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
    if (webMenuOpen) return
    const column = liveColumns.current.find(item => nativeEvent.owner === item.kind + '/' + item.owner)
    if (column) {
      if (nativeEvent.columnRevision !== column.revision) return
      const detail = { owner: column.owner, epoch: column.epoch, revision: column.revision, id: nativeEvent.id,
        to: nativeEvent.value || undefined }
      const name = 'nessie:' + column.kind + (nativeEvent.id === 'presented' ? '-presented' : '-command')
      runScript(`window.dispatchEvent(new CustomEvent('${name}',{detail:${JSON.stringify(detail)}}))`)
    } else if (liveAdmissions.current.some(screen => screen.owner === nativeEvent.owner
      && screen.path !== '/channels-home')) {
      sendAction(nativeEvent)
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
    if (!Screen || !nativeStackEnabled) return null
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
  const render = (bottom: number, theme: NativeShellPresentation, stackLayer: boolean, header: number) => {
    if (!Screen) return null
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
  return { receiveColumn, documentReady, active, homeShowing, nativeChannelsRoot, nativeSheetOpen,
    overlayOpen, renderHome, renderSheets, renderStack, stackTop, webOverlay,
    stableFrame: Boolean(destination), coversWeb,
    receive, render, retire, setWebMenuOpen }
}
/** The colours, pictures and language every native chat surface draws with. */
export const nativeChatPalette = (theme: NativeShellPresentation, bottom: number, locale: NativeLocale) => {
  const list = theme.listSurface ?? theme.chromeSurface
  const content = theme.chatColors
  const surface = content?.surface || theme.background
  const text = nativeReadableForeground(surface, content?.text || theme.phoneText, theme.phoneHeaderText)
  const ink = nativeReadableForeground(list, theme.listText || theme.phoneText, theme.phoneHeaderText)
  return {
    ...content, surface, text,
    textMuted: nativeReadableForeground(surface, content?.textMuted || theme.phoneTextMuted, text),
    link: nativeReadableForeground(surface, content?.link || theme.strongAccent, text),
    list, ink, muted: nativeReadableForeground(list, theme.listTextMuted || theme.phoneTextMuted, ink),
    rail: theme.phoneHeaderSurface,
    railInk: nativeReadableForeground(theme.phoneHeaderSurface, theme.phoneHeaderText, theme.phoneText),
    accent: theme.accent, onAccent: nativeReadableForeground(theme.accent, theme.phoneOnAccent, ink),
    teamContextId: theme.teamContextId ?? '', photoUserId: theme.nativeAccount.userId ?? '',
    teamPhoto: theme.teamAvatarUrl ?? '', userPhoto: theme.nativeAccount.avatarUrl ?? '',
    teamName: theme.teamName ?? '', userName: theme.nativeAccount.name ?? '',
    presence: theme.nativeAccount.presence, focus: String(theme.nativeAccount.focusModeEnabled),
    clearance: String(bottom), language: locale,
  }
}
const styles = StyleSheet.create({ covered: { opacity: 0 }, account: { position: 'absolute', height: 1, width: 1 } })
