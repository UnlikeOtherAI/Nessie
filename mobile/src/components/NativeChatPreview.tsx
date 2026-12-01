import { useCallback, useEffect, useRef, useState } from 'react'
import { StyleSheet } from 'react-native'
import { requireOptionalNativeModule } from 'expo-modules-core'
import { type NativeChatAction } from '../../modules/nessie-chat'
import { getChatModule, getChatScreen, getClientsModule } from '../../modules/nessie-chat/platform'
import type { NativeLocale } from '../i18n/native'
import { isNativeFileExportSource } from '../lib/native-file-export'
import type { NativeShellPresentation } from './native-shell-presentation'
import { nativeChatApiOrigin, nativeChatGrant, nativeTeamGoogleReviewURL } from '../lib/native-chat-origin'
import { ADMIN_URL, APP_VARIANT } from '../app-variant'
import { ClientsAdmission } from '../lib/native-clients-admission'
import { nativeReadableForeground } from '../lib/native-readable-foreground'

type ColumnBounds = { left: number; top: number; width: number; height: number }
type Destination = {
  viewKey?: string; generation: string; key: string; address: string; parent: string | null
  kind: 'chat' | 'menu' | 'clients' | 'clients-column' | 'web'
}
type Admission = {
  viewKey?: string; clients?: boolean; owner: string; path: string; generation: string; routeKey?: string
}
type Column = {
  generation?: string; routeKey?: string; kind: 'panel' | 'menu'; owner: string; epoch: number
  revision: number; json: string; bounds: ColumnBounds
}

type Grant = {
  owner: string; path: string; generation: string; userId: string; token: string
  teamId: string; organizationId: string; apiOrigin: string
}
const previewModule = (__DEV__ || process.env.EXPO_PUBLIC_RELEASE_CHANNEL === 'direct')
  && APP_VARIANT.id === 'nessie' && process.env.EXPO_PUBLIC_NATIVE_CHAT_PREVIEW === '1' ? getChatModule() : null
const clientsModule = APP_VARIANT.id === 'nessie' ? getClientsModule() : null
const chatModule = previewModule ?? (clientsModule?.clientsPagesVersion === 1 ? clientsModule : null)
export const chatApiOrigin = nativeChatApiOrigin(ADMIN_URL, process.env.EXPO_PUBLIC_CHAT_API_ORIGIN)
export const chatPreviewEnabled = Boolean(previewModule && chatApiOrigin)
export const nativeClientsEnabled = clientsModule?.clientsPagesVersion === 1 && Boolean(chatApiOrigin)
const presentsCreation = (path: string) => path === '/channels/new' || path === '/compose/channel' || path === '/compose/project'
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
  useEffect(() => {
    if (chatPreviewEnabled) {
      type Preferences = { setPreferencesAsync(v: object): Promise<void> }
      const preferences = requireOptionalNativeModule<Preferences>('DevMenuPreferences')
      void preferences?.setPreferencesAsync({ showFloatingActionButton: false }).catch(() => undefined)
    }
  }, [])
  const [admissions, setScreens] = useState<Admission[]>([])
  const [destination, setDestination] = useState<Destination | null>(null)
  const [mountedClientOwner, setMountedClientOwner] = useState<string | null>(null)
  const [clientsColumn, setClientsColumn] = useState<{
    key: string; generation: string; bounds: ColumnBounds; visible: boolean
  } | null>(null)
  const [columns, setColumns] = useState<Column[]>([])
  const [webMenuOpen, setWebMenuOpen] = useState(false)
  const [creationOwner, setCreationOwner] = useState<string | null>(null)
  // The outgoing native scene remains mounted while the next menu obtains its command owner.
  const drawnScope = useRef<string | undefined>(undefined)
  const unavailableMenus = useRef(new Set<string>())
  const [clientsSession] = useState(() => ({ ledger: new ClientsAdmission(owner => chatModule?.retire(owner)) }))
  const nextEpoch = useRef(0)
  const epoch = useRef<number | undefined>(undefined)
  const revisions = useRef(new Map<string, number>())
  const documentReady = (source: string) => {
    if ((!chatPreviewEnabled && !nativeClientsEnabled) || !isNativeFileExportSource(source, ADMIN_URL)) return
    const current = epoch.current ?? ++nextEpoch.current
    epoch.current = current
    const notifyReady = "window.dispatchEvent(new Event('nessie:native-chat-ready'));"
    runScript('window.__nessieNativeChatEpoch=' + current + ';' + notifyReady)
  }
  const retire = useCallback(() => {
    epoch.current = undefined
    clientsSession.ledger = new ClientsAdmission(owner => chatModule?.retire(owner))
    revisions.current.clear()
    drawnScope.current = undefined
    unavailableMenus.current.clear()
    setCreationOwner(null)
    setMountedClientOwner(null)
    chatModule?.retire('')
    setClientsColumn(null); setScreens([]); setColumns([]); setDestination(null); setWebMenuOpen(false)
  }, [clientsSession])
  const receiveColumn = (raw: unknown, source: string) => {
    if (!previewModule || !isNativeFileExportSource(source, ADMIN_URL) || !raw || typeof raw !== 'object') return
    const { type, owner, epoch: sourceEpoch, retire: remove, bounds, model, revision,
      generation, routeKey, departing } = raw as {
      type?: string; owner: string; generation?: string; routeKey?: string; epoch?: number
      retire?: boolean; departing?: boolean; bounds?: ColumnBounds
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
      setColumns(current => current.filter(column => column.owner !== owner))
      return
    }
    if (kind === 'menu' && routeKey && generation) {
      unavailableMenus.current.delete(routeKey)
      drawnScope.current = generation
    }
    const column: Column = { kind, owner, generation, routeKey, epoch: sourceEpoch, revision, bounds,
      json: JSON.stringify({ model, revision }) }
    setColumns(current => [...current.filter(other => other.owner !== owner), column])
  }
  const receive = (raw: unknown, source: string) => {
    if (!chatModule || !isNativeFileExportSource(source, ADMIN_URL) || !raw || typeof raw !== 'object') return
    const data = raw as Grant & {
      epoch?: number; destination?: Destination; routeKey?: string; teamGoogleReviewURL?: string; routeBase?: string
      surface?: string; viewKey?: string; revision?: number; detach?: boolean
      clientsColumn?: { key: string; generation: string; bounds: ColumnBounds | null }
      retireScope?: string; retire?: boolean; denied?: boolean; accounts?: unknown[]
    }
    if (!epoch.current || data.epoch !== epoch.current) return
    if (data.clientsColumn && nativeClientsEnabled) {
      const { key, generation, bounds } = data.clientsColumn
      if (typeof key !== 'string' || typeof generation !== 'string') return
      if (bounds === null) {
        setClientsColumn(current => current?.key === key && current.generation === generation
          ? { ...current, visible: false } : current)
      } else if (bounds && [bounds.top, bounds.left, bounds.width, bounds.height].every(
        value => Number.isFinite(value) && value >= -1 && value <= 16384,
      ) && bounds.width > 0 && bounds.height > 0) setClientsColumn({ key, generation, bounds, visible: true })
      return
    }
    if (data.destination) {
      const next = data.destination
      const allowed = next.kind === 'web' || (chatPreviewEnabled && (next.kind === 'chat' || next.kind === 'menu'))
        || (nativeClientsEnabled && (next.kind === 'clients' || next.kind === 'clients-column'))
      if (allowed && typeof next.generation === 'string'
        && typeof next.key === 'string' && typeof next.address === 'string' && next.address.startsWith('/')
        && (next.parent === null || typeof next.parent === 'string')) {
        if ((data.revision !== undefined || next.kind.startsWith('clients'))
          && !clientsSession.ledger.publish(next, data.revision)) return
        if (next.kind === 'web' || drawnScope.current !== next.generation) drawnScope.current = undefined
        for (const key of unavailableMenus.current) if (key !== next.key) unavailableMenus.current.delete(key)
        setDestination(next.kind === 'web' && !chatPreviewEnabled ? null : next)
      }
      return
    }
    if (typeof data.retireScope === 'string' && data.retireScope.length > 0) {
      const scope = data.retireScope
      clientsSession.ledger.retireScope(scope, !data.detach)
      if (drawnScope.current === scope) drawnScope.current = undefined
      unavailableMenus.current.clear()
      setClientsColumn(current => current?.generation === scope ? null : current)
      chatModule.retireScope(scope)
      setScreens(current => current.filter(screen => screen.generation !== scope))
      setColumns(current => current.filter(column => column.generation !== scope))
      setDestination(current => current?.generation === scope ? null : current)
      return
    }
    if (typeof data.owner !== 'string' || !/^[a-fA-F0-9-]{36}$/.test(data.owner)) return
    if (Array.isArray(data.accounts)) { chatModule.accounts(data.owner, JSON.stringify(data.accounts)); return }
    if (data.retire) {
      clientsSession.ledger.retireOwner(data.owner)
      if (data.denied) setDestination(current => current?.key === data.routeKey ? null : current)
      chatModule.retire(data.owner)
      setScreens(prev => prev.filter(item => item.owner !== data.owner))
    } else if (chatApiOrigin && data.apiOrigin === chatApiOrigin) {
      if (data.surface === 'clients' ? !nativeClientsEnabled : !chatPreviewEnabled) return
      const grant = nativeChatGrant(data)
      if (!grant) return
      if (data.surface === 'clients' && !clientsSession.ledger.admit(data)) return
      if (data.surface === 'clients' && !clientsModule?.supportsClientsPage?.(data.path)) {
        const identity = clientsSession.ledger.action(data.owner, data.revision)
        if (identity) sendAction({
          ...identity, epoch: data.epoch, owner: data.owner, id: 'unsupported-clients-page', value: '',
        })
        return
      }
      // The public site can differ from the API. Only the installed app chooses it.
      if (data.surface === 'clients') {
        grant.adminOrigin = new URL(ADMIN_URL).origin
        grant.clientsRevision = String(data.revision)
        const returnTo = nativeTeamGoogleReviewURL(
          data.teamGoogleReviewURL, data.routeBase, source, ADMIN_URL, data.path,
        )
        if (returnTo) grant.teamGoogleReviewURL = returnTo
      }
      if (data.surface !== 'clients' && data.path !== '/channels-home' && !presentsSheet(data.path)) {
        drawnScope.current = data.generation
      }
      chatModule.admit(grant, chatApiOrigin)
      const screen = {
        viewKey: data.surface === 'clients' ? data.viewKey : undefined, clients: data.surface === 'clients',
        owner: data.owner, path: data.path, routeKey: data.routeKey, generation: data.generation,
      }
      setScreens(prev => [...prev.filter(item => item.owner !== data.owner), screen])
    }
  }
  const home = admissions.find(item => item.path === '/channels-home' && item.generation === destination?.generation)
  const screens = admissions.filter(item => item.path !== '/channels-home')
  const page = destination && screens.find(screen => screen.generation === destination.generation
    && !presentsSheet(screen.path)
    && (screen.clients && destination.viewKey ? screen.viewKey === destination.viewKey
      : screen.routeKey === destination.key && screen.path === destination.address))
  const sheets = screens.filter(item => presentsSheet(item.path))
  const nativeSheetOpen = sheets.length > 0
  const overlayOpen = webMenuOpen || nativeSheetOpen
  const homeShowing = Boolean(home && destination?.kind === 'menu' && destination.address === '/channels'
    && !webMenuOpen)
  const nativeChannelsRoot = Boolean(home && creationOwner === home.owner)
  const currentColumn = clientsColumn && destination && clientsColumn.key === destination.viewKey
    && clientsColumn.generation === destination.generation ? clientsColumn : null
  const active = destination ? destination.kind === 'chat' || (destination.kind === 'clients'
    && Boolean(page?.clients && page.owner === mountedClientOwner && currentColumn?.visible))
    : screens.some(screen => !screen.clients && !presentsSheet(screen.path))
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
  const renderHome = (theme: NativeShellPresentation, bottom: number, creationClearance: number) => {
    if (!Screen || !home) return null
    return <Screen key={home.owner} owner={home.owner}
      palette={{ ...nativeChatPalette(theme, bottom, locale), creationClearance: String(creationClearance) }}
      style={StyleSheet.absoluteFill} onAction={({ nativeEvent }) => {
        if (nativeEvent.owner !== home.owner) return
        if (nativeEvent.id === 'team-picker') runScript('window.__nessieToggleTeamMenu?.(16)')
        else if (nativeEvent.id === 'create' && ['project', 'channel', 'message'].includes(nativeEvent.value)) {
          runScript(`window.__nessieCreateFromPhoneMenu?.(${JSON.stringify(nativeEvent.value)})`)
        } else if (nativeEvent.id === 'creation-available') {
          if (nativeEvent.value === 'true') setCreationOwner(home.owner)
          else setCreationOwner(current => current === home.owner ? null : current)
        } else if (nativeEvent.id === 'status-ink') refreshStatusInk()
        else sendAction(nativeEvent)
      }} />
  }
  const render = (bottom: number, theme: NativeShellPresentation, stackLayer: boolean, header: number,
    shellCovered: boolean) => {
    if (!Screen) return null
    const clientsVisible = Boolean(currentColumn?.visible && page?.owner === mountedClientOwner
      && !webMenuOpen && !shellCovered)
    const palette = { ...nativeChatPalette(theme, bottom, locale), clientsPageVisible: String(clientsVisible) }
    const send = ({ nativeEvent }: { nativeEvent: NativeChatAction }) => {
      if (page?.clients && page.owner === nativeEvent.owner) {
        const identity = clientsSession.ledger.action(nativeEvent.owner, nativeEvent.clientsRevision)
        if (identity && (nativeEvent.id === 'clients-mounted' || clientsVisible)) {
          if (nativeEvent.id === 'clients-mounted') setMountedClientOwner(page.owner)
          sendAction({ ...nativeEvent, ...identity, epoch: epoch.current })
        }
        return
      }
      if (webMenuOpen) return
      const column = columns.find(item => nativeEvent.owner === item.kind + '/' + item.owner)
      if (column) {
        if (nativeEvent.columnRevision !== column.revision) return
        const detail = { owner: column.owner, epoch: column.epoch, revision: column.revision, id: nativeEvent.id,
          to: nativeEvent.value || undefined }
        const name = 'nessie:' + column.kind + (nativeEvent.id === 'presented' ? '-presented' : '-command')
        runScript(`window.dispatchEvent(new CustomEvent('${name}',{detail:${JSON.stringify(detail)}}))`)
      } else if (screens.some(screen => !screen.clients && screen.owner === nativeEvent.owner)) {
        sendAction(nativeEvent)
      }
    }
    if (destination?.kind === 'clients-column') {
      if (stackLayer || !page || !currentColumn) return null
      return <Screen key={page.owner} owner={page.owner} palette={palette}
        pointerEvents={clientsVisible ? 'auto' : 'none'} accessibilityElementsHidden={!clientsVisible}
        style={[{ position: 'absolute', ...currentColumn.bounds }, !clientsVisible && styles.covered]} onAction={send} />
    }
    if (stackLayer && destination) {
      // A first mount needs a drawable web page frame. Keep the web loading/fallback path until then.
      const owner = page?.clients && !currentColumn ? null : page?.owner ?? null
      return <>
        <Screen key={destination.generation} owner="navigation" palette={palette}
          navigation={JSON.stringify({ ...destination, owner,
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
      {!destination && screens.filter(item => !item.clients && !presentsSheet(item.path)).map(({ owner }) => (
        <Screen key={owner} owner={owner} palette={palette}
          accessibilityElementsHidden={webMenuOpen} pointerEvents={webMenuOpen ? 'none' : 'auto'}
          style={[StyleSheet.absoluteFill, webMenuOpen && styles.covered]}
          onAction={send} />
      ))}
    </>
  }
  // Keep the frame geometry stable while a web popover covers chat. A WebView
  // resize dismisses the section switcher, including the tap that just opened it.
  return { receiveColumn, documentReady, active, homeShowing, nativeChannelsRoot, nativeSheetOpen,
    overlayOpen, renderHome, renderSheets,
    stableFrame: Boolean(destination && destination.kind !== 'clients-column'), coversWeb,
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
    presence: theme.nativeAccount.presence, focus: String(theme.nativeAccount.focusModeEnabled),
    clearance: String(bottom), language: locale,
  }
}
const styles = StyleSheet.create({ covered: { opacity: 0 }, account: { position: 'absolute', height: 1, width: 1 } })
