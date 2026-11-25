import { useCallback, useEffect, useState } from 'react'
import { Platform, StyleSheet } from 'react-native'
import { requireOptionalNativeModule } from 'expo-modules-core'
import { loadNativeChatView, type NativeChatAction } from '../../modules/nessie-chat'
import type { NativeLocale } from '../i18n/native'
import { isNativeFileExportSource } from '../lib/native-file-export'
import type { NativeShellPresentation } from './native-shell-presentation'
import { ADMIN_URL, APP_VARIANT } from '../app-variant'

type ColumnBounds = { left: number; top: number; width: number; height: number }
type Column = { owner: string; revision: number; json: string; bounds: ColumnBounds }

type Grant = {
  owner: string; path: string; generation: string; userId: string; token: string
  teamId: string; organizationId: string
}
type Module = {
  admit(grant: Grant, origin: string): void
  returnToChannels(): void
  retire(owner: string): void
  accounts(owner: string, data: string): void
}
const chatModule = __DEV__ && Platform.OS === 'ios' && !Platform.isPad
  && APP_VARIANT.id === 'nessie' && process.env.EXPO_PUBLIC_NATIVE_CHAT_PREVIEW === '1'
  ? requireOptionalNativeModule<Module>('NessieChat') : null
export const chatPreviewEnabled = Boolean(chatModule)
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
  const retire = useCallback(() => { chatModule?.retire(''); setScreens([]); setColumns([]) }, [])
  const receiveColumn = (raw: unknown, source: string) => {
    if (!chatModule || !isNativeFileExportSource(source, ADMIN_URL) || !raw || typeof raw !== 'object') return
    const { owner, retire: remove, bounds, model, revision } = raw as {
      owner: string; retire?: boolean; bounds?: ColumnBounds; model?: { entries?: unknown[] }; revision: number
    }
    if (typeof owner !== 'string' || !/^[a-f0-9-]{36}$/i.test(owner)) return
    if (remove || !bounds || !['top', 'left', 'width', 'height'].every(key => {
      const value = bounds[key as keyof ColumnBounds]
      return Number.isFinite(value) && value >= -1 && value <= 16384
    }) || !Number.isSafeInteger(revision) || !Array.isArray(model?.entries)) {
      setColumns(current => current.filter(column => column.owner !== owner))
      return
    }
    const column = { owner, revision, json: JSON.stringify({ model, revision }), bounds }
    setColumns(current => [...current.filter(other => other.owner !== owner), column])
  }
  const receive = (raw: unknown, source: string) => {
    if (!chatModule || !isNativeFileExportSource(source, ADMIN_URL) || !raw || typeof raw !== 'object') return
    const data = raw as Grant & { retire?: boolean; accounts?: unknown[] }
    if (typeof data.owner !== 'string' || !/^[a-fA-F0-9-]{36}$/.test(data.owner)) return
    if (Array.isArray(data.accounts)) { chatModule.accounts(data.owner, JSON.stringify(data.accounts)); return }
    if (data.retire) {
      chatModule.retire(data.owner)
      setScreens(prev => prev.filter(item => item.owner !== data.owner))
    } else if ([data.path, data.userId, data.token, data.teamId, data.organizationId, data.generation]
      .every(value => typeof value === 'string' && value.length > 0)) {
      chatModule.admit(data, new URL(ADMIN_URL).origin)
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
      {!active && columns.map(column => (
        <Screen key={column.owner} owner={'column/' + column.owner} column={column.json}
          palette={palette} style={{ position: 'absolute', ...column.bounds }}
          onAction={({ nativeEvent }) => {
            if (nativeEvent.owner !== 'column/' + column.owner || nativeEvent.columnRevision !== column.revision) return
            const detail = { owner: column.owner, revision: column.revision, id: nativeEvent.id,
              to: nativeEvent.value || undefined }
            const name = nativeEvent.id === 'presented' ? 'nessie:menu-presented' : 'nessie:menu-command'
            runScript(`window.dispatchEvent(new CustomEvent('${name}',{detail:${JSON.stringify(detail)}}))`)
          }} />
      ))}
      {screens.map(({ owner, path }) => (
        <Screen key={owner} owner={owner} palette={palette}
          style={presentsSheet(path) ? styles.account : StyleSheet.absoluteFill}
          onAction={({ nativeEvent }: { nativeEvent: NativeChatAction }) => {
            if (nativeEvent.owner === owner) {
              const detail = JSON.stringify(nativeEvent)
              runScript(`window.dispatchEvent(new CustomEvent('nessie:native-chat-navigation',{detail:${detail}}))`)
            }
          }} />
      ))}
    </>
  }
  return { receiveColumn, active, receive, render, retire,
    returnToChannels: () => chatModule?.returnToChannels() }
}
const styles = StyleSheet.create({ account: { position: 'absolute', height: 1, width: 1 } })
