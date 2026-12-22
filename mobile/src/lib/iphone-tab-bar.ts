import { isDark } from './native-colour'
import { nativeReadableForeground } from './native-readable-foreground'

// Shared native and WebView geometry for the translucent iPhone tab bar.
export const IPHONE_TAB_BAR_HEIGHT = 49

// Keep the native controller's host no taller than the actual tab-bar overlay.
// A full-screen TabView placed above the WebView would also intercept content
// touches; this bottom host lets the WebView stay interactive everywhere else.
export const getIphoneTabBarHostHeight = (bottomInset: number): number =>
  IPHONE_TAB_BAR_HEIGHT + (Number.isFinite(bottomInset) ? Math.max(0, bottomInset) : 0)

/** The system navigation bar above the stack's screens, which iOS 26 drew taller. */
export const iphoneNavigationBarHeight = (systemVersion: string | number): number =>
  Number.parseInt(String(systemVersion), 10) >= 26 ? 54 : 44

export type IphoneTabBarTintInput = {
  dockOverList: boolean
  background: string
  chromeSurface?: string | null
  accent: string
  strongAccent: string
  inactive: string
  listSurface?: string | null
  listText?: string | null
  listTextMuted?: string | null
  phoneHeaderText?: string | null
  phoneText?: string | null
  phoneTextMuted?: string | null
  chatColors?: {
    surface?: string | null
    text?: string | null
    textMuted?: string | null
    contentAccent?: string | null
  } | null
}

export type IphoneTabBarTintColors = {
  activeTintColor: string
  inactiveTintColor: string
}

/**
 * Resolves accessible active and inactive tint colors for the translucent iPhone
 * tab bar against the backdrop currently beneath it (dark chrome list vs page).
 */
export const resolveIphoneTabBarTintColors = (
  input: IphoneTabBarTintInput,
): IphoneTabBarTintColors => {
  const dockSurface = input.dockOverList
    ? input.listSurface || input.chromeSurface || input.background
    : input.chatColors?.surface || input.background
  const defaultInk = isDark(dockSurface) ? '#ffffff' : '#1d1c1d'
  const fallbackText = input.dockOverList
    ? input.listText || input.phoneHeaderText || defaultInk
    : input.chatColors?.text || input.phoneText || input.phoneHeaderText || defaultInk
  const preferredActive = input.dockOverList
    ? input.accent
    : isDark(dockSurface)
      ? input.chatColors?.contentAccent || input.accent
      : input.chatColors?.contentAccent || input.strongAccent || input.accent
  const preferredInactive = input.dockOverList
    ? input.listTextMuted || input.inactive
    : input.chatColors?.textMuted || input.phoneTextMuted || input.inactive
  return {
    activeTintColor: nativeReadableForeground(dockSurface, preferredActive, fallbackText),
    inactiveTintColor: nativeReadableForeground(dockSurface, preferredInactive, fallbackText),
  }
}
