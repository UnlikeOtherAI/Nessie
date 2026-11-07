import type { NativeTabNavigationState } from './native-shell-layout'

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
    const image = typeof item.image === 'string' && item.image.length <= 128 * 1024
      && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(item.image) ? item.image : null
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
