# Team calendar: visibility and shared week read

Authoritative standard for calendar visibility, working hours, time off, team week, and group meetings. Work: Clients › Calendars › **Calendar › Team**; family: Calendar ([family build contract](../plans/2026-11-17-family-teams/build.md)).

## The choice is the owner's, and only the owner's

- Setting: `calendar.teamVisibility` (`CALENDAR_VISIBILITY_SETTING_KEY`, `@nessie/schemas` `team-calendar.ts`), values `guests | everything | busy | nothing`; missing row = `busy` (`DEFAULT_CALENDAR_VISIBILITY`).
- `guests` = `everything` + guest addresses; existing `everything` rows do not auto-upgrade.
- Person-scope only in [scoped settings](scoped-settings.md) (per org; covers all teams in that org):
  - `writeScopedSetting` throws `PERSONAL_SETTING` (org/team row or lock) or `INVALID_SETTING_VALUE`.
  - `PUT /api/v1/workflows/settings/scoped/calendar.teamVisibility` → `400 SETTING_PERSONAL_ONLY` or `VALIDATION_ERROR` before reads.
  - `readCalendarVisibilities` (`@nessie/team-admin`) reads person-scope rows only.
- Fail closed: unparseable value or missing person → `nothing` (`parseCalendarVisibility`).
- Doorways (save on press, shared `CalendarVisibilityChoice` in `admin/src/components/features/calendar-sharing/`): work `OwnCalendarPanel` + Settings › Connected accounts › Email (`CalendarSharingPanel`); family Calendar › "What the family sees of your calendar", Me, Setup.

## Working hours and time off

Personal-only settings, shown **even when calendar is hidden**; only person-scope rows read (`readWorkingHours`, `readTimeOff` in `@nessie/team-admin` `person-availability.ts`); unparseable = unset.

| Setting | Key | Contract |
| --- | --- | --- |
| Working hours | `person.workingHours` (`working-hours.ts`) | per weekday: `{start, end}` (`end > start`) or `null`, ≥1 working day; joined by `readWorkingHours` with `clock.timeZone` ([person settings](person-settings.md#time-zone)) |
| Time off | `person.timeOff` (`time-off.ts`) | ≤50 stretches, `{id, start, end}` (`end > start`, ≤366 days); no reason ("Away" only); `id` owner-only; `withTimeOffAdded` prunes ended >1 wk ago |

- Opening any part of the calendar with no row auto-saves Mon–Fri 09:00–17:00 (web `useFirstWorkingHours`, on the page; iOS `ClientsCalendarHours.startUsual`; Android `rememberFirstHours`); Set up says so once and later edits save live. Never opened → unset (lane unshaded; finder reports `hoursNotSet`). Zone select shares Settings › Profile's `clock.timeZone`.
- Google OOO / MS "away" set `away: true` (including on busy blocks). Google working-location markers omitted.
- `workingIntervals` resolves instants in owner's zone across DST (stateless); differing zones render in reader's time with offset label.

## The team's week: `GET /api/v1/comms/calendar/team-week?from&to&people`

Handlers: `registerTeamCalendarRoutes` (`api/src/routes/team-calendar.ts`) → `readTeamCalendarWeek` (`packages/team-admin/src/team-calendar-week.ts`, shared with worker). `from`/`to` instants ≤42 d apart (`TeamCalendarQuerySchema`). Returns `TeamCalendarWeekSchema`: people (with owner `colour` or `null`, [person settings](person-settings.md), hours, time off), `roster`, `calendars`, dated tickets.

1. **Selected team only:** none → `409 TEAM_REQUIRED`. Roster = UOA `prepareTeamMembershipSnapshot` (bound org, read as reader; upstream fail → `503`) or active local `TeamMember` rows; non-member → `403`. Reads only `CommsConnection.teamId` in selected team.
2. **`people` narrows only:** CSV user ids, max 100 (invalid → `400`). Outsiders select nobody. `roster` still lists all (id, name, colour; reader first).
   On the web, only a filter change within the same team and exact range can reuse the roster. The grid can immediately narrow to people already read. A new range or a wider selection waits for its answer before showing free time, enabling scheduling, handling a meeting link or publishing a page-tool snapshot.
3. **Owner's choice (`shownEvents`, `team-calendar-events.ts`):**
   - reader's own row: full week + guests + own `connections` (`needs_permission` / `needs_reauthorization`).
   - `guests`: title, time, place, ≤20 guest addresses (owner omitted) + overflow count, `guestReplies`.
   - `everything`: title, time, place.
   - `busy`: start, end, all-day only; positional ids (no provider ids).
   - `nothing`: `calendar: 'hidden'`, no events, provider not called.
   - Provider-private (Google `visibility`, MS `sensitivity`) → busy block for everyone except owner.
4. **Free time is never a block:** omitted when reduced to busy/private; shown events carry `free: true`.
5. **Unknown ≠ empty:** any failing account (auth, error, range too large) marks whole person `unavailable` with no events (only error name logged). Events kept in Nessie for that person stay on the row ([in the team's week](nessie-calendars.md#in-the-teams-week)); the row stays unknown beside them.
6. **Missing calendar visibility:** MS mail-only = `needs_permission` to owner, `not_connected` to others; teammates never see another person's accounts.
   In Set up, use the owner's `connections` list to offer an account. An empty list can accompany `calendar: 'connected'` when they keep time in Nessie. A failed provider read has its own retry. Only a confirmed provider list can prompt a connection on Mine.
   For new accounts, Set up, Mine and the family calendar offer Google or Microsoft only when available and approved for `calendar.read`. An omitted approval list means there is no provider restriction. Mail approval alone never enables calendar sign-in.
7. **No provider storage:** live read via `loadCommsSyncCredential`; header `cache-control: private, no-store`.
8. **Dated tickets:** `dueDate` in range, non-archived/cancelled, via `projectTaskVisibilityWhere`. Family "Add to the family calendar" calls `POST /api/v1/tasks`.

No bell alert exists yet for failing personal comms connections ([capability health alerts](capability-health-alerts.md)); owner sees `needs_reauthorization` on own row/accounts list. Disclosure exception: [disclosure boundaries](disclosure-boundaries.md#a-teammates-calendar-shown-by-its-owners-choice).

## The Calendar page

The **Team** tab of the Calendar: `/calendar?tab=team` (`TeamCalendarView`, `admin/src/components/features/team-calendar/`), Clients sidebar › Calendars › Team (above Outbox; not a rail section so native apps need no release). The tabs beside it (Mine, Shifts, Set up) are in [calendars kept in Nessie](nessie-calendars.md#on-the-page).

- Views: day (07:00–20:00, widened to hour by events outside), week (7 d) and month. URL params: `view`, `day`, `people`, `length`, `calendar`. Clicking a name opens that person's week.
- Month (`TeamMonth.tsx`; rules in `month.ts`, `CalendarTeamMonth.swift` and `CalendarTeamMonth.kt`): the same rows, one square a day. A square fills by the share of that day's working hours that is taken (8 h for somebody with no hours, or on a day off), is hatched when they are away or do not work, and opens the day. A shared calendar's square counts its events. Days are 26 px wide, 44 px under a finger, and scroll sideways under names that stay. The apps draw a month grid naming who is away and what is planned, then one line per person.
- Lanes (`availability.ts`, pure): busy in owner colour (titled if allowed), free outlined, away/non-working hatched, hidden/missing/unavailable states labeled + "Not counted as free" (with Nessie events on such a row: drawn inside a dashed edge, reason under the name); today status under each name (away/busy/not working/free + until). Density: 38 px rows, 11 px text.
- Phone: hour 56 px, week day 196 px, sticky names, horizontal scroll opens at hour before now (or working morning); no page sideways scroll; day view adds 7-day tap strip.
- Colours assigned over whole roster (`personColours`) so filtering preserves colours. Shares `days.ts`, `useOwnCalendar`, sharing choice with family Calendar.
- Sidebar group (`calendarsMenuGroup`, `admin/src/layouts/admin-shell/clients-menu/calendars-menu-group.ts`): Your days, Team, Shifts + reader's own accounts + readable Nessie calendars (`GET /api/v1/comms/calendars`, `useCalendarDirectory`). Account row → `?tab=team&account=<id>&view=week&people=<reader>`. Calendar row → `?tab=team&calendar=<id>&view=week` (own lane + referenced people, hides Free for all, offers Show all calendars). Starts collapsed; choice persisted per device.
- Doorways: Clients › Calendars › Team; Settings › Connected accounts › Email › "Open the team's calendar"; `/calendar?schedule=1&guest=<address>` (opens Schedule a meeting once with guest prefilled).

## Calendars kept in Nessie

See [calendars kept in Nessie](nessie-calendars.md). Team-week returns readable ones in `calendars` alongside `people`.

## One meeting, several people

- Declined omitted at every level incl. owner (Google reply `declined`, MS `responseStatus.response: declined`); unanswered stays busy. Two copies on one person's accounts dedupe (prefer non-declined).
- Shared identity: provider `iCalUID` (Google) / `iCalUId` (MS) + start → `linkSharedMeetings` (`team-calendar-events.ts`) assigns `meeting: "m1" | "m2" | …` (provider id never leaves server).
- Titled-to-titled only (never links busy blocks — prevents leaking title/guests). UI highlights all linked blocks and lists "Also in this meeting" (directory names for teammates, addresses for outsiders). Free time unchanged per person.
- Answering an invitation in Mail reads the week without the reader's own copy of that occurrence (`answering`: calendar UID and start), so it is never listed as clashing with itself. `readInviteConflicts` (`api/src/services/mail-invite-conflicts.ts`) answers both the RSVP route and `nessie_mail_calendar_rsvp`.

## What an event says of itself

Titled events carry: `online` (Meet/Teams/URL place; non-link place = in person); `guestReplies` (`accepted | declined | tentative | pending`, paired with `guests` only); `people` or `everyone` (Nessie calendars, no replies). Busy blocks carry none. Rendered by `EventCard` (`.tcal-hover` non-interactive preview; click opens full card + Edit if permitted).

## A meeting for a group

Opening **Schedule a meeting**, a free block or a meeting link checks
`GET /api/v1/comms/calendar/meetings/access` before showing the form. The
private response contains only the organiser's `refusal`, or `null` for one
eligible account. It uses the same selected-team `calendar.write` selector as
creation and checks that a credential row exists for that connection. A missing
row requires signing in again. It never reads token values, calls providers or uses
the rows on screen, sharing choices, calendar read status or calendars kept
in Nessie. An extra read-only account is fine. A failed check offers Retry
with the original time and guests. The access check returns `no_provider`
when no connection can be used or repaired and neither provider can offer
meeting creation. If Google lacks approval for `calendar.write`, an existing
Microsoft account keeps its own remedy. Otherwise, only available Outlook
sign-in can help. With no such option, the dialog explains why setup is unavailable
and omits the link to Connected accounts. Creating still checks access again.

The organiser can enter the title and times while teammate addresses load.
Guests and Create and invite wait for the directory, including any local
lookup. A successful team roster is the only source for that read. Missing
addresses are named once the lookup finishes and can be entered by hand.
Guests supplied by the link stay in the form throughout.

- Finder: `findCommonFreeTime` (`@nessie/schemas` `free-time.ts`) — shared by UI "Free for all" and agent tool. Returns stretches where checkable people are inside working hours and free, plus checked, `unknown` (never counted free), and unset-hours lists. Fallback hours: reader's (UI) / asker's (agent) / any hour (neither).
- Creator: `createCalendarEvent` (`@nessie/team-admin` `calendar-meeting.ts`) → `POST /api/v1/comms/calendar/meetings` (`team-calendar-meetings.ts`) and agent `calendar_event_create`. Writes **organiser's own calendar only** (Google/MS sends invites). Guests via `useTeamGuestAddresses` (deduped, organiser excluded).
- Errors: `409 CALENDAR_NOT_WRITABLE` with `details.reason`: `not_connected | needs_permission | needs_reauthorization | ambiguous`; `502 CALENDAR_UNAVAILABLE` (never retried — meeting may exist).

## Help on the page

`TeamCalendarHelpRail` (`HelpRail`) renders `teamCalendar.help` strings matching nessie.works People guide ("See who is free and schedule a meeting"). `admin/test/team-calendar-help.test.ts` enforces exact parity in all languages.

## Tools for programs: the page (WebMCP) and the server (MCP)

- **WebMCP** (`team-calendar-site-agent.ts`, `useSiteAgentCapabilities`): `calendar_inspect` (reads grid, hours, time off, linked meetings, Nessie calendars, Free for all), `calendar_show` (view/day/people/length/calendar in one URL update), `calendar_open_free_time` (opens meeting dialog on slot). Uses ephemeral inspection refs (never ids); invalidated on view change; sends nothing.
- **MCP:** scopes `calendar_read` / `calendar_write`, `nessie_calendar_*` tools via `api/src/services/team-calendar.ts` ([paired agents](paired-agents.md#calendar)).

## An agent reading the week

`calendar_events_list` with `scope: "team"` (`worker/src/run/pa-tools/team-week-read.ts`) calls `readTeamCalendarWeek` with `resolveActingMember` live role, run team, and `projectTaskVisibilityFor`.

- Grant: PA holds it; ordinary agents need `calendar_read` ([Nessie recruits](nessie-recruits.md#access)) or Access switch.
- Args: `timeMin`/`timeMax` (default coming wk, ≤42 d), `people` (roster user ids), `freeMinutes` (adds `freeTime` using asker's fallback hours); refuses `calendarId` and `query`.
- Run with no acting person reads nothing.
- Disclosure stamps: `user` (own events/calendar), `team` (teammate data, projectless tickets, team calendar), `project` (project tickets/calendar; org owner/admin exempt on titles/notes) — see [disclosure boundaries](disclosure-boundaries.md#a-teammates-calendar-shown-by-its-owners-choice).
- Writes (`calendar_event_create`, `_update`, `_cancel`): own calendar only; ask first when notifying guests.

Pinned by `worker/test/team-week-tool-db.test.ts`. Gates: [family calendar](../testing/focused-gates/family-calendar.md).
