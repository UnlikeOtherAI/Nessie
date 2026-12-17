import AsyncStorage from '@react-native-async-storage/async-storage'
import type { NativeShellMessage } from './native-shell-message'
import { parseNavigationTabs } from './navigation-tabs'
import type { TabDef } from './tabs'

/**
 * The team palette and tabs the web last posted, kept so a native screen that
 * opens before any web page (the native Channels home) draws the team's
 * colours and tabs. No identity, credential or route is stored.
 */
const THEME_KEY = 'nessie.native.theme.v1'
const TABS_KEY = 'nessie.native.tabs.v1'

export const rememberNativeTheme = (message: NativeShellMessage): void => {
  if (message.type !== 'theme') return
  void AsyncStorage.setItem(THEME_KEY, JSON.stringify(message)).catch(() => undefined)
}

export const rememberNativeTabs = (tabs: TabDef[]): void => {
  // Stored in the page's own shape so the same parser validates it on the way back.
  const published = tabs.map(tab => ({ id: tab.key, path: tab.path, title: tab.title }))
  void AsyncStorage.setItem(TABS_KEY, JSON.stringify(published)).catch(() => undefined)
}

const read = async (key: string): Promise<unknown> => {
  try {
    const stored = await AsyncStorage.getItem(key)
    return stored ? JSON.parse(stored) as unknown : null
  } catch {
    return null
  }
}

export const recallNativeTheme = async (): Promise<NativeShellMessage | null> => {
  const message = await read(THEME_KEY) as NativeShellMessage | null
  return message?.type === 'theme' ? message : null
}

export const recallNativeTabs = async (): Promise<TabDef[] | null> => parseNavigationTabs(await read(TABS_KEY))

export const clearNativeThemeMemory = (): void => {
  void AsyncStorage.multiRemove([THEME_KEY, TABS_KEY]).catch(() => undefined)
}
