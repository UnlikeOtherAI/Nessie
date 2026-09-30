import { useMemo, useState } from 'react'

import type { SidebarMenuExpansionController } from '../../../components/shared/sidebar-menu'
import { CONTACTS_EXPANSION_ID, INBOX_EXPANSION_ID } from './buildClientsMenuModel'

const isPressable = (id: string): boolean => id === INBOX_EXPANSION_ID || id === CONTACTS_EXPANSION_ID

/**
 * What is open in the Clients menu. Inbox and Contacts are the two sections the
 * reader opens and closes, each on its own: both start open wherever the
 * reader is, and one being open never closes the other. A chevron pressed
 * closed stays closed for as long as the menu is on screen, on every route.
 * Dashboard, Channels and the other settings destinations do not fold.
 */
export const useClientsMenuExpansion = () => {
  const [closed, setClosed] = useState<ReadonlySet<string>>(() => new Set())

  const controller = useMemo<SidebarMenuExpansionController>(() => ({
    isExpanded: (id, fallback) => (isPressable(id) ? !closed.has(id) : fallback),
    toggle: (id, expanded) => {
      if (!isPressable(id)) return
      setClosed((previous) => {
        const next = new Set(previous)
        if (expanded) next.add(id)
        else next.delete(id)
        return next
      })
    },
  }), [closed])

  return {
    contactsExpanded: !closed.has(CONTACTS_EXPANSION_ID),
    controller,
    inboxExpanded: !closed.has(INBOX_EXPANSION_ID),
  }
}
