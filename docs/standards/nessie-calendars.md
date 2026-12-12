# Calendars kept in Nessie

A calendar whose events are stored in Nessie, for what is on nobody's Google or
Outlook calendar: a person with no provider calendar, the team's holidays, a
rota, a room, a project's dates. It is read by the same week as provider
calendars ([the team calendar](team-calendar.md)), so the Calendar page, each
person's sharing choice, Free for all, the paired-agent tools and the page
tools work with it unchanged.

A provider's events are still never stored. These events are Nessie's own data,
as a person's working hours and time off already are.

## One kind of calendar, one owner each

`NessieCalendar` (`nessie_calendars`) lives in exactly one team and is never
read from another. Its owner decides who reads and who changes it, by the rule
that owner already has (`packages/team-admin/src/nessie-calendars.ts`):

| Owner | Who reads it | Who changes it |
| --- | --- | --- |
| A person | That person. Teammates see its events only through the week, as far as the person shows their calendar | That person |
| The team | Every member of the team | Any member of the team |
| A project | People who can open the project | People who can change it (`canModifyProject`, the rule its boards use) |

- **Whoever reads one of these calendars can change it.** Opening a project and
  changing it are the same question, a team calendar is every member's, and a
  person's is their own. So a calendar that is listed carries `canChange: true`;
  every write still asks again, live.
- **What a reader may not read is not there.** A calendar of another team, a
  person's own that is not theirs, and a project's whose project they cannot
  open all answer "not in this team" (`404`), never "forbidden".
- **A person has at most one of their own in a team** (the unique index on
  team and owner; team and project calendars have no owner and are not
  limited by it). Asking for it again returns it.
- **A team keeps at most 50** team and project calendars.
- **Removing a calendar removes its events**, and there is no way back, so the
  page asks first.

## A person's own calendar says their time is known

A person with no calendar connected is "No calendar connected" on the page and
is never counted as free. Creating their own calendar here is the person
saying this is where their time is kept:

- With no provider calendar beside it, their row is `connected` and they count
  in Free for all, on an empty day too.
- Its events go through the person's own choice (`shownEvents`): teammates see
  titles, only busy, or nothing, exactly as for a provider calendar.
- A provider calendar that is connected and cannot be read still makes the
  week unknown. A calendar kept here never papers over that.
- It is never created for anybody. A person who keeps their calendar somewhere
  Nessie cannot see would otherwise be shown as free.
- Its events name nobody: they are that person's time alone.

## An event takes time only from the people it names

`NessieCalendarEvent` (`nessie_calendar_events`):

- **`attendees`** are user ids of the team. **`everyone`** names every member,
  whoever joins later included, so a company holiday needs no list.
- **An event that names nobody takes nobody's time.** "Launch day" on the
  project's calendar marks nobody busy unless it names them.
- **`away`** says the people named are away for it (a holiday), not in a
  meeting.
- **Who is in the team is the roster's to say** when the week is read (the
  sign-in provider's, where there is one). An id that is not a member's takes
  nobody's time and shows nowhere.
- **`allDay`** is how an event is shown. `start` and `end` are instants: the
  dialog writes local midnight to the midnight after the last day.
- **Nothing is sent.** No invitation leaves Nessie for these events.

## In the team's week

`readNessieWeek` (`team-calendar-nessie.ts`) adds three things to
`readTeamCalendarWeek`, for the page, the agents' read and the paired-agent
read alike:

- **A person's own events** as events of that person's calendar, under their
  choice.
- **The team's and projects' events on each named person's row.** With its
  title where the reader may read that calendar (every member for the team's;
  people who can open the project for a project's), and as busy time with
  nothing else otherwise: the hour is taken, and that is all the reader learns.
  They are drawn only on a row whose calendar is shown; an unknown row stays
  unknown.
- **An `away` event on every named person's row as time off**, whatever that
  person shows of their calendar, as their own time off is.
- **One event on several rows is one meeting**: the rows that show its title
  carry the same `meeting` ([one meeting, several people](team-calendar.md#one-meeting-several-people)).
- **`calendars`**: the calendars the reader may read, with their events in the
  range. The page draws the team's and projects' as rows above the people.

`readTeamNessieEvents` reads the team's events in the range whole, a page of
2,000 at a time. Free time is worked out from them, so a silently dropped
event would be offered as free.

## One function each

`api/src/services/nessie-calendars.ts` holds the functions as one person in
their selected team. They are called by:

- **The page's routes**: `GET` and `POST /api/v1/comms/calendars`, `PATCH` and `DELETE
  /api/v1/comms/calendars/:id`, `POST /api/v1/comms/calendars/:id/events`, `PUT` and `DELETE
  /api/v1/comms/calendars/events/:id`.
  `GET /api/v1/comms/calendars` answers with the calendars the person may read and,
  beside them, `accounts`: their own provider accounts in this team (which
  account, and whether its calendar is `connected`, `needs_permission` or
  `needs_reauthorization`). It is the menu's Calendars list, and no provider
  is asked to answer it.
- **Paired agents** (`calendar_read` to list, `calendar_write` to change):
  `nessie_calendar_list`, `nessie_calendar_create`, `nessie_calendar_rename`,
  `nessie_calendar_remove`, `nessie_calendar_event_create`,
  `nessie_calendar_event_update`, `nessie_calendar_event_remove`. Events are
  read with `nessie_calendar_get`
  ([paired agents](paired-agents.md#calendar)).
- **The page tools**: `calendar_inspect` reads the calendars and who each
  event names, by name, and gives each calendar a reference; `calendar_show`
  takes one to narrow the page to that calendar, or null to show them all.
  Adding and changing are the page's own buttons and dialog, which the generic
  page tools operate.

Nessie's own agents read these calendars through the team's week
(`calendar_events_list` with `scope: "team"`). They cannot write them yet.

## On the page

- **Rows above the people** for the team's and the projects' calendars
  (`CalendarLanes`): the name, a plus that adds an event, and each event as a
  block. Pointing at a block shows its card, pressing it its details, and Edit
  is in the details
  ([what an event says of itself](team-calendar.md#what-an-event-says-of-itself)).
- **The event dialog** (`NessieEventDialog`): the calendar, title, time or
  whole days, place, the people it takes time from, whether they are away for
  it, and notes. People are typed and picked in the field a new message's
  recipients use (`RecipientBar`), so a team of two hundred is as easy as a
  team of five; "Everyone in the team" names them all. Removal asks first.
- **Calendars kept in Nessie**, below the grid (`CalendarsSection`): a new
  calendar for the team or for a project, a new name, removal after a
  question, and "Keep your calendar in Nessie" for a reader with no provider
  calendar.
- **The reader's own events** are on their own row; their details offer Edit.
- **In the menu**, under Calendars: each calendar the reader may read is a row
  below Overview and their accounts, and pressing it shows that calendar
  alone ([the Calendar page](team-calendar.md#the-calendar-page)). A person's
  own is listed as "Your calendar".

## Not built

- A subscribe link (`.ics`) per calendar, and invitations by email with
  replies read back. Until then these calendars are seen in Nessie only.
- Repeating events and reminders.
- Writing by Nessie's own agents.

## Checks

- `api/test/nessie-calendars-db.test.ts` (Postgres, in the
  `test:family-calendar` gate): who creates, reads and changes each kind; a
  person's own alone in their time; the week as two different readers (a
  person with a calendar here is known, a project's title only to its people,
  a holiday away on every row, one event told as one meeting); nothing across
  teams; no team, no calendars; the paired-agent tools; removal with events.
- `api/test/mcp-calendar-tools-db.test.ts`: each tool behind its scope.
- The work journey (`test:e2e:team-calendar`) keeps a calendar for Eva, then
  creates a team calendar, adds an event that names two people from its row,
  changes and removes it, and renames and removes the calendar.
