import { useMemo, useState } from 'react'

import type { SidebarMenuExpansionController } from '../../../components/shared/sidebar-menu'
import { commsMenuSection, isCommsInboxExpanded, type CommsInboxPress } from '../comms-menu'
import { INBOX_EXPANSION_ID } from './buildClientsMenuModel'

/**
 * What is open in the Clients menu. Inbox is the one row the reader opens and
 * closes; Settings always shows its two rows, and the menu has no title to
 * fold. The press is held for the section it was made in and not stored
 * anywhere longer (comms-menu.ts → isCommsInboxExpanded).
 */
export const useClientsMenuExpansion = (pathname: string, single: boolean) => {
  const [press, setPress] = useState<CommsInboxPress | null>(null)
  const section = commsMenuSection(pathname)
  const inboxExpanded = isCommsInboxExpanded(press, pathname, single)

  const controller = useMemo<SidebarMenuExpansionController>(() => ({
    isExpanded: (id, fallback) => (id === INBOX_EXPANSION_ID ? inboxExpanded : fallback),
    toggle: (id, expanded) => {
      if (id === INBOX_EXPANSION_ID) setPress({ expanded: !expanded, section, single })
    },
  }), [inboxExpanded, section, single])

  return { controller, inboxExpanded }
}
