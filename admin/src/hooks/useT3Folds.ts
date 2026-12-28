import { useMemo, useSyncExternalStore } from 'react'
import { getStoredJson, setStoredJson } from '../lib/storage'

const KEY = 'nessie.admin.t3-folds'
/** Groups come and go with projects. The oldest choices leave first. */
const KEPT = 200
type Folds = Readonly<Record<string, boolean>>

let folds: Folds | undefined
const listeners = new Set<() => void>()
const read = (): Folds => folds ??= Object.fromEntries(Object.entries(getStoredJson(KEY) ?? {})
  .filter((entry): entry is [string, boolean] => typeof entry[1] === 'boolean'))
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

/** Only a choice that differs from how the group starts is worth remembering. */
export const withT3Fold = (stored: Folds, id: string, open: boolean, startsOpen: boolean): Folds => {
  const rest = Object.entries(stored).filter(([key]) => key !== id)
  return Object.fromEntries((open === startsOpen ? rest : [...rest, [id, open] as const]).slice(-KEPT))
}

/**
 * Which T3 groups the person folded on this device, by the group's id, so a
 * project stays folded across a reload and wherever its sessions run. The menu
 * and the lists each keep their own, as they do in the phone apps.
 */
export const useT3Folds = (surface: 'menu' | 'list') => {
  const stored = useSyncExternalStore(subscribe, read, read)
  return useMemo(() => ({
    isOpen: (id: string, startsOpen: boolean) => stored[`${surface}:${id}`] ?? startsOpen,
    setOpen: (id: string, open: boolean, startsOpen: boolean) => {
      folds = withT3Fold(read(), `${surface}:${id}`, open, startsOpen)
      setStoredJson(KEY, folds)
      for (const listener of listeners) listener()
    },
  }), [stored, surface])
}
