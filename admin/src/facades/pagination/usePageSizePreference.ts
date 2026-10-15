import { useCallback, useState, useSyncExternalStore } from 'react'
import { isCurrentTeamContent, scopedContentStorageKey } from '../../lib/team-content-context'
import { useTeamContentContext } from '../../providers/useTeamContentContext'
import { defaultPageSize, readPageSize, validPageSize, writePageSize } from './page-size-preference'

const changed = 'nessie:page-size-preference'
const subscribe = (listener: () => void): (() => void) => {
  window.addEventListener('storage', listener)
  window.addEventListener(changed, listener)
  return () => {
    window.removeEventListener('storage', listener)
    window.removeEventListener(changed, listener)
  }
}

/** A stable list key, isolated by the admitted server/account/organisation/team. */
export const usePageSizePreference = (
  preferenceKey: string | undefined,
  { defaultSize, maxPageSize }: { defaultSize?: number; maxPageSize?: number } = {},
): readonly [number, (size: number) => void] => {
  const context = useTeamContentContext()
  const key = preferenceKey ? scopedContentStorageKey(`page-size:${preferenceKey}`, context) : null
  const fallback = defaultPageSize(defaultSize, maxPageSize)
  const [local, setLocal] = useState<{ key: string | null; size: number } | null>(null)
  const stored = useSyncExternalStore(subscribe, () => readPageSize(key, maxPageSize), () => undefined)
  const size = stored ?? (local?.key === key ? validPageSize(local.size, maxPageSize) : undefined) ?? fallback
  const setSize = useCallback((next: number) => {
    const validated = validPageSize(next, maxPageSize)
    if (validated === undefined || !isCurrentTeamContent(context)) return
    setLocal({ key, size: validated })
    writePageSize(key, validated)
    window.dispatchEvent(new Event(changed))
  }, [context, key, maxPageSize])
  return [size, setSize]
}
