import { Platform } from 'react-native'
import { getChatModule, type NativeMoreEvent } from '../../modules/nessie-chat/platform'
import { APP_VARIANT } from '../app-variant'
import type { ThemeMessage } from '../lib/native-shell-message'
import { parseNavigationTabs } from '../lib/navigation-tabs'
import type { TabDef } from '../lib/tabs'
import { readAndroidAppearance, saveAndroidAppearance } from './AndroidPages'
import { chatApiOrigin } from './NativeScreens'

const chatModule = getChatModule()
// Channels is Nessie's first screen. Nessie Family opens on its own Home.
const homeModule = Platform.OS === 'ios' && APP_VARIANT.id === 'nessie' ? chatModule : null

export const hasCachedNativeHome = (): boolean => Boolean(
  chatApiOrigin && homeModule?.hasCachedHome?.(chatApiOrigin) === true,
)

/** `keepsReads` when the session goes on in another team, whose reads the native cache then sorts out itself. */
export const clearCachedNativeHome = (keepsReads = false): void => {
  chatModule?.clearCachedHome?.(keepsReads)
}

export const readStartupNativeTheme = (): ThemeMessage | null => {
  const raw = chatModule?.readStartupTheme?.() ?? readAndroidAppearance('theme')
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as ThemeMessage | null
    return parsed?.type === 'theme' ? parsed : null
  } catch {
    return null
  }
}

export const saveStartupNativeTheme = (message: ThemeMessage): void => {
  const json = JSON.stringify(message)
  chatModule?.saveStartupTheme?.(json)
  saveAndroidAppearance('theme', json)
}

export const readStartupNativeTabs = (): TabDef[] | null => {
  const raw = chatModule?.readStartupTabs?.() ?? readAndroidAppearance('tabs')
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
  chatModule?.saveStartupTabs?.(json)
  saveAndroidAppearance('tabs', json)
}

/** The native More sheet: every section, tap to open, drag to reorder the tab bar. */
const moreModule = Platform.OS === 'ios' ? chatModule : null
export const updateNativeMorePalette = (palette: Record<string, string>) => moreModule?.updateMorePalette?.(palette)
export const presentNativeMore = (
  tabs: readonly TabDef[], index: number, barCount: number, palette: Record<string, string>,
): void => {
  const sections = tabs.map(tab => ({ id: tab.key, title: tab.title, symbol: tab.sfSymbol }))
  moreModule?.presentMore?.(JSON.stringify({ sections, barCount, selected: tabs[index]?.key ?? null }), palette)
}
export const onNativeMore = (listener: (event: NativeMoreEvent) => void): (() => void) => {
  const subscription = moreModule?.addListener('onMore', listener)
  return () => subscription?.remove()
}
