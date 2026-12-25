import type { NativeTabNavigationState } from './compact-native-tab-navigation'
import { CustomThemeLogoDataUriSchema } from '@nessie/schemas/custom-theme'

const projectIcon = (value: unknown): value is string => {
  if (typeof value !== 'string' || value.length > 48 * 1024 || !CustomThemeLogoDataUriSchema.safeParse(value).success) return false
  try {
    const header = Uint8Array.from(atob(value.slice(value.indexOf(',') + 1, value.indexOf(',') + 45)), char => char.charCodeAt(0))
    const view = new DataView(header.buffer)
    return view.getUint32(8) === 13 && view.getUint32(12) === 0x49484452
      && view.getUint32(16) > 0 && view.getUint32(16) <= 96 && view.getUint32(20) > 0 && view.getUint32(20) <= 96
  } catch { return false }
}

export type ProjectShortcut = { id: string; title: string; path: string; image: string | null; selected: boolean }

/** Only bounded project addresses and inline pictures cross this bridge. */
export const parseProjectShortcuts = (value: unknown): ProjectShortcut[] => {
  if (!Array.isArray(value) || value.length > 80) return []
  const seen = new Set<string>()
  return value.flatMap((item): ProjectShortcut[] => {
    if (!item || typeof item.id !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(item.id)
      || item.path !== `/projects/${item.id}` || typeof item.title !== 'string'
      || item.title.length > 200 || seen.has(item.id)) return []
    seen.add(item.id)
    const image = projectIcon(item.image) ? item.image : null
    return [{ id: item.id, title: item.title, path: item.path, image, selected: item.selected === true }]
  })
}

/** Navigation tabs own ordering and selection; this message supplies picture bytes only. */
export const withProjectShortcutPictures = (
  state: NativeTabNavigationState, shortcuts: ProjectShortcut[],
): NativeTabNavigationState => {
  if (!shortcuts.length) return state
  return { ...state, routes: state.routes.map(route => {
    const shortcut = shortcuts.find(item => route.key === `project:${item.id}`)
    return shortcut ? { ...route, image: shortcut.image ?? undefined } : route
  }) }
}
