import { useEffect, useState, useSyncExternalStore } from 'react'

import {
  isCurrentTeamContent, readTeamContentContext, scopedContentStorageKey, subscribeTeamContent,
} from '../../../lib/team-content-context'
import { parseMailboxOrder } from './mailbox-order'

export const MAILBOX_ORDER_STORAGE_KEY = 'clients.mailbox-order'
const CHANGED = 'nessie:mailbox-order'

const read = (key: string | null): string[] => {
  try { return parseMailboxOrder(key ? localStorage.getItem(key) : null) } catch { return [] }
}

/** A browser preference, isolated by server, reader, organisation and selected team. */
export const useMailboxOrder = () => {
  const context = useSyncExternalStore(subscribeTeamContent, readTeamContentContext, readTeamContentContext)
  const key = scopedContentStorageKey(MAILBOX_ORDER_STORAGE_KEY, context)
  const [held, setHeld] = useState(() => ({ ids: read(key), key }))
  useEffect(() => {
    const refresh = () => setHeld({ ids: read(key), key })
    refresh()
    window.addEventListener('storage', refresh)
    window.addEventListener(CHANGED, refresh)
    return () => {
      window.removeEventListener('storage', refresh)
      window.removeEventListener(CHANGED, refresh)
    }
  }, [key])

  return {
    order: held.key === key ? held.ids : read(key),
    reorder: (ids: string[]) => {
      if (!isCurrentTeamContent(context)) return
      setHeld({ ids, key })
      if (!key) return
      try {
        localStorage.setItem(key, JSON.stringify(ids))
        window.dispatchEvent(new Event(CHANGED))
      } catch {
        // Storage can be disabled; the current view still follows the reader's choice.
      }
    },
  }
}
