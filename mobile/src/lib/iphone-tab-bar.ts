import { isDark } from './native-colour'
import { nativeReadableForeground } from './native-readable-foreground'

// The height of the translucent iPhone tab bar, which the screens beneath it keep clear.
export const IPHONE_TAB_BAR_HEIGHT = 49

// The host of the tab bar is no taller than the bar itself. A TabView as tall as
// the window would take the touches meant for the screens beneath it.
export const getIphoneTabBarHostHeight = (bottomInset: number): number =>
  IPHONE_TAB_BAR_HEIGHT + (Number.isFinite(bottomInset) ? Math.max(0, bottomInset) : 0)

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
