import { useCallback, useLayoutEffect, useRef, useSyncExternalStore } from 'react'

type RailMode = 'help' | 'chat' | 'page'
type Preference = { open?: boolean; mode?: RailMode }
const KEY = 'nessie.help.rail'
const EMPTY: Preference = {}
const read = (target: Window): Preference => {
  try {
    const value: Preference | null = JSON.parse(target.localStorage.getItem(KEY) ?? 'null')
    return { open: typeof value?.open === 'boolean' ? value.open : undefined,
      mode: value?.mode === 'help' || value?.mode === 'chat' || value?.mode === 'page' ? value.mode : undefined }
  } catch { return EMPTY }
}

// Retained pages and the shell subscribe to one preference. Refused storage still
// leaves one working in-memory preference for the lifetime of this window.
const createStore = (target: Window) => {
  let value = read(target)
  const listeners = new Set<() => void>()
  const publish = () => { for (const listener of listeners) listener() }
  const onStorage = (event: StorageEvent) => {
    if (event.key !== KEY && event.key !== null) return
    value = read(target)
    publish()
  }
  return {
    getSnapshot: () => value,
    subscribe: (listener: () => void) => {
      if (!listeners.size) target.addEventListener('storage', onStorage)
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (!listeners.size) target.removeEventListener('storage', onStorage)
      }
    },
    set: (next: Preference) => {
      value = { ...value, ...next }
      try { target.localStorage.setItem(KEY, JSON.stringify(value)) }
      catch { /* Keep the current window's preference when storage is unavailable. */ }
      publish()
    },
  }
}
const stores = new WeakMap<Window, ReturnType<typeof createStore>>()
const usePreference = () => {
  let store = stores.get(window)
  if (!store) { store = createStore(window); stores.set(window, store) }
  const value = useSyncExternalStore(store.subscribe, store.getSnapshot, () => EMPTY)
  return { value, set: store.set }
}

/** Presentation only: one open/closed choice across every page on this device. */
export const useHelpRailPreference = (initialOpen?: boolean, defaultOpen = false) => {
  const { value, set } = usePreference()
  const setOpen = useCallback((open: boolean) => set({ open }), [set])
  return { open: value.open ?? initialOpen ?? defaultOpen, setOpen }
}

/** URL choices seed a first visit; retained routes cannot replace a newer choice. */
export const useHelpRailMode = (initialMode: RailMode = 'page', path?: string) => {
  const { value, set } = usePreference()
  const setMode = useCallback((mode: RailMode) => set({ mode }), [set])
  const rememberedMode = value.mode ?? initialMode
  const previousPath = useRef(path)
  // An untouched, closed drawer has no previous assistant choice to carry over.
  const retireSpecialist = rememberedMode === 'page' && (value.mode === 'page' || value.open === true)
  const mode = previousPath.current !== path && retireSpecialist ? 'chat' : rememberedMode
  useLayoutEffect(() => {
    if (previousPath.current === path) return
    previousPath.current = path
    if (retireSpecialist) setMode('chat')
  }, [path, retireSpecialist, setMode])
  return { mode, setMode }
}
