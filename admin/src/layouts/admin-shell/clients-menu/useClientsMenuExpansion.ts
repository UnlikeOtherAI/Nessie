import { useMemo } from 'react'

import type { SidebarMenuExpansionController } from '../../../components/shared/sidebar-menu'
import { useCookieBackedSidebarSections } from '../useCookieBackedSidebarSections'
import {
  BUSINESSES_EXPANSION_ID, CONTACTS_EXPANSION_ID, INBOX_EXPANSION_ID, NEWSLETTER_EXPANSION_ID, RECORDS_EXPANSION_ID,
  MAILBOXES_EXPANSION_ID,
} from './buildClientsMenuModel'

const IDS = [
  INBOX_EXPANSION_ID, NEWSLETTER_EXPANSION_ID, CONTACTS_EXPANSION_ID, RECORDS_EXPANSION_ID, BUSINESSES_EXPANSION_ID,
  MAILBOXES_EXPANSION_ID,
] as const
const cookieName = (id: string) => `clientsMenuCollapsed-${id}`

/** Each fold retains the reader's choice across routes, remounts and reloads. */
export const useClientsMenuExpansion = () => {
  const { collapsedSections, toggleSection } = useCookieBackedSidebarSections(
    IDS, cookieName, (id) => id === RECORDS_EXPANSION_ID,
  )
  const controller = useMemo<SidebarMenuExpansionController>(() => ({
    isExpanded: (id, fallback) => IDS.includes(id)
      ? !collapsedSections[id] : fallback,
    toggle: (id) => {
      if (IDS.includes(id)) toggleSection(id)
    },
  }), [collapsedSections, toggleSection])

  return {
    contactsExpanded: !collapsedSections[CONTACTS_EXPANSION_ID],
    controller,
    inboxExpanded: !collapsedSections[INBOX_EXPANSION_ID],
  }
}
