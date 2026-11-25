import { useCallback, useEffect, useRef, useState } from 'react'
import { Platform, StyleSheet } from 'react-native'
import { requireOptionalNativeModule } from 'expo-modules-core'
import { loadNativeChatView, type NativeChatAction } from '../../modules/nessie-chat'
import type { NativeLocale } from '../i18n/native'
import { isNativeFileExportSource } from '../lib/native-file-export'
import type { NativeShellPresentation } from './native-shell-presentation'
import { nativeChatApiOrigin, nativeChatGrant } from '../lib/native-chat-origin'
import { ADMIN_URL, APP_VARIANT } from '../app-variant'

type ColumnBounds = { left: number; top: number; width: number; height: number }
type Column = { kind: 'panel' | 'menu'; owner: string; epoch: number; revision: number; json: string; bounds: ColumnBounds }

type Grant = {
  owner: string; path: string; generation: string; userId: string; token: string
  teamId: string; organizationId: string; apiOrigin: string
}
type Module = {
  admit(grant: Record<string, string>, origin: string): void
  retire(owner: string): void
  retireScope(generation: string): void
  accounts(owner: string, data: string): void
}
const chatModule = (__DEV__ || process.env.EXPO_PUBLIC_RELEASE_CHANNEL === 'direct') && Platform.OS === 'ios' && !Platform.isPad
  && APP_VARIANT.id === 'nessie' && process.env.EXPO_PUBLIC_NATIVE_CHAT_PREVIEW === '1'
  ? requireOptionalNativeModule<Module>('NessieChat') : null
export const chatApiOrigin = nativeChatApiOrigin(ADMIN_URL, process.env.EXPO_PUBLIC_CHAT_API_ORIGIN)
export const chatPreviewEnabled = Boolean(chatModule && chatApiOrigin)
const presentsSheet = (path: string) => path === '/account-menu' || path === '/channels/new' || path.startsWith('/compose/')
const Screen = chatModule ? loadNativeChatView() : null
// Keep the credential out of view props, navigation state, logs and persistent storage.
export function useNativeChatPreview(runScript: (script: string) => void, locale: NativeLocale) {
  useEffect(() => {
    if (chatPreviewEnabled) {
      type Preferences = { setPreferencesAsync(v: object): Promise<void> }
      const preferences = requireOptionalNativeModule<Preferences>('DevMenuPreferences')
      void preferences?.setPreferencesAsync({ showFloatingActionButton: false }).catch(() => undefined)
    }
  }, [])
  const [screens, setScreens] = useState<Array<{ owner: string; path: string }>>([])
  const [columns, setColumns] = useState<Column[]>([])
  const [webMenuOpen, setWebMenuOpen] = useState(false)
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
    chatModule?.retire(''); setScreens([]); setColumns([]); setWebMenuOpen(false)
  }, [])
  const receiveColumn = (raw: unknown, source: string) => {
    if (!chatModule || !isNativeFileExportSource(source, ADMIN_URL) || !raw || typeof raw !== 'object') return
    const { type, owner, epoch: sourceEpoch, retire: remove, bounds, model, revision } = raw as {
      type?: string; owner: string; epoch?: number; retire?: boolean; bounds?: ColumnBounds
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
      setColumns(current => current.filter(column => column.owner !== owner))
      return
    }
    const column: Column = { kind, owner, epoch: sourceEpoch, revision, bounds,
      json: JSON.stringify({ model, revision }) }
    setColumns(current => [...current.filter(other => other.owner !== owner), column])
  }
  const receive = (raw: unknown, source: string) => {
    if (!chatModule || !isNativeFileExportSource(source, ADMIN_URL) || !raw || typeof raw !== 'object') return
    const data = raw as Grant & { epoch?: number; retireScope?: string; retire?: boolean; accounts?: unknown[] }
    if (!epoch.current || data.epoch !== epoch.current) return
    if (typeof data.retireScope === 'string' && data.retireScope.length > 0) {
      chatModule.retireScope(data.retireScope)
      return
    }
    if (typeof data.owner !== 'string' || !/^[a-fA-F0-9-]{36}$/.test(data.owner)) return
    if (Array.isArray(data.accounts)) { chatModule.accounts(data.owner, JSON.stringify(data.accounts)); return }
    if (data.retire) {
      chatModule.retire(data.owner)
      setScreens(prev => prev.filter(item => item.owner !== data.owner))
    } else if (chatApiOrigin && data.apiOrigin === chatApiOrigin) {
      const grant = nativeChatGrant(data)
      if (!grant) return
      chatModule.admit(grant, chatApiOrigin)
      setScreens(prev => [...prev.filter(item => item.owner !== data.owner), { owner: data.owner, path: data.path }])
    }
  }
  const active = screens.some(screen => !presentsSheet(screen.path))
  const render = (bottom: number, theme: NativeShellPresentation) => {
    if (!Screen) return null
    const palette = {
      list: theme.listSurface ?? theme.chromeSurface, ink: theme.listText ?? theme.phoneText,
      muted: theme.listTextMuted ?? theme.phoneTextMuted, rail: theme.phoneHeaderSurface,
      railInk: theme.phoneHeaderText, accent: theme.accent, onAccent: theme.phoneOnAccent,
      teamPhoto: theme.teamAvatarUrl ?? '', userPhoto: theme.nativeAccount.avatarUrl ?? '',
      presence: theme.nativeAccount.presence, focus: String(theme.nativeAccount.focusModeEnabled),
      clearance: String(bottom), language: locale,
    }
    return <>
      {!webMenuOpen && !screens.length && columns.map(column => (
        <Screen key={column.owner} owner={column.kind + '/' + column.owner}
          {...(column.kind === 'panel' ? { panel: column.json } : { column: column.json })}
          palette={palette} style={{ position: 'absolute', ...column.bounds }}
          onAction={({ nativeEvent }) => {
            if (nativeEvent.owner !== column.kind + '/' + column.owner || nativeEvent.columnRevision !== column.revision) return
            const detail = { owner: column.owner, epoch: column.epoch, revision: column.revision, id: nativeEvent.id,
              to: nativeEvent.value || undefined }
            const name = 'nessie:' + column.kind + (nativeEvent.id === 'presented' ? '-presented' : '-command')
            runScript(`window.dispatchEvent(new CustomEvent('${name}',{detail:${JSON.stringify(detail)}}))`)
          }} />
      ))}
      {screens.map(({ owner, path }) => (
        <Screen key={owner} owner={owner} palette={palette}
          accessibilityElementsHidden={webMenuOpen}
          importantForAccessibility={webMenuOpen ? 'no-hide-descendants' : 'auto'}
          pointerEvents={webMenuOpen ? 'none' : 'auto'}
          style={[presentsSheet(path) ? styles.account : StyleSheet.absoluteFill, webMenuOpen && styles.covered]}
          onAction={({ nativeEvent }: { nativeEvent: NativeChatAction }) => {
            if (nativeEvent.owner === owner) {
              const detail = JSON.stringify(nativeEvent)
              runScript(`window.dispatchEvent(new CustomEvent('nessie:native-chat-navigation',{detail:${detail}}))`)
            }
          }} />
      ))}
    </>
  }
  // Keep the frame geometry stable while a web popover covers chat. A WebView
  // resize dismisses the section switcher, including the tap that just opened it.
  return { receiveColumn, documentReady, active, coversWeb: active && !webMenuOpen,
    receive, render, retire, setWebMenuOpen }
}
const styles = StyleSheet.create({ covered: { opacity: 0 }, account: { position: 'absolute', height: 1, width: 1 } })
