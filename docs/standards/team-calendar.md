# A team's calendar: what each person shows, and the one read that shows it

Authoritative standard for calendar visibility and the team's week. Family
draws it as its Calendar; it is a capability of every team
([family build contract](../plans/2026-11-17-family-teams/build.md)).

## The choice is the owner's, and only the owner's

- **One setting, at the personal level.** `calendar.teamVisibility`
  (`CALENDAR_VISIBILITY_SETTING_KEY`, `@nessie/schemas`
  `team-calendar.ts`): `everything`, `busy` or `nothing`. No row means
  `busy` (`DEFAULT_CALENDAR_VISIBILITY`).
- **Nobody can widen it for them.** It lives in the one settings cascade
  ([scoped settings](scoped-settings.md)) as a person-scope row, and only
  there: `writeScopedSetting` throws `PERSONAL_SETTING` for an organisation or
  team row or a lock, and `INVALID_SETTING_VALUE` for anything but the three;
  `PUT /api/settings/scoped/calendar.teamVisibility` answers 400
  `SETTING_PERSONAL_ONLY` or `VALIDATION_ERROR` before it reads anything. The
  reader, `readCalendarVisibilities` (`@nessie/team-admin`), reads the
  person-scope rows alone, so even a row written around the guard is ignored.
- **It fails closed.** A row whose value does not parse reads as `nothing`
  (`parseCalendarVisibility`); a person the read cannot find a choice for is
  shown nothing.
- **It is per organisation.** A person-scope row carries its organisation, not
  a team, so one choice covers every team of that organisation. A family is an
  organisation with one team, so for a family it is the family's.
- **Doorways.** Work: Settings › Connected accounts › Email, the
  `CalendarSharingPanel` beside the accounts that hold the calendar. Family:
  Calendar › "What the family sees of your calendar". Both draw the one
  `CalendarVisibilityChoice`
  (`admin/src/components/features/calendar-sharing/`); it saves when pressed.

## The team's week: `GET /api/calendar/team-week?from&to`

`registerTeamCalendarRoutes` (`api/src/routes/team-calendar.ts`) and
`readTeamCalendarWeek` (`packages/team-admin/src/team-calendar-week.ts`, so the
worker calls the same read; [below](#an-agent-reading-the-week)). `from` and
`to` are instants, at most 31 days apart (`TeamCalendarQuerySchema`). The
answer (`TeamCalendarWeekSchema`) is the selected team's people and its dated
tickets. Each person carries the colour they chose (`colour`, null for none),
read from their own row whatever they show of their calendar
([person settings](person-settings.md)).

This is a path by which one person's connected data reaches another person.
Every rule below exists for that reason.

1. **The selected team, and only it.** No selected team is `409
   TEAM_REQUIRED`. The people are the team's current roster: UOA's
   (`prepareTeamMembershipSnapshot`, read as the reader) on a bound
   organisation, the local `TeamMember` rows of active organisation members
   otherwise. A reader not in it is `403`; a roster UOA could not answer is
   `503`. The connections read are the ones **connected in this team**
   (`CommsConnection.teamId`); a member's account in another team is never
   opened.
2. **The owner's choice decides, read now.** For each person:
   - the reader's own row: their whole week, and their own accounts
     (`connections`, with `needs_permission` or `needs_reauthorization` so the
     page can offer the next step);
   - `everything`: title, time and place, except events the owner marked
     private at the provider (Google `visibility`, Microsoft `sensitivity`),
     which are busy blocks;
   - `busy`: start, end and all-day only, for time the owner is busy (an event
     marked free is left out); ids are positions, not provider ids;
   - `nothing`: `calendar: 'hidden'` and no events, and the provider is not
     asked.
3. **Unknown is never empty.** A calendar that cannot be read (provider
   error, a credential that needs signing in again, a range larger than one
   read returns) makes that person's week `unavailable` with no events; one
   failing account of two makes the whole person `unavailable`, because a
   partial week shows its gaps as free time. Only the cause's error name is
   logged.
4. **What a teammate learns of a missing calendar.** A Microsoft account
   connected for mail only is `needs_permission` to its owner and
   `not_connected` to everyone else. A teammate never sees another person's
   accounts.
5. **Nothing is stored.** Each answer is read with the member's own
   connection, through the one credential coordinator
   (`loadCommsSyncCredential`), and sent `cache-control: private, no-store`.
   There is no server cache, so a changed choice applies to the next read.
6. **Dated tickets.** Tickets with a `dueDate` in the range, not archived or
   cancelled, through the reader's own ticket visibility
   (`projectTaskVisibilityWhere`). The family's "Add to the family calendar"
   creates one through `POST /api/tasks`.

A connection that stops working is its owner's to fix. Their own row and the
accounts list say so (`needs_reauthorization` is set by the coordinator when
a refresh is refused); teammates see only `unavailable`. No bell alert exists
for a personal comms connection yet; adding one is a capability-health change
([capability health alerts](capability-health-alerts.md)), not part of this
read.

Disclosure: this read is the exception named in
[disclosure boundaries](disclosure-boundaries.md#a-teammates-calendar-shown-by-its-owners-choice).

## An agent reading the week

`calendar_events_list` with `scope: "team"` (`worker/src/run/pa-tools/team-week-read.ts`)
is the same read for an agent: `readTeamCalendarWeek`, called with the actor
context of the person the run acts for, with their live role
(`resolveActingMember`), the run's team and their own ticket visibility
(`projectTaskVisibilityFor`). So it never shows more than that person would
see on the Calendar page, and a person outside the team gets nothing.

- It is `calendar_events_list`, an explicit grant: the Personal Assistant
  holds it, an ordinary agent holds it with the `calendar_read` access
  ([Nessie recruits](nessie-recruits.md#access)) or the Access tab's switch.
  The helper skills' "the calendar the family shares" is this call.
- It takes only `timeMin` and `timeMax` (the coming week when absent, at most
  31 days); `calendarId` and `query` are refused with it.
- A run with no person behind it has no reader, so it reads nothing.
- The answer is stamped `user` (the person's own events), `team` (what
  teammates show the team, and projectless tickets) and `project` (a
  project's tickets, except for an organisation owner or admin), so a reply
  in a room reaches only people who could read what it drew on
  ([disclosure boundaries](disclosure-boundaries.md#a-teammates-calendar-shown-by-its-owners-choice)).
- Changing an entry stays on the person's own calendar
  (`calendar_event_create`, `_update`, `_cancel`, each asking first when it
  notifies guests); another person's calendar is never written.

Pinned by `worker/test/team-week-tool-db.test.ts`: the tool's answer equals
the page's for the same person, busy is a time only, nothing shown is nothing
read, a private event is busy, another team is absent.

Gates: [family calendar](../testing/focused-gates/family-calendar.md).
