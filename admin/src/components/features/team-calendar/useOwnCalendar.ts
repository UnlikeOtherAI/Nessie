import type { TeamCalendarOwnConnection, TeamCalendarPerson } from '@nessie/schemas'

import { useCommsProviders } from '../../../facades/connections/hooks'
import { useConnectCalendar } from '../../../facades/team-calendar/hooks'

export type OwnCalendarProvider = TeamCalendarOwnConnection['provider']

/**
 * The reader's own calendar as the week read reports it: which accounts are
 * shown, which need a step from their owner, and whether a calendar can be
 * connected here at all. One reading for the family Calendar's card and the
 * work Calendar's panel, which differ only in their frame and their words.
 */
export const useOwnCalendar = (self: TeamCalendarPerson | undefined) => {
  const providers = useCommsProviders()
  const calendar = useConnectCalendar()
  const available = (provider: OwnCalendarProvider) =>
    providers.data?.providers.some((entry) => entry.provider === provider && entry.available) ?? false
  const connections = self?.connections ?? []
  return {
    /** Accounts whose calendar is read and shown. */
    connected: connections.filter((connection) => connection.state === 'connected'),
    /** Accounts that need their owner: the calendar allowed, a new sign-in, or patience. */
    attention: connections.filter((connection) => connection.state !== 'connected'),
    /** No calendar is connected in this team. */
    notConnected: self?.calendar === 'not_connected',
    canConnect: { google: available('google'), microsoft: available('microsoft') },
    /** This installation offers no calendar provider. */
    noProvider: !providers.isLoading && !available('google') && !available('microsoft'),
    isPending: calendar.isPending,
    connect: (input: { provider: OwnCalendarProvider; connectionId?: string }) => void calendar.connect(input),
  }
}
