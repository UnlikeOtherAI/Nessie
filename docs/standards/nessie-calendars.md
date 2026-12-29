# Calendars kept in Nessie

A calendar whose events are stored in Nessie, for what is on nobody's Google or
Outlook calendar: a person with no provider calendar, the team's holidays, a
rota, a room, a project's dates. It is read by the same week as provider
calendars ([the team calendar](team-calendar.md)), so the Calendar page, each
person's sharing choice, Free for all, the paired-agent tools and the page
tools work with it unchanged.

It is also where a team plans its work: shifts, journeys, crews, places and
vehicles are kinds of these events and lists beside them, never a second
calendar ([shifts](#shifts-journeys-and-blocks-are-events)).

A provider's events are still never stored. These events are Nessie's own data,
as a person's working hours and time off already are.

## One kind of calendar, one owner each

`NessieCalendar` (`nessie_calendars`) lives in exactly one team and is never
read from another. Its owner decides who reads and who changes it, by the rule
that owner already has (`packages/team-admin/src/nessie-calendars.ts`):

| Owner | Who reads it | Who changes it |
| --- | --- | --- |
| A person | That person. Teammates see its events only through the week, as far as the person shows their calendar | That person |
| The team | Every member of the team | Any member of the team, or only its planners when it names them |
| A project | People who can open the project | People who can change it (`canModifyProject`, the rule its boards use) |

- **New calendar** offers active projects the reader can change. A failed
  project read can be retried with the name intact. A selected project that
  drops out of the list blocks creation until it returns or the reader
  explicitly chooses another project or the whole team. The server checks
  `canModifyProject` again on creation.
- **`canChange` says whether the reader may add to it.** A person's calendar
  is their own, and a team calendar is every member's until **Only planners change it** is on
  (`PATCH … { planners: { only, userIds } }`). Whoever turns that on is one of
  the planners, and organisation owners and admins may always change it. Every
  write asks again, live (`changeableCalendar`).
- **What a reader may not read is not there.** A calendar of another team, a
  person's own that is not theirs, and a project's whose project they cannot
  open all answer "not in this team" (`404`), never "forbidden".
- **A person has at most one of their own in a team** (the unique index on
  team and owner; team and project calendars have no owner and are not
  limited by it). Asking for it again returns it.
- **A team keeps at most 50** team and project calendars.
- **Removing a calendar removes its events**, and there is no way back, so the
  page asks first. Whoever still had a shift on it hears that it is gone.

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
- Under **Set up** → **Calendars**, offer **Keep your calendar in Nessie**
  only after the selected team's calendar directory confirms an empty account
  list and the reader has no personal calendar. Retry a failed account check
  in place. Shared calendars and the new calendar form stay available.
- Its events name nobody: they are that person's time alone. It cannot hold a
  shift.
- **Setting aside time does not connect anybody.** A person's own calendar made
  only to hold planned work (`keepsTime: false`) never makes an unconnected
  person look free. It keeps their time only once they choose "Keep your
  calendar in Nessie".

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
  dialog writes local midnight to the midnight after the last day. Those hours
  are what it takes of a person's time. Everybody *reads* whole days as the same
  days of their own: a start and an end are moved to the reader's nearest
  midnight where an answer arrives (`own-days.ts` on the web,
  `ClientsCalendarClock.range` on iOS, `calendarEventInterval` on Android, the
  push in the worker), so a holiday from Monday to Tuesday says so in Prague
  and in London.
- **Nothing is sent.** No invitation leaves Nessie for these events. People
  named on planned work hear of it in [the bell](#the-bell).
- **A person named on a published event may read that event**, whatever
  calendar it is on, so an installer reads the shift they are on although they
  cannot open its project.

## Shifts, journeys and blocks are events

`kind` says what an event is. Everything that reads the week, Free for all and
sharing works with all four unchanged.

| `kind` | What it is | Where it lives |
| --- | --- | --- |
| `event` | A holiday, a launch, a meeting nobody was invited to | Any calendar |
| `shift` | Work at a time: project, ticket, customer, place, crew, people, lead, how many are needed, break, vehicles and equipment | The team's Schedule calendar, or a project's |
| `journey` | Travel that takes people's time: from, to, who drives, in what, how far | Beside its shift, or on its own |
| `block` | A person's own time set aside, usually for a ticket | The person's own calendar |

- **The Schedule calendar** is the team's one calendar for shifts, made with the
  first of them. Writing to the calendar id `schedule` or `mine` finds or makes
  it (`calendarForNewEvent`).
- **A draft takes nobody's time.** It is seen only by people who may change the
  calendar, and only on Shifts, marked as a draft. It is on nobody's row, in
  nobody's Free for all and in nobody's bell until it is published. A published
  event never goes back to being a draft. When the web editor offers both
  **Save as draft** and **Publish**, Enter in the title saves a draft.
  Publication needs an explicit choice on each platform.
- **A shift's journeys follow it** (`shiftId`, `leg` `there` or `back`). Move the
  shift, change its people or remove it, and they go with it. Changing the
  journey itself changes the shift's travel. Edit the departure time and place
  on the way there, the arrival time and place on the way back, and the driver
  or distance on either leg. The shift sets the other end, title and people.
  Its link on the journey opens the shift for publishing together with both
  journeys. An independent journey keeps its own title, times, people, notes
  and publishing action. Both linked journeys are named after the shift, so
  wherever only a name is told it says which way it goes (`titleOf` on the web,
  `planTitle` in the apps, `planBlockTitle` on a block, which cuts a long name off
  at its end); the team's week carries `leg` for that. A month folds them into
  their shift (`CalendarPlan.work`, `plannedWork` in the apps).
- **A crew brings what it has.** Naming a crew without naming people brings its
  people, its lead and the vehicles it usually takes. Changing the crew changes
  its shifts still ahead.
- **A ticket brings its project.**
- **Links never widen access.** A project, ticket or customer is named only to a
  reader who can open it; anybody else is not told there is one.
- **Customer search** keeps matches from a working CRM directory when the other
  fails, including a failed scope inside a successful HTTP response. Retry
  keeps the search text. A new query clears the previous matches immediately.
  If both successful reads return no scopes, show the team's CRM setup message.
  A search with a ready scope but no matching records shows the no-match message.
  A linked customer's name comes from the CRM detail route for the exact
  provider, team, object and record.
- **Removing keeps the plan.** A shift whose crew or vehicle is removed stays. A
  removed place leaves its name and address on the event as text.

### Repeating

A repeating event is one row per occurrence, sharing `seriesId`, so every read
stays a plain range read. `calendarOccurrences` (`@nessie/schemas`
`calendar-repeat.ts`) works out the days in the calendar owner's time zone,
across clock changes, for at most 366 days and 370 events. A change or a removal says
how far it reaches: `scope` is `one`, `following` or `all`. Moving `following`
or `all` moves each by the same number of days and to the same clock time.
Each web removal confirmation starts at `one`. Dismissing it discards the choice,
and the scope stays fixed while a removal is pending. The native apps ask for
an explicit scope on each removal.
**A series lives on one calendar** (`leaveSeries`), so a change that reaches all
of it never reaches a calendar its writer cannot change: what moves to another
calendar without the rest leaves the series, one alone as a single event and
several as a series of their own.

### Answers, start and finish

A person named on a published shift accepts or declines it, with a word to the
planner, and says when they start and finish
(`nessie_calendar_event_answers`). A decline leaves them on the shift until a
planner acts. Changing the shift's time or place clears the answers of whoever
has not started. A shift that still needs people is open: a member of the team
takes the place themselves. These are the person's own acts and need no right
to plan. Nobody answers for somebody else.

## Crews, places, vehicles and equipment

`nessie_calendar_crews`, `nessie_calendar_places` and
`nessie_calendar_bookables` (a vehicle, a room or equipment) live in one team
and are never read from another. Whoever may change the Schedule calendar
changes them; every member of the team reads them. A team keeps at most 500 of each.

- **A place** keeps what somebody needs to get in: the address, and notes such
  as a gate code or where to park. **Keep this place for next time** saves the
  place before the event. If the event fails to save, the editor keeps the
  saved place selected and retries the event with its ID.
- **A bookable** may carry seats, so a full van is noticed.
- **Travel times are learnt.** The last journey between two places says how long
  it takes and how far it is, both ways, and fills in the next one
  (`readTravelTimes`). A journey on somebody else's own calendar teaches nobody
  anything. No map service is asked.

## What the plan is checked for

`scheduleChecks` (`@nessie/schemas` `schedule-checks.ts`) is one pure function
over facts, used by the page, the API and paired programs alike:

| Check | Says |
| --- | --- |
| `double_booked` | One person is on two things at once |
| `away` | They marked themselves away, or a holiday names them |
| `busy` | Their own calendar shows the reader they are busy |
| `outside_hours` | It is outside their working hours |
| `short` | Fewer people are named than it needs |
| `declined` | Somebody on it said they cannot |
| `no_journey`, `late_journey` | Two places on one day with no journey, or less time than the way last took |
| `rest` | Less than 11 hours between two working days |
| `bookable_taken` | A vehicle, room or piece of equipment is on two things at once |
| `seats` | More people travel than the vehicles carry |

**A check warns and never refuses a save**, because the planner knows what the
calendar does not. `busy` uses only what the person already shows the reader.

One clash is one thing to put right. Both of its shifts carry the check, and so
do their journeys, so each card can be marked; `markRepeatedChecks` sets
`repeats` on all but one, and a list or a count leaves those out.

## The bell

`calendar_shift` (`nessie-calendar-alerts.ts`,
[user alerts](user-alerts.md)) tells a person that shifts were published for
them (once for each publish, however many), that one of theirs changed its time or
place or was removed, and tells a planner that somebody declined. Nothing is
told for a draft, or to whoever did it.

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
  A row whose own calendar is not shown (no calendar connected, one that cannot
  be read, or a person who shows nothing) still has the titled ones, because
  the reader reads them on the team's calendar anyway: an installer with no
  calendar connected has their shifts on their row. That row stays unknown and
  is never counted as free, and time the reader may only know as busy is left
  off it.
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
  /api/v1/comms/calendars/:id`, `POST /api/v1/comms/calendars/:id/events` (`:id` may be
  `schedule` or `mine`), and on `/api/v1/comms/calendars/events/:id` `GET` (one event whole),
  `PATCH` (what is absent stays), `PUT` (the whole event) and `DELETE?scope=`, with
  `POST …/answer`, `…/progress` and `…/take`.
  `GET /api/v1/comms/calendars` answers with the calendars the person may read and,
  beside them, `accounts`: their own provider accounts in this team (which
  account, and whether its calendar is `connected`, `needs_permission` or
  `needs_reauthorization`). It is the menu's Calendars list, and no provider
  is asked to answer it.
- **The plan's routes** (`api/src/routes/calendar-schedule.ts`):
  `GET /api/v1/comms/calendar/schedule?from&to` reads what Shifts and Mine draw in one
  answer (at most 42 days, and no provider is asked), with what a warning is with outside
  those days in `against`, `POST …/schedule/try` says what a
  shift or journey would run into and saves nothing (the apps ask it while one is being
  written; the web dialog works it out itself with the same `candidateChecks`),
  `POST …/schedule/publish` and `…/schedule/copy`, `POST`, `PATCH` and `DELETE` on `…/calendar/crews`, `/places` and
  `/bookables`, and `GET …/calendar/linked`, which lists what is planned for exactly one
  project, ticket, customer, place, crew, bookable or person.
- **Paired agents** (`calendar_read`, `calendar_write`):
  `nessie_calendar_list`, `nessie_schedule_get`, `nessie_calendar_event_get` and
  `nessie_calendar_linked_get` read; `nessie_calendar_write`,
  `nessie_calendar_event_write`, `nessie_schedule_write` (publish and copy),
  `nessie_schedule_resource_write` (crews, places, bookables) and
  `nessie_calendar_shift_respond` (the person's own answer, start, finish or
  taking a place) change
  ([paired agents](paired-agents.md#calendar)).
- **The page tools** (WebMCP): `calendar_inspect` reads whatever tab is on screen
  and gives each thing on it a reference; `calendar_show` changes the tab, span,
  day and rows; `calendar_open` opens one thing, and `calendar_new` opens
  the dialog for a new one. Saving stays the page's own button, which the generic
  page tools operate.

Nessie's own agents read these calendars through the team's week
(`calendar_events_list` with `scope: "team"`), published shifts included. They
cannot write them yet.

## On the page

`/calendar` has four tabs (`tab`). The span is `view` (`day`, `week`, `month` or
`list`) and the date is `day`, so every view has an address. An address from
before the tabs, one that names `people`, `calendar`, `account`, `length`,
`schedule` or `guest` and no tab, opens Team.

On Mine and Shifts, the header starts a new item on the chosen date in Day
and Month. In Week and List it uses today if visible, otherwise the first day
shown. **New shift** on an empty plan uses the same date as the header. Adding
from a row uses the date of the chosen cell. A shift starts at 08:00 and ends at
16:00. An event starts at the next full hour today or at 09:00 on another date.
These are local times.

- **Mine**: the reader's own time. Day is one column of hours with **To plan** beside
  it: their open tickets, placed by dragging or by one press into the next free
  time. A line above says how much is planned and how much is free. Week, month and list
  show the same things further out. Pressing an empty time adds something there.
- **Team**: [the week as everybody shares it](team-calendar.md#the-calendar-page),
  by day, week or month, with the calendars kept in Nessie as rows above the
  people (`CalendarLanes`) and Free for all.
- **Shifts**: rows by person, crew, project or place (`by`), days across, and a
  first row for shifts that still need people. Work with nobody on it has a row under
  that, so no way of looking at the week leaves a shift out. A card says when, what, where, who
  confirmed and what does not work. Planned hours stand beside each person.
  On narrow web screens a weekly Shifts link opens the named day. The arrows
  step one day and the schedule, warnings and draft count cover that day.
  Dragging moves a card to another day or row. **Publish** is there only while
  there are drafts. **Copy** makes drafts in each chosen week in order. Each
  week commits independently. Web, iOS and Android show the confirmed count
  beside each completed week and lock it for the rest of the dialog. On
  failure, check the named week for drafts before selecting it again. Only
  weeks the app has yet to try stay selected.
- **Set up** (`part`): the reader's own calendar and sharing, the calendars, and
  the lists of crews, places, and vehicles and equipment.

**Everything has its own page**: `/calendar/events/:id`, `/calendar/crews/:id`,
`/calendar/places/:id` and `/calendar/bookables/:id`. Each opens everything it is
linked to and lists what is planned for it. Settings of a crew, place or bookable save by themselves.

**Doorways**: the Clients sidebar › Calendars, a project's Overview, a ticket, a
customer's record, a person's page and the bell. `PlannedEvents` is the one list
they all show.

**On a phone** the day is a strip of days over one column, the month is a grid of
dots over the chosen day, and Shifts is that day's shifts as cards.

### In the iPhone, iPad and Android apps

The same four tabs, four spans and pages, built from the mobile design system
(`ios/Calendar`, `android/…/calendar`; `CalendarPlanDays` holds the rules for which
days and hours are drawn):

- **The dates** (`PlanDates`) are one row on every tab: back, what is shown with the
  device's own date picker, on. **Today** is offered only while today is elsewhere.
- **Day** has the week as a strip to choose another day from (`NessieDayGrid`), then
  the hours of that day, then everything on it as rows.
- **Week** on Shifts has a line for each person, crew, project, place or vehicle across
  the seven days (`ShiftRoster`), then the same things as rows. A line's name opens what
  it stands for. A tablet draws the seven days as a board, each block taking its day whole
  and saying what it is and when (`PlanAxis.cells`); a phone's days are too narrow for
  words, so there a block is a bar at its hours. On Mine a tablet draws a line of hours for each day; a phone has the
  strip of days instead, each opening, and goes straight to the rows.
- **Month** is a grid of whole weeks. A phone marks a day with dots, a tablet names
  what is on it. The chosen day is listed under it.
- **List** is the next 28 days, those that have something.
- The editor asks `POST …/schedule/try` half a second after the last change, and adds
  clashes with people's own connected calendars from the team's week. What it finds
  is a warning in the sheet, right under who it is for; saving is never held back by it.
  On an event's own page a warning opens the event it clashes with.

Moving a card is done in its editor: the apps have no dragging.

## Not built

- A subscribe link (`.ics`) per calendar, and invitations by email with
  replies read back. Until then these calendars are seen in Nessie only.
- Reminders before an event.
- Routes on a map and where a vehicle is now, pay rates, approval of time off,
  and swapping a shift person to person (one declines, another takes the place).
- Writing by Nessie's own agents.

## Checks

- `api/test/nessie-calendars-db.test.ts` (Postgres, in the
  `test:family-calendar` gate): who creates, reads and changes each kind; a
  person's own alone in their time; the week as two different readers (a
  person with a calendar here is known, a project's title only to its people,
  a holiday away on every row, one event told as one meeting); nothing across
  teams; no team, no calendars; the paired-agent tools; removal with events.
- `api/test/calendar-schedule-db.test.ts` (Postgres, the same gate): drafts and
  publishing, answers and taking a place, journeys that follow their shift,
  crews that change what is ahead, series by scope, copying a week, planners,
  links a reader may not open, and nothing across teams.
- `api/test/calendar-reach-db.test.ts` (Postgres, the same gate): a series moved
  to another calendar, a removed calendar told to whoever had a shift on it,
  guests told nothing, and what stays with a personal calendar's owner.
- `packages/schemas/src/__tests__/calendar-schedule.test.ts`: occurrences across
  clock changes and every check. `admin/test/calendar-plan.test.ts` and
  `calendar-shifts.test.ts`: what the page draws, and `calendar-plan-site-agent.test.ts`: its page tools.
- `node mobile/test/calendar-native/run.mjs` (Swift, Xcode only) and
  `CalendarPlanTest.kt` (`:device:testDebugUnitTest`): the apps' rules.
- `api/test/mcp-calendar-tools-db.test.ts`: each tool behind its scope.
- The work journey (`test:e2e:team-calendar`) keeps a calendar for Eva, then
  creates a team calendar, adds an event that names two people from its row,
  changes and removes it, and renames and removes the calendar.
