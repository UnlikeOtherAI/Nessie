import { getChatModule, type NativeMoreEvent } from '../../modules/nessie-chat/platform'
import { ADMIN_URL, APP_VARIANT } from '../app-variant'
import { useEffect, useState } from 'react'
import type { NativeShellMessage } from '../lib/native-shell-message'
import { parseNavigationTabs } from '../lib/navigation-tabs'
import type { TabDef } from '../lib/tabs'
import { readAndroidAppearance, saveAndroidAppearance } from './AndroidPages'
import { chatApiOrigin, chatPreviewEnabled } from './NativeChatPreview'

const startupStorageModule = getChatModule()
// Channels is Nessie's first screen. Nessie Family opens on its own Home.
const homeModule = chatPreviewEnabled && APP_VARIANT.id === 'nessie'
  && process.env.EXPO_PUBLIC_NATIVE_CHANNELS_HOME !== '0' ? startupStorageModule : null
export const nativeChannelsHomeEnabled = homeModule?.sharedChannelsHomeVersion === 1 && Boolean(chatApiOrigin)

export const hasCachedNativeHome = (): boolean => Boolean(
  nativeChannelsHomeEnabled && chatApiOrigin && homeModule?.hasCachedHome?.(chatApiOrigin) === true,
)

export const clearCachedNativeHome = (): void => {
  startupStorageModule?.clearCachedHome?.()
}

export const readStartupNativeTheme = (): NativeShellMessage | null => {
  const raw = startupStorageModule?.readStartupTheme?.() ?? readAndroidAppearance('theme')
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as NativeShellMessage | null
    return parsed?.type === 'theme' ? parsed : null
  } catch {
    return null
  }
}

export const saveStartupNativeTheme = (message: NativeShellMessage): void => {
  if (message.type !== 'theme') return
  const json = JSON.stringify(message)
  startupStorageModule?.saveStartupTheme?.(json)
  saveAndroidAppearance('theme', json)
}

export const readStartupNativeTabs = (): TabDef[] | null => {
  const raw = startupStorageModule?.readStartupTabs?.() ?? readAndroidAppearance('tabs')
  if (!raw) return null
  try {
    return parseNavigationTabs(JSON.parse(raw))
  } catch {
    return null
  }
}

export const saveStartupNativeTabs = (tabs: TabDef[]): void => {
  const published = tabs.map(tab => ({ id: tab.key, path: tab.path, title: tab.title }))
  const json = JSON.stringify(published)
  startupStorageModule?.saveStartupTabs?.(json)
  saveAndroidAppearance('tabs', json)
}

export function useSharedSessionReady() {
  const [ready, setReady] = useState(
    () => !nativeChannelsHomeEnabled || !chatApiOrigin
      || homeModule?.isSharedSessionPrepared?.(chatApiOrigin) === true,
  )
  useEffect(() => {
    if (ready) return
    if (nativeChannelsHomeEnabled && chatApiOrigin) {
      void Promise.resolve(homeModule?.prepareSharedSession?.(ADMIN_URL, chatApiOrigin))
        .catch(() => undefined).then(() => setReady(true))
    }
  }, [ready])
  return ready
}

/** The native More sheet: every section, tap to open, drag to reorder the tab bar. */
const moreModule = nativeChannelsHomeEnabled && homeModule?.presentMore && homeModule.addListener ? homeModule : null
export const updateNativeMorePalette = (palette: Record<string, string>) => moreModule?.updateMorePalette?.(palette)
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
