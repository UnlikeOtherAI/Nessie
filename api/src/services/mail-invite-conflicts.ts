import type { AuthorizedActionContext, ConnectedMailCalendarInvite } from '@nessie/schemas'

import type { readTeamWeekForPerson, TeamWeekOutcome } from './team-calendar.js'

export type InviteConflict = { title: string; start: string; end: string }

/**
 * What else the person has on while an invitation runs, for the answer to
 * `calendar-rsvp` and `nessie_mail_calendar_rsvp`. The invitation is usually
 * on their calendar already, so the week is read without that occurrence.
 */
export const readInviteConflicts = async (
  readWeek: (context: AuthorizedActionContext, query: Parameters<typeof readTeamWeekForPerson>[2]) =>
    Promise<TeamWeekOutcome>,
  context: AuthorizedActionContext,
  userId: string,
  invite: Pick<ConnectedMailCalendarInvite, 'uid' | 'startsAt' | 'endsAt'>,
): Promise<InviteConflict[]> => {
  const startMs = Date.parse(invite.startsAt)
  const endMs = invite.endsAt ? Date.parse(invite.endsAt) : startMs + 30 * 60 * 1000
  const week = await readWeek(context, {
    from: new Date(startMs).toISOString(),
    to: new Date(endMs).toISOString(),
    people: [userId],
    answering: { uid: invite.uid, startsAt: invite.startsAt },
  })
  if (!week.ok) return []
  const events = week.week.people.find((person) => person.userId === userId)?.events ?? []
  return events
    .filter((event) => !event.free && Date.parse(event.start) < endMs && Date.parse(event.end) > startMs)
    .map((event) => ({ title: event.title ?? '', start: event.start, end: event.end }))
}
