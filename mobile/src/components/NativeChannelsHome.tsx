import { useEffect, useRef } from 'react'
import { setStatusBarStyle } from 'expo-status-bar'
import { StyleSheet } from 'react-native'
import type { NativeChatAction } from '../../modules/nessie-chat'
import { getChatModule, getChatScreen, type NativeMoreEvent } from '../../modules/nessie-chat/platform'
import { AUTH_CALLBACK_URL } from '../app-variant'
import type { NativeLocale } from '../i18n/native'
import { isDark } from '../lib/webview-inject'
import type { TabDef } from '../lib/tabs'
import type { NativeShellPresentation } from './native-shell-presentation'
import { chatApiOrigin, chatPreviewEnabled, nativeChatPalette } from './NativeChatPreview'

const homeModule = chatPreviewEnabled && process.env.EXPO_PUBLIC_NATIVE_CHANNELS_HOME !== '0' ? getChatModule() : null
/**
 * The iPhone Channels tab drawn natively: its own sign-in, reads, live events,
 * navigation and bar (docs/plans/2026-11-26-native-channels-home.md). While it
 * shows, the shell mounts no WebView.
 */
export const nativeChannelsHomeEnabled = Boolean(homeModule?.configureNativeHome && chatApiOrigin)
const Screen = nativeChannelsHomeEnabled ? getChatScreen() : null
/** The native More sheet: every section, tap to open, drag to reorder the tab bar. */
const moreModule = nativeChannelsHomeEnabled && homeModule?.presentMore && homeModule.addListener ? homeModule : null
export const nativeMoreEnabled = Boolean(moreModule)
export const presentNativeMore = (
  tabs: readonly TabDef[], index: number, barCount: number, palette: Record<string, string>,
): void => {
  const sections = tabs.map(tab => ({ id: tab.key, title: tab.title, symbol: tab.sfSymbol }))
  moreModule?.presentMore?.(JSON.stringify({ sections, barCount, selected: tabs[index]?.key ?? null }), palette)
}
export const onNativeMore = (listener: (event: NativeMoreEvent) => void): (() => void) => {
  const subscription = moreModule?.addListener?.('onMore', listener)
  return () => subscription?.remove()
}

/** Shows a conversation in the native home, such as one a web flow just created. */
export const openNativeHome = (path: string): void => homeModule?.openNativeHome?.(path)

/**
 * `openWeb` shows a screen the native home cannot draw yet, in the web shell;
 * `create` names a web creation flow (project, channel, message) to start there.
 */
export function useNativeChannelsHome(openWeb: (path: string, create?: string) => void) {
  useEffect(() => {
    if (nativeChannelsHomeEnabled && chatApiOrigin) homeModule?.configureNativeHome?.(chatApiOrigin, AUTH_CALLBACK_URL)
  }, [])
  // UIKit restores its default status bar ink when a sheet leaves or the stack moves; the bar is the team's.
  const statusInk = useRef<'light' | 'dark'>('light')
  const send = ({ nativeEvent }: { nativeEvent: NativeChatAction }) => {
    const { id, value } = nativeEvent
    if (id === 'status-ink') {
      const ink = statusInk.current
      setStatusBarStyle(ink, false)
      // A push settles after its animation; set the ink again once it has.
      setTimeout(() => setStatusBarStyle(ink, false), 450)
    } else if (id === 'recover-login') {
      openWeb(value === 'choose-account' ? '/login?intent=add-account' : '/login')
    } else if (id === 'present-web' || id === 'present-account-web') {
      openWeb(value.startsWith('/') ? value : '/channels')
    } else if (id === 'channel-section' && value.startsWith('/')) {
      openWeb(value)
    } else if (id === 'create' && ['project', 'channel', 'message'].includes(value)) {
      openWeb('/channels', value)
    }
  }
  const render = (theme: NativeShellPresentation, bottom: number, locale: NativeLocale) => {
    statusInk.current = isDark(theme.phoneHeaderSurface) ? 'light' : 'dark'
    return Screen ? (
      <Screen owner="channels-home" palette={nativeChatPalette(theme, bottom, locale)}
        style={StyleSheet.absoluteFill} onAction={send} />
    ) : null
  }
  return { enabled: nativeChannelsHomeEnabled, render }
}
