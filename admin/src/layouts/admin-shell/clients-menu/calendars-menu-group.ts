import { calendarTabOf } from '../../../components/features/calendar/calendar-address'
import { groupExpansionId, type SidebarMenuGroup, type SidebarMenuRow } from '../../../components/shared/sidebar-menu'

/** The team calendar is listed under Clients and opens at its own address. */
export const CALENDAR_PATH = '/calendar'

/**
 * The reader's Calendars: their own provider accounts and the calendars kept
 * in Nessie they may read, with the reader's own id (an account's row opens
 * their own week) and the words the section is drawn with.
 */
export type ClientsMenuCalendars = {
  accounts: readonly { id: string; account: string }[]
  calendars: readonly { id: string; name: string | null; schedule?: boolean | undefined }[]
  labels: { mine: string; shifts: string; team: string; title: string; unnamed: string }
  readerId: string | null
}

/** The Calendars section's fold, remembered with the rest of the Clients menu. */
export const CALENDARS_EXPANSION_ID = groupExpansionId('calendars')

const calendarPath = (query?: Record<string, string>): string =>
  query ? `${CALENDAR_PATH}?${new URLSearchParams(query).toString()}` : CALENDAR_PATH

/**
 * Calendars: the reader's own days, who in the team is free and the team's
 * shifts, then each of the reader's own accounts and each calendar kept in
 * Nessie they may read. An account opens the reader's own week; a calendar
 * narrows the team's to it, a week at a time (docs/standards/team-calendar.md).
 * The calendar the shifts are on is the Shifts row, so it is not listed again.
 */
export const calendarsMenuGroup = (
  { accounts, calendars, labels, readerId }: ClientsMenuCalendars, pathname: string, search: string,
): SidebarMenuGroup => {
  const onPage = pathname === CALENDAR_PATH
  const query = new URLSearchParams(onPage ? search : '')
  const account = query.get('account')
  const calendar = query.get('calendar')
  const tab = onPage && !account && !calendar ? calendarTabOf(query) : null
  const row = (id: string, label: string, to: string, selected: boolean): SidebarMenuRow => ({
    id, kind: 'row', label, selection: selected ? 'current' : undefined, to,
  })
  return {
    domId: 'sidebar-nav-calendars',
    header: { label: labels.title },
    id: 'calendars',
    items: {
      items: [
        row('calendar-mine', labels.mine, calendarPath(), tab === 'mine'),
        row('calendar-team', labels.team, calendarPath({ tab: 'team' }), tab === 'team'),
        row('calendar-shifts', labels.shifts, calendarPath({ tab: 'shifts' }), tab === 'shifts'),
        ...accounts.map((held) => row(`calendar-account-${held.id}`, held.account,
          calendarPath({ tab: 'team', account: held.id, view: 'week', ...(readerId ? { people: readerId } : {}) }),
          account === held.id)),
        ...calendars.filter((held) => !held.schedule).map((held) => row(`calendar-${held.id}`, held.name ?? labels.unnamed,
          calendarPath({ tab: 'team', calendar: held.id, view: 'week' }), calendar === held.id)),
      ],
      status: 'ready',
    },
  }
}
