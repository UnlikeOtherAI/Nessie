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

/** How the reader left Inbox with its chevron, and where they were when they did. */
export type CommsInboxPress = { expanded: boolean; section: CommsMenuSection | null; single: boolean }

/**
 * Whether a section's rows are open: as the reader last left them with its
 * chevron, for as long as they stay in the section they pressed it in, and
 * otherwise as the route decides. Entering or leaving the section hands the
 * decision back to the route, so arriving on a list always shows its rows.
 * Inbox and Contacts are the two rows the reader opens and closes.
 */
export const isCommsSectionExpanded = (
  section: 'contacts' | 'inbox',
  press: CommsInboxPress | null,
  pathname: string,
  single: boolean,
): boolean =>
  (press && press.section === commsMenuSection(pathname) && press.single === single
    ? press.expanded
    : commsMenuExpanded(section, pathname, single))

/** Whether Inbox is open (`isCommsSectionExpanded`). */
export const isCommsInboxExpanded = (
  press: CommsInboxPress | null,
  pathname: string,
  single: boolean,
): boolean => isCommsSectionExpanded('inbox', press, pathname, single)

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

/** What a Contacts submenu row opens: All, Merge suggestions, or one team's lifecycle stage. */
export type CommsContactsRow = { view: 'all' | 'suggestions'; stage?: string; team?: string }

export const commsContactsPath = (row: CommsContactsRow): string => {
  const params = new URLSearchParams({ view: row.view })
  if (row.stage) params.set('stage', row.stage)
  if (row.team) params.set('team', row.team)
  return `/comms/customers?${params.toString()}`
}

/**
 * A Contacts row is the current page when the list on screen is its list: the
 * same view and stage, and — for a stage, which belongs to one team's CRM —
 * the same team. All and Merge suggestions stay current under the list's own
 * team filter, which narrows them rather than naming another row. A contact's
 * page is none of them; the Contacts row itself is current there.
 */
export const isCommsContactsRowActive = (row: CommsContactsRow, pathname: string, search: string): boolean => {
  if (pathname !== '/comms/customers') return false
  const params = new URLSearchParams(search)
  const view = params.get('view') === 'suggestions' ? 'suggestions' : 'all'
  const stage = view === 'all' ? params.get('stage') ?? '' : ''
  if (view !== row.view || stage !== (row.stage ?? '')) return false
  return !row.stage || (params.get('team') ?? '') === (row.team ?? '')
}
