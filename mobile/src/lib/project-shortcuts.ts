import type { NativeTabNavigationState } from './native-shell-layout'

export type ProjectShortcut = { id: string; title: string; path: string; image: string | null; selected: boolean }

/** Only bounded project addresses and inline pictures cross this bridge. */
export const parseProjectShortcuts = (value: unknown): ProjectShortcut[] => {
  if (!Array.isArray(value) || value.length > 20) return []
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

/** Sections retain their identities; shortcuts are destinations within Projects. */
export const withProjectShortcuts = (
  state: NativeTabNavigationState, shortcuts: ProjectShortcut[],
): NativeTabNavigationState => {
  if (!shortcuts.length) return state
  const routes = [...state.routes.slice(0, 2), ...shortcuts.map(shortcut => ({
    key: `project:${shortcut.id}`, title: shortcut.title, image: shortcut.image ?? undefined,
  })), ...state.routes.slice(2)]
  const selected = shortcuts.find(shortcut => shortcut.selected)
  const key = selected ? `project:${selected.id}` : state.routes[state.index]?.key
  return { routes, index: Math.max(0, routes.findIndex(route => route.key === key)) }
}
