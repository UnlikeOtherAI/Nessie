/**
 * The Clients menu's decisions, kept pure so they can be pinned by tests
 * (docs/plans/2026-09-28-comms/dashboard.md §3): which main section a route
 * belongs to, which sections show their submenu, and whether an Inbox row is
 * the current page.
 */

import {
  COMMS_INBOX_CRITERIA,
  commsInboxCriteria,
  commsInboxPath,
  type CommsInboxCriteria,
} from '../../components/features/comms/inbox-criteria'

export type CommsMenuSection = 'dashboard' | 'inbox' | 'contacts' | 'settings'

const under = (pathname: string, prefix: string): boolean =>
  pathname === prefix || pathname.startsWith(`${prefix}/`)

export const commsMenuSection = (pathname: string): CommsMenuSection | null => {
  if (under(pathname, '/comms/dashboard')) return 'dashboard'
  if (under(pathname, '/comms/inbox') || under(pathname, '/comms/conversations')
    || under(pathname, '/mail')) return 'inbox'
  if (under(pathname, '/comms/customers')) return 'contacts'
  if (under(pathname, '/comms/accounts') || under(pathname, '/comms/saved-replies')
    || under(pathname, '/comms/crm-settings')) return 'settings'
  return null
}

/**
 * Only the active main section opens its submenu on a wide layout. A phone
 * has no active section until something is opened, so its menu page shows
 * every row at once.
 */
export const commsMenuExpanded = (
  section: CommsMenuSection,
  pathname: string,
  single: boolean,
): boolean => single || commsMenuSection(pathname) === section

/**
 * An Inbox row is the current page only when the queue on screen is exactly
 * its queue — the Inbox itself or a conversation opened from it, carrying the
 * same criteria. "Open, assigned to Jakub" is not the All row.
 */
export const isCommsInboxRowActive = (
  row: CommsInboxCriteria,
  pathname: string,
  search: string,
): boolean => {
  if (!under(pathname, '/comms/inbox') && !under(pathname, '/comms/conversations')) return false
  const current = commsInboxCriteria(search)
  const target = commsInboxCriteria(commsInboxPath(row).split('?')[1] ?? '')
  return COMMS_INBOX_CRITERIA.every((key) => (current[key] ?? '') === (target[key] ?? ''))
}
