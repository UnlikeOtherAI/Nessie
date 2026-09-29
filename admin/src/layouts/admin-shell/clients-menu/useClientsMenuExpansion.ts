import { useMemo, useState } from 'react'

import type { SidebarMenuExpansionController } from '../../../components/shared/sidebar-menu'
import { commsMenuSection, isCommsSectionExpanded, type CommsInboxPress } from '../comms-menu'
import { CONTACTS_EXPANSION_ID, INBOX_EXPANSION_ID } from './buildClientsMenuModel'

type Pressable = typeof CONTACTS_EXPANSION_ID | typeof INBOX_EXPANSION_ID

/**
 * What is open in the Clients menu. Inbox and Contacts are the rows the reader
 * opens and closes; Settings always shows its two rows, and the menu has no
 * title to fold. Each press is held for the section it was made in and not
 * stored anywhere longer (comms-menu.ts → isCommsSectionExpanded).
 */
export const useClientsMenuExpansion = (pathname: string, single: boolean) => {
  const [presses, setPresses] = useState<Partial<Record<Pressable, CommsInboxPress>>>({})
  const section = commsMenuSection(pathname)
  const inboxExpanded = isCommsSectionExpanded('inbox', presses.inbox ?? null, pathname, single)
  const contactsExpanded = isCommsSectionExpanded('contacts', presses.contacts ?? null, pathname, single)

  const controller = useMemo<SidebarMenuExpansionController>(() => ({
    isExpanded: (id, fallback) => (id === INBOX_EXPANSION_ID ? inboxExpanded
      : id === CONTACTS_EXPANSION_ID ? contactsExpanded : fallback),
    toggle: (id, expanded) => {
      if (id === INBOX_EXPANSION_ID || id === CONTACTS_EXPANSION_ID) {
        setPresses((previous) => ({ ...previous, [id]: { expanded: !expanded, section, single } }))
      }
    },
  }), [contactsExpanded, inboxExpanded, section, single])

  return { contactsExpanded, controller, inboxExpanded }
}
