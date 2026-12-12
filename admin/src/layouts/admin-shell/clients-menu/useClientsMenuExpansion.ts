import { useCallback, useMemo } from 'react'

import type { SidebarMenuExpansionController } from '../../../components/shared/sidebar-menu'
import { useTeamContentContext } from '../../../providers/useTeamContentContext'
import { isCurrentTeamContent, scopedContentStorageKey } from '../../../lib/team-content-context'
import { useCookieBackedSidebarSections } from '../useCookieBackedSidebarSections'
import { OUTBOX_LIFECYCLE_EXPANSION_ID } from './lifecycle-menu'
import { CALENDARS_EXPANSION_ID } from './calendars-menu-group'
import {
  ACCOUNTS_EXPANSION_ID, INBOX_LIFECYCLE_EXPANSION_ID, BUSINESSES_EXPANSION_ID,
  CONTACTS_EXPANSION_ID, INBOX_EXPANSION_ID, NEWSLETTER_EXPANSION_ID, OUTREACH_EXPANSION_ID, PEOPLE_EXPANSION_ID,
  MAILBOXES_EXPANSION_ID, OUTBOX_EXPANSION_ID,
} from './buildClientsMenuModel'

const IDS: readonly string[] = [
  ACCOUNTS_EXPANSION_ID, INBOX_LIFECYCLE_EXPANSION_ID, OUTBOX_LIFECYCLE_EXPANSION_ID, OUTBOX_EXPANSION_ID,
  INBOX_EXPANSION_ID, NEWSLETTER_EXPANSION_ID, OUTREACH_EXPANSION_ID, CONTACTS_EXPANSION_ID, PEOPLE_EXPANSION_ID,
  BUSINESSES_EXPANSION_ID, CALENDARS_EXPANSION_ID,
  MAILBOXES_EXPANSION_ID,
] as const

/** Each fold retains the reader's choice across routes, remounts and reloads. */
export const useClientsMenuExpansion = () => {
  const context = useTeamContentContext()
  const scopeKey = scopedContentStorageKey('clients-menu', context) ?? 'unadmitted'
  const cookieName = useCallback((id: string) =>
    `clientsMenuCollapsed-${encodeURIComponent(scopeKey).replaceAll('.', '%2E')}-${id}`, [scopeKey])
  const { collapsedSections, toggleSection } = useCookieBackedSidebarSections(
    IDS, cookieName, (id) => id === PEOPLE_EXPANSION_ID || id === CALENDARS_EXPANSION_ID, scopeKey,
  )
  const controller = useMemo<SidebarMenuExpansionController>(() => ({
    isExpanded: (id, fallback) => IDS.includes(id)
      ? !collapsedSections[id] : fallback,
    toggle: (id) => {
      if (IDS.includes(id) && isCurrentTeamContent(context)) toggleSection(id)
    },
  }), [collapsedSections, context, toggleSection])

  return {
    contactsExpanded: !collapsedSections[CONTACTS_EXPANSION_ID],
    recordsExpanded: !collapsedSections[CONTACTS_EXPANSION_ID] && !collapsedSections[PEOPLE_EXPANSION_ID],
    inboxLifecycleExpanded: !collapsedSections[INBOX_EXPANSION_ID] && !collapsedSections[INBOX_LIFECYCLE_EXPANSION_ID],
    controller,
    inboxExpanded: !collapsedSections[INBOX_EXPANSION_ID],
  }
}
