# Calendar: my day, my week and month, the team, and shifts

Build contract for one change that turns the Calendar from "who is free" into
the place a person runs their day and a team plans its work. It extends
[the team calendar](../../standards/team-calendar.md) and
[calendars kept in Nessie](../../standards/nessie-calendars.md); those two files
stay the authority for what they already say.

## Who it is for, and what each of them does here

| Person | What they come to do | Where |
| --- | --- | --- |
| Anybody | See today whole: meetings, shifts, journeys, tickets due; put tickets into free time; know when the day is full | Calendar › **Mine**, Day |
| Anybody | Plan the week or month, move things by dragging, look back | **Mine**, Week / Month / List |
| Anybody | Find when people are free, see who is away this month, schedule a meeting | **Team** |
| A planner (dispatcher, office, shift lead) | Put crews on projects, places and shifts, with journeys and vehicles; see gaps and clashes; publish; copy a week | **Shifts** |
| An installer in a van, on a phone | Next shift, where, how to get there, who with, what to bring; confirm, start, finish; say they can't | **Mine** and the shift's page |
| Somebody standing in a project, ticket, customer, place or crew | What is planned for this | Related groups and the detail pages |

## One idea: these are kinds of one event

A shift, a journey and a planned piece of work are not new things beside the
calendar. They are **kinds** of the event a Nessie calendar already keeps
(`NessieCalendarEvent.kind`), so the team's week, Free for all, sharing,
agents, paired programs and the apps know about them without a second read.

| Kind | What it is | Where it lives |
| --- | --- | --- |
| `event` | What exists today: a holiday, a launch, a meeting nobody was invited to | Any calendar |
| `shift` | Work at a time: project, ticket, customer, place, crew, people, lead, how many are needed, break, vehicles and equipment | The team's Schedule calendar, or a project's |
| `journey` | Travel that takes people's time: from, to, who drives, in what, how far | Beside its shift, or on its own |
| `block` | A person's own time set aside, usually for a ticket | The person's own calendar |

Rules that hold for all of them:

- **It takes time only from the people it names**, as today.
- **A draft takes nobody's time.** `draft` is seen only by people who may
  change the calendar, only on Shifts, marked as a draft. It is on nobody's
  row, in nobody's Free for all or bell until it is published.
- **A person named on a published event may read that event**, whatever
  calendar it is on. (Before: a project shift was "busy" to the installer on it.)
- **Links never widen access.** A project, ticket or customer is named to a
  reader only when they can open it. Otherwise the link is left out.
- **A journey attached to a shift follows it.** Move the shift, change its
  people or remove it, and its `there` and `back` journeys go with it.

## Storage

`NessieCalendar` gains `schedule` (the team's one Schedule calendar, made on the
first shift), `keepsTime` (false on a personal calendar made only to hold
planned work: it never makes an unconnected person look free) and
`plannersOnly` + `plannerUserIds`.

`NessieCalendarEvent` gains `kind`, `draft`, `projectId`, `taskId`,
`clientReference`, `placeId`, `fromPlaceId`, `fromLocation`, `crewId`,
`leadUserId`, `headcount`, `breakMinutes`, `bookableIds`, `shiftId`, `leg`,
`distanceKm`, `seriesId`, `seriesDay`, `repeat`, `publishedAt`, `updatedByUserId`.

New tables, all in one team and never read from another:
`nessie_calendar_crews`, `nessie_calendar_places`, `nessie_calendar_bookables`
and `nessie_calendar_event_answers` (a person's answer, start and finish).

## Who may plan

A team calendar is changed by every member, as today. Its people can narrow
that: **Only planners change it** names the planners (whoever turns it on is
one). Organisation owners and admins may always change it. Crews, places,
vehicles and equipment are changed by whoever may change the Schedule calendar.
Answering, starting, finishing and taking an open place are the named (or
free) person's own acts and need no planning right.

## Wire

Schemas: `packages/schemas/src/nessie-calendar.ts` (events),
`calendar-schedule.ts` (crews, places, bookables, the schedule read, publish,
copy), `calendar-repeat.ts` (occurrences), `schedule-checks.ts` (clashes and
hours). Services: `packages/team-admin/src/nessie-calendar-*.ts`.

| Route (under `/api/v1/comms`) | Does |
| --- | --- |
| `GET /calendar/team-week` | As today, up to 42 days, with each event's kind and links |
| `GET /calendar/schedule?from&to` | The shifts read: no provider is asked. Roster with hours and time off, calendars with events, crews, places, bookables, last journey times, `checks`, `canPlan` |
| `GET /calendars/events/:id` | One event whole: links by name, answers, journeys, checks, who made and changed it |
| `POST /calendars/:id/events` | `:id` may be `schedule` or `mine`: made on first use |
| `PATCH /calendars/events/:id` | Part of an event. `scope`: `one`, `following`, `all`. What is absent stays |
| `PUT /calendars/events/:id` | Whole event, as today; a new field that is absent stays |
| `DELETE /calendars/events/:id?scope=` | |
| `POST /calendars/events/:id/answer` | `accepted` or `declined` with a note, for the person themself |
| `POST /calendars/events/:id/progress` | `started`, `finished` or `reset`, for the person themself |
| `POST /calendars/events/:id/take` | Join a published shift that still needs people |
| `POST /calendar/schedule/publish` | Publish drafts in a range or by id; each named person hears once |
| `POST /calendar/schedule/copy` | A range's shifts and journeys as drafts on another start day |
| `GET/POST/PATCH/DELETE /calendar/crews`, `/places`, `/bookables` | |
| `GET /calendar/linked?project|task|place|crew|bookable|record&direction&cursor` | What is planned for one thing |

`checks` are worked out by one pure function, `scheduleChecks`, from facts
only: `double_booked`, `away`, `busy`, `outside_hours`, `short`, `declined`,
`no_journey`, `late_journey`, `rest`, `bookable_taken`, `seats`. A check warns; it never
refuses a save.

## Screens

One page, `/calendar`, four tabs (`tab`): **Mine**, **Team**, **Shifts**,
**Set up**. The span (`view`) is `day`, `week`, `month` or `list`; `day` is the
date. Addresses from before keep working: one that names `people`, `calendar`,
`account`, `length` or `schedule` and no tab opens Team.

- **Mine.** Day: one column of time with all-day items above, overlapping
  things side by side, hours outside the working day shaded, the now line; and
  **To plan** beside it: the reader's open tickets (overdue, today, this week,
  later, no date), dragged or placed by one press into the next free gap. A line above says
  how much is planned and how much is free. Week: the same column seven times.
  Month: six weeks of days. List: what is ahead, by day. Drag to move, drag the
  edge to change the length, press an empty time to add.
- **Team.** The grid that exists, for a day or a week, and a month that shows
  who is away, on shift or busy each day.
- **Shifts.** Rows by person, crew, project or place; days across. The first row
  holds shifts that still need people. A card says when, what, where, who
  confirmed and what clashes; journeys hang before and after it. Drag a card to
  another day or row. Press an empty cell to add one. Planned hours stand beside
  each name. "Publish 6 shifts" is there only while drafts are. Day shows the
  hours to scale, journeys included.
- **Set up.** The reader's own calendar (accounts, what the team sees, working hours,
  time off), the calendars, and the lists of crews, places and
  vehicles and equipment.
- **Detail pages.** `/calendar/events/:id`, `/calendar/crews/:id`,
  `/calendar/places/:id`, `/calendar/bookables/:id`, each with Back, each naming and opening
  everything it is linked to, each listing what is planned for it.
- **Phones** (390 px): Mine is a day strip over one column; week is a list by day;
  month is dots over the chosen day's list. Shifts is a day strip over that day's shifts as
  cards. The shift page leads with when, where, directions and the two answers.

## Doorways

Clients sidebar › Calendars (My calendar, Team, Shifts, then accounts and
calendars); a project's Overview, a ticket and a customer's record (Related
group **In the calendar**); the bell (`calendar_shift`); Settings › Connected accounts as today.

## Bell

`calendar_shift`: shifts were published for you (once per publish, however
many), one of yours changed its time, place or was removed, or somebody
declined one you planned. Nothing is sent for a draft, or to the person who
did it.

## Programs

- **MCP** (`calendar_read`, `calendar_write`): `nessie_calendar_schedule_get`,
  `nessie_calendar_event_get`, `nessie_calendar_event_write` with the new
  fields and scopes, `nessie_calendar_schedule_write` (publish, copy),
  `nessie_calendar_resource_write` (crews, places, bookables),
  `nessie_calendar_answer`.
- **WebMCP**: `calendar_inspect` and `calendar_show` cover every tab and span;
  `calendar_open_event` opens one thing by its reference.
- **Nessie's agents** read shifts through the team's week, stamped by project
  where a link names one.

## Not in this change

Route planning on a map and live vehicle positions, pay rates, approval of
time off, swapping a shift person to person (decline, then somebody takes the
open place), invitations by email with replies read back, and a subscribe link
for another calendar app: it would be read with no session, so on a team bound
to UnlikeOtherAI it needs a stored credential of its own that ends with the
person's membership.
