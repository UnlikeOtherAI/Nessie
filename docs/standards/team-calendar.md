# A team's calendar: what each person shows, and the one read that shows it

Authoritative standard for calendar visibility, working hours, time off, the
team's week and a meeting for a group. A work team draws the week as
**Calendar › Team**, under Calendars in the Clients sidebar; a family draws it as its Calendar. It
is a capability of every team
([family build contract](../plans/2026-11-17-family-teams/build.md)).

## The choice is the owner's, and only the owner's

- **One setting, at the personal level.** `calendar.teamVisibility`
  (`CALENDAR_VISIBILITY_SETTING_KEY`, `@nessie/schemas`
  `team-calendar.ts`): `guests`, `everything`, `busy` or `nothing`. No row
  means `busy` (`DEFAULT_CALENDAR_VISIBILITY`).
- **`guests` is a level of its own.** It shows what `everything` shows and who
  each event is with. A person who chose `everything` before it existed shows
  nobody's name until they choose `guests` themselves.
- **Nobody can widen it for them.** It lives in the one settings cascade
  ([scoped settings](scoped-settings.md)) as a person-scope row, and only
  there: `writeScopedSetting` throws `PERSONAL_SETTING` for an organisation or
  team row or a lock, and `INVALID_SETTING_VALUE` for anything but the four;
  `PUT /api/v1/workflows/settings/scoped/calendar.teamVisibility` answers 400
  `SETTING_PERSONAL_ONLY` or `VALIDATION_ERROR` before it reads anything. The
  reader, `readCalendarVisibilities` (`@nessie/team-admin`), reads the
  person-scope rows alone, so even a row written around the guard is ignored.
- **It fails closed.** A row whose value does not parse reads as `nothing`
  (`parseCalendarVisibility`); a person the read cannot find a choice for is
  shown nothing.
- **It is per organisation.** A person-scope row carries its organisation, not
  a team, so one choice covers every team of that organisation. A family is an
  organisation with one team, so for a family it is the family's.
- **Doorways.** Work: the reader's own panel on the Calendar page
  (`OwnCalendarPanel`) and Settings › Connected accounts › Email
  (`CalendarSharingPanel`, which links to the Calendar). Family: Calendar ›
  "What the family sees of your calendar", Me and Setup. All draw the one
  `CalendarVisibilityChoice`
  (`admin/src/components/features/calendar-sharing/`); it saves when pressed.

## Working hours and time off

Two more personal-only settings, written by the person for their team, so
both are shown **whatever the person shows of their calendar**, a hidden
calendar included. The Calendar says so beside the choice. Each follows the
rules above: only the person writes it, only their person-scope row is read
(`readWorkingHours`, `readTimeOff`, `@nessie/team-admin`
`person-availability.ts`), and a row that does not parse is no value.

| Setting | Key | Value |
| --- | --- | --- |
| Working hours | `person.workingHours` (`working-hours.ts`) | for each weekday, a start and a later end, or null for a day not worked; at least one day works. The hours are in the person's own time zone (`clock.timeZone`), held once beside them ([person settings](person-settings.md#time-zone)); `readWorkingHours` joins the two |
| Time off | `person.timeOff` (`time-off.ts`) | up to 50 stretches, each an id, a start and a later end at most 366 days apart |

- **Hours are set for the person, not asked.** The first time a person opens
  the Calendar page with no row, `WorkingHoursEditor` saves Monday to Friday,
  09:00 to 17:00 and says so in one line; every change after that saves as it
  is made. The hours are in the person's time zone, which the admin already
  took from their device; the zone select beside them changes that zone, the
  same setting Settings › Profile shows. A person who never opened the page
  has no hours: their lane is not shaded and the finder says so
  (`hoursNotSet`).
- **Time off carries no reason.** The team sees "Away" and nothing else. It is
  Nessie's own data, so it works for a person with no calendar and for a
  calendar that can only be read. The id names a stretch in its owner's list
  and is given to its owner alone. Adding one drops stretches that ended more
  than a week ago (`withTimeOffAdded`).
- **Out of office at the provider is away too.** A Google out-of-office event
  and a Microsoft event shown as "away" carry `away: true`, on a busy block as
  well: being away is what its owner meant others to know. A Google
  working-location marker is not an event and is left out.
- **The clock.** `workingIntervals` turns hours into instants in the person's
  zone, across clock changes, with no module state. A person whose clock
  differs from the reader's is drawn in the reader's time and says where they
  are ("London, 1 h behind").

## The team's week: `GET /api/v1/comms/calendar/team-week?from&to&people`

`registerTeamCalendarRoutes` (`api/src/routes/team-calendar.ts`) and
`readTeamCalendarWeek` (`packages/team-admin/src/team-calendar-week.ts`, so the
worker calls the same read; [below](#an-agent-reading-the-week)). `from` and
`to` are instants, at most 42 days apart (`TeamCalendarQuerySchema`). The
answer (`TeamCalendarWeekSchema`) is the selected team's people and its dated
tickets. Each person carries the colour they chose (`colour`, null for none),
read from their own row whatever they show of their calendar
([person settings](person-settings.md)), their working hours and their time
off in the range.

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
2. **`people` narrows, never widens.** User ids, comma-separated, at most 100;
   anything else is `400` before a calendar is read. Only the named people's
   calendars are read, and a name outside the roster selects nobody. `roster`
   still names everybody (id, name, colour and nothing of their calendar), the
   reader first, so the page can offer them.
3. **The owner's choice decides, read now** (`shownEvents`,
   `team-calendar-events.ts`). For each person:
   - the reader's own row: their whole week, with guests, and their own
     accounts (`connections`, with `needs_permission` or
     `needs_reauthorization` so the page can offer the next step);
   - `guests`: title, time, place and who each event is with, by address,
     the owner's own left out, at most 20 with a count of the rest;
   - `everything`: title, time and place;
   - `busy`: start, end and all-day only, for time the owner is busy; ids are
     positions, not provider ids;
   - `nothing`: `calendar: 'hidden'` and no events, and the provider is not
     asked.

   An event the owner marked private at the provider (Google `visibility`,
   Microsoft `sensitivity`) is a busy block at every level but the owner's
   own.
4. **Free time is never a block.** A block says "busy" and nothing else, so
   time the owner marked free is left out wherever only a block would show
   (under `busy`, and for a private event). Where the event itself is shown it
   carries `free: true`, so no page counts it as busy.
5. **Unknown is never empty.** A calendar that cannot be read (provider
   error, a credential that needs signing in again, a range larger than one
   read returns) makes that person's week `unavailable` with no events; one
   failing account of two makes the whole person `unavailable`, because a
   partial week shows its gaps as free time. Only the cause's error name is
   logged. What is planned for that person in Nessie is still on their row
   ([in the team's week](nessie-calendars.md#in-the-teams-week)); the row stays
   unknown beside it.
6. **What a teammate learns of a missing calendar.** A Microsoft account
   connected for mail only is `needs_permission` to its owner and
   `not_connected` to everyone else. A teammate never sees another person's
   accounts.
7. **Nothing from a provider is stored.** Each answer is read with the
   member's own connection, through the one credential coordinator
   (`loadCommsSyncCredential`), and sent `cache-control: private, no-store`.
   There is no server cache, so a changed choice applies to the next read.
8. **Dated tickets.** Tickets with a `dueDate` in the range, not archived or
   cancelled, through the reader's own ticket visibility
   (`projectTaskVisibilityWhere`). The family's "Add to the family calendar"
   creates one through `POST /api/v1/tasks`.

A connection that stops working is its owner's to fix. Their own row and the
accounts list say so (`needs_reauthorization` is set by the coordinator when
a refresh is refused); teammates see only `unavailable`. No bell alert exists
for a personal comms connection yet; adding one is a capability-health change
([capability health alerts](capability-health-alerts.md)), not part of this
read.

Disclosure: this read is the exception named in
[disclosure boundaries](disclosure-boundaries.md#a-teammates-calendar-shown-by-its-owners-choice).

## The Calendar page

The **Team** tab of the work team's Calendar (`/calendar?tab=team`,
`TeamCalendarView`, `admin/src/components/features/team-calendar/`): who is free, one row per
person with time across. The tabs beside it, the reader's own days, the team's
shifts and what they are planned with, are in
[calendars kept in Nessie](nessie-calendars.md#on-the-page). The Calendar is a page
of the Clients section, listed in its sidebar under Calendars, immediately above
Outbox.

- **Not a rail section.** The native apps accept only the section ids they
  know, so a new rail section would need a native release.
- **Address.** The Calendar opens at `/calendar`. The surface registry
  assigns it to Clients so the shell shows the Clients sidebar, as it does
  for `/mail`.

- **Day, week and month.** A day shows its hours (07:00 to 20:00, widened to the hour
  by any event outside them); a week shows seven days, each at the same
  hours; a month says for each day who is away, on a shift or busy. `view`, `day`,
  `people`, `length` and `calendar` live in the address, so a link reopens the
  same view. A name opens that person's week.
- **What a lane draws** (`availability.ts`, pure and unit-tested): a busy
  block in the person's colour, titled where its owner shows what it is; time
  marked free, outlined; away and time outside working hours, hatched; and for
  a calendar that is not shown, the reason in words ("No calendar connected",
  "Calendar can't be read right now", "Shows the team nothing of their
  calendar") with "Not counted as free". Where such a row has shifts or other
  events kept in Nessie, they are drawn inside a dashed edge and the reason
  moves under the name. Under each name, while today is on screen: away, busy,
  not working or free, and until when. The details of anything kept in Nessie
  open its own page.
- **Density.** A row is 38px, an event's text 11px, so a team of thirty fits
  a screen. What a block cannot hold is on its card.
- **On a phone** a day is too wide for the screen, so the lanes keep a
  readable width (an hour is 56px, a day of the week 196px) and scroll
  sideways together under names that stay at the left edge. They open on the
  hour before now, or on the working morning of another day. The reason an
  unknown lane is empty stays in view, the toolbar sits in even rows, and the
  page itself never scrolls sideways. In the day view the week is a strip of
  seven days above the lanes: the day on screen is filled, today is in the
  accent colour, and any other day is one tap away.
- **Colours** follow the whole roster (`personColours` with the full palette),
  so a person keeps theirs whoever is filtered out.
- **One implementation.** Days and colours (`days.ts`), the reader's own
  calendar steps (`useOwnCalendar`) and the sharing choice are shared with the
  family's Calendar, which keeps its own seven-column frame.
- **The menu's Calendars section** (`calendarsMenuGroup` in
  `admin/src/layouts/admin-shell/clients-menu/calendars-menu-group.ts`): **Your days**, **Team** and **Shifts** open the page's tabs; below them are the
  reader's own provider accounts and each calendar kept in Nessie they may
  read, from one read (`GET /api/v1/comms/calendars`, `useCalendarDirectory`). Nobody
  else's account is ever listed. An account's row opens the reader's own week
  (`?tab=team&account=<id>&view=week&people=<reader>`): a person has one calendar
  account the week reads, so their own week is that account's calendar, and an
  account that needs the calendar allowed or a new sign-in says so under Your
  calendar there. A calendar's row narrows the page to it, a week at a time
  (`?tab=team&calendar=<id>&view=week`): its own lane, the people its events on screen
  name, and no Free for all, which is the whole team's question. The line above
  the grid names what the page is narrowed to and has Show all calendars. The
  section starts collapsed and remembers the reader's choice on the device.
- **Doorways.** The Clients sidebar › Calendars › Team; Settings › Connected accounts
  › Email › "Open the team's calendar"; and any address
  `/calendar?schedule=1&guest=<address>`, which opens Schedule a meeting once
  with that guest.

## Calendars kept in Nessie

A person with no provider calendar, the team's holidays, a rota, a project's
dates: these are kept on calendars in Nessie and read by this same week. Who
reads and changes them, what a person's own says about their time, and what
they add to each row are in [calendars kept in Nessie](nessie-calendars.md).
The week answers with `calendars` (the ones the reader may read, with their
events) beside `people`.

## One meeting, several people

A meeting has one copy on each guest's calendar, so one meeting is a block on
several rows.

- **A declined meeting is not the person's time.** Google keeps it on the
  calendar with the owner's own reply `declined`; Microsoft with
  `responseStatus.response: declined`. `shownEvents` leaves it out at every
  level, the owner's own included, so it is never drawn and never counted as
  busy. An invitation not yet answered is still time held.
- **A person's two copies are one.** The same meeting on two of a person's
  accounts is shown once (the copy not declined, when one is).
- **Rows are told when they hold the same meeting.** Each provider names a
  meeting the same on every copy (`iCalUID` at Google, `iCalUId` at
  Microsoft); with the start, that names one occurrence. `linkSharedMeetings`
  (`team-calendar-events.ts`) gives the events of one meeting the same
  `meeting` value in an answer (`m1`, `m2`, …). The provider's own name never
  leaves the server.
- **The link shows nothing new.** Only an event shown with its title is
  linked, and only to another person's event shown with its title: the two
  rows already show the same title at the same time. A busy block is never
  linked, because that would give it the title its owner withheld and would
  tell who the other row's owner is meeting where that owner shows no guests.
- **On the page**, pointing at or opening a linked block outlines every row's
  block of that meeting, and its details say who else on screen is in it
  ("Also in this meeting: …"). A guest whose address is a teammate's in the
  directory the reader already sees is shown by name; any other guest stays an
  address.
- **Free time is unchanged.** Each person's busy time is their own, so a
  shared meeting takes that hour from each person in it and from nobody else.

## What an event says of itself

Where an event is shown with its title it also says, from the provider:

- **`online`** when it has a video link (Google Meet, a Teams link) or its
  place is a link. An event with a place and no link is in person.
- **`guestReplies`**, with `guests` and only then: what each guest answered
  (`accepted`, `declined`, `tentative`, `pending`), in the same order. Who is
  in a meeting and what they answered is one level of sharing, the fourth.
- **`people`** or **`everyone`** for an event of a calendar kept in Nessie:
  the teammates it takes time from. Nothing was sent, so nobody answered.

A busy block carries none of these: the time, and nothing else.

The page draws them on **an event's card** (`EventCard`): its title, online or
in person, when and where, a small picture for each teammate in it (an initial
for a guest from outside), and how many answered what. Pointing at a block or
reaching it by keyboard shows the short card (`.tcal-hover`, which takes no
clicks); pressing it opens the same card in full, each person on a line with
their answer, and Edit where the reader may change the event.

## A meeting for a group

- **One function finds the time.** `findCommonFreeTime` (`@nessie/schemas`
  `free-time.ts`) takes the week as the reader may see it, a length and a
  range, and returns the stretches when everyone who can be checked is inside
  their working hours with nothing on, plus who was checked, who is `unknown`
  and whose hours are not set. The page's first row ("Free for all") and the
  agents' read both call it.
- **Not knowing is never free.** A person whose calendar is hidden, unreadable
  or not connected is left out of the answer and named, never counted. With
  nobody to check there is no free time to offer.
- **Whose hours.** A person's own; for somebody who set none, the fallback the
  caller gives (the reader's own hours on the page, the asker's for an agent);
  with neither, any hour.
- **One function creates the event.** `createCalendarEvent`
  (`@nessie/team-admin` `calendar-meeting.ts`) puts one event on a person's
  own calendar, Google or Microsoft. `POST /api/v1/comms/calendar/meetings`
  (`team-calendar-meetings.ts`, the page's Schedule a meeting) and the
  agents' `calendar_event_create` both call it. The provider sends the
  invitations; each guest answers in their own calendar. **Nobody else's
  calendar is ever written.**
- **Guests are addresses the organiser reads first.** The dialog fills in the
  teammates on screen by the addresses the directory already shows the reader
  (`useTeamGuestAddresses`), names anybody it has no address for, and takes
  any other address. The server invites what it is given, each once, never the
  organiser's own account.
- **The organiser's calendar must take changes.** Otherwise the route answers
  `409 CALENDAR_NOT_WRITABLE` with the remedy as `details.reason`
  (`not_connected`, `needs_permission`, `needs_reauthorization`, `ambiguous`)
  and the dialog offers Connected accounts. A provider failure is `502
  CALENDAR_UNAVAILABLE` and is never retried: the meeting may exist.

## Help on the page

The Calendar's Help rail (`TeamCalendarHelpRail`, the standard `HelpRail`)
carries the words of its guide on nessie.works, the People guide's "See who is
free and schedule a meeting": what the page shows, who sees what, the five
steps, what is never counted as free, and what agents see, then a link to the
guide. The words are kept in the `teamCalendar` catalogue under `help`, and
`admin/test/team-calendar-help.test.ts` holds them equal to the website's in
every language the app speaks, so the page and the website cannot drift apart.

## Tools for programs: the page (WebMCP) and the server (MCP)

Everything a person does on the Calendar, a program can do by the same
functions.

- **On the page (WebMCP).** While the Calendar is on screen it publishes three
  page tools (`team-calendar-site-agent.ts`, through
  `useSiteAgentCapabilities`): `calendar_inspect` reads what the grid draws
  (the view, each row as far as its person shows the team, working hours, time
  off, linked meetings, the calendars kept in Nessie, and the times in Free for
  all); `calendar_show` chooses the view, the day, the people, the meeting
  length and the one calendar the page is narrowed to (or all of them again)
  in one change of the address; `calendar_open_free_time` opens the meeting
  dialog on a free time, as pressing its green block does. People, calendars
  and times are named by references an inspection mints, never by an id, and
  a reference ends when the page shows something else. The tools send nothing: the meeting is
  created by the dialog's own button, and working hours, time off and sharing
  are ordinary form controls the generic page tools already operate.
- **Through the server (MCP).** A paired program holds `calendar_read` and
  `calendar_write` and calls the `nessie_calendar_*` tools, each of which
  calls the page's own function (`api/src/services/team-calendar.ts`) as the
  person who approved it: [paired agents](paired-agents.md#calendar).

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
- It takes `timeMin` and `timeMax` (the coming week when absent, at most
  42 days), `people` (user ids from the answer's roster) and `freeMinutes`;
  `calendarId` and `query` are refused with it.
- `freeMinutes` adds `freeTime` to the answer: `findCommonFreeTime` over the
  people read, with the asker's own hours as the fallback. People in
  `unknown` could not be checked and are never free.
- A run with no person behind it has no reader, so it reads nothing.
- The answer is stamped `user` (the person's own events and calendar),
  `team` (what teammates show the team, projectless tickets and the team's
  calendar) and `project` (a project's tickets and its calendar, whose
  events carry their titles and notes, except for an organisation owner or
  admin), so a reply
  in a room reaches only people who could read what it drew on
  ([disclosure boundaries](disclosure-boundaries.md#a-teammates-calendar-shown-by-its-owners-choice)).
- Changing an entry stays on the person's own calendar
  (`calendar_event_create`, `_update`, `_cancel`, each asking first when it
  notifies guests); another person's calendar is never written.

Pinned by `worker/test/team-week-tool-db.test.ts`: the tool's answer equals
the page's for the same person, busy is a time only, nothing shown is nothing
read, a private event is busy, another team is absent, and a project
calendar in the answer stamps its project.

Gates: [family calendar](../testing/focused-gates/family-calendar.md).
