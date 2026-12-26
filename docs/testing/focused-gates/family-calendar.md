# The team's calendar: the family Calendar, the work Calendar page, visibility and the Microsoft calendar

What [the team calendar](../../standards/team-calendar.md) and
[Microsoft calendar](../../standards/microsoft-calendar.md) promise, checked.
From the repository root, with `DATABASE_URL` exported for a migrated
database and `TZ=UTC`:

```sh
pnpm exec turbo run test:family-calendar --concurrency=1 \
  --filter=@nessie/schemas --filter=@nessie/comms-google --filter=@nessie/comms-microsoft \
  --filter=@nessie/team-admin --filter=@nessie/api --filter=@nessie/admin
pnpm lint:translations && pnpm lint:navigation-surfaces
pnpm exec turbo run test:family-shell --filter=@nessie/admin
```

- `@nessie/schemas`: the Microsoft catalog fails closed (bare and
  Graph-qualified scopes, case, `ReadBasic`, another resource's scope, the one
  documented write-satisfies-read widening); the connect request takes either
  catalog; the visibility default is busy and an unreadable value is nothing;
  the week range is at most 42 days; `people` takes only user ids, at most
  100. Google's catalog test runs beside them. `team-availability.test.ts`:
  working hours (the default week, refusals, personal-only, instants in the
  person's zone, a clock change), time off (a bounded list with no reason,
  personal-only, tidied when one is added) and free time together (the
  interval arithmetic; working and free for long enough; not knowing never
  free; time marked free never busy; the fallback hours; all-day and
  out-of-office time taken). `calendar-schedule.test.ts`: repeats and their
  end, the range a read may cover, a customer's record as one key, each check
  of a plan and one clash listed once, open places, and planned time beside
  working hours.
- `@nessie/comms-google` and `@nessie/comms-microsoft` also read a meeting's
  own name and the owner's "no" to it (`calendar-client.test.ts`,
  `calendar.test.ts`), which the week needs to tell one meeting on several
  calendars and to leave a declined one out.
- `@nessie/comms-microsoft`: Graph calendar calls against the request and
  response shapes in Microsoft's v1.0 documentation (calendarView in UTC,
  all-day, private and free events, paging only on the Graph host, a refused
  overlong range, a refused foreign time zone, 403 and 401 as typed refusals,
  busy time, calendars, create, the 204 delete and the 202 reply). No real
  Microsoft account answers these.
- `@nessie/team-admin` (Postgres): one calendar per person across Google and
  Microsoft (Google alone, Microsoft alone, both is `AMBIGUOUS_ACCOUNT`, mail
  only is `SCOPE_MISSING`, a calendar needing sign-in is
  `NEEDS_REAUTHORIZATION`, a local block, nothing at all, write needing write,
  another team's account never considered); the visibility reader reads the
  personal row alone, ignores organisation and team rows and another
  organisation's, and reads an unparsable value as nothing.
  `team-calendar-events.test.ts` (no database): a declined meeting left out at
  every level, a person's two copies shown once, each occurrence of a
  repeating meeting its own, rows linked only where both show the title, a
  busy block never linked, the provider's name never sent, and online and
  each guest's answer shown with the title and the guests, never with a busy
  block.
- `@nessie/api`: the week read against Postgres with recorded provider
  answers (each of the four choices, guests only under `guests` and never the
  owner's own address; private events; free and cancelled time; out of office
  as away; a hidden calendar not even read, with its owner's working hours and
  time off still shown; time off without its id to anybody but its owner; a
  mail-only account as no calendar to teammates and as `needs_permission` to
  its owner; another team's people and accounts never read; the roster; a read
  narrowed by `people`, with nobody else's calendar opened and a stranger
  selecting nobody; a changed choice applied on the next read; an unreadable
  calendar `unavailable`; an unparsable choice hidden; unparsable hours as no
  hours; `403` outside the team; `409` with no team; dated tickets of the team
  only); a meeting (`team-calendar-meetings-db.test.ts`: one event on the
  organiser's own Google or Microsoft calendar, each guest once and never the
  organiser, nobody notified when there is nobody, a read-only or missing
  calendar refused with its remedy and no provider asked, a provider failure
  never retried, a body that is not a meeting refused first); the settings
  route and writer refusing every level but the person's, a lock and an
  unknown value before touching the database; Microsoft consent asking only
  from its own catalog; and the paired-agent tools
  (`mcp-calendar-tools-db.test.ts`, the real MCP SDK): each tool behind its
  scope, the team's day as the person sees it with one meeting told as one, a
  read narrowed by `people`, free time with the unknown named, the person's
  own hours, time off and sharing written at their own level only, a meeting
  as one event on their own calendar with their own address left out, an
  unconfirmed provider answer told once and not retried, and each refusal's
  remedy; and calendars kept in Nessie (`nessie-calendars-db.test.ts`): who
  creates, reads and changes a person's, the team's and a project's, a person
  with one counted as known, an event on the rows of the people it names with
  its title only to its calendar's readers, a holiday away on every row,
  nothing across teams, and their paired-agent tools; and planned work
  (`calendar-schedule-db.test.ts`): drafts only to planners, publishing and who
  is told, answers, taking an open place, started and finished, a repeat as
  real events changed one or all from here, journeys that move with their
  shift, crews, places and vehicles, copying a week, and what is planned for
  one ticket, project, place, person or customer; and how far one person's
  change reaches (`calendar-reach-db.test.ts`): a series moved to another
  calendar, a removed calendar, guests, and a personal calendar's journeys.
- `@nessie/family-ui test`: which hours a day shows and how overlapping entries
  stand side by side, from the cases the Swift and Kotlin halves also answer
  (`packages/family-ui/tests/hours.json`).
- `@nessie/admin` (unit): the family week layout (seven days from today, the choices,
  clashes for one person only, all-day spans, items as events in their
  person's colour or the family's, an item without a time at local midnight,
  each quiet line, colours in order) and English and Czech saying the same
  things in family words; the Calendar page's layout
  (`team-calendar-availability.test.ts`: the hours a day shows, blocks placed
  and clipped, a week in sevenths, free and away, shading outside working
  hours, a reason instead of an empty lane, where now falls, what a person is
  doing now, free stretches placed a day at a time, another clock, the
  address and the guests field, and the other people in a shared meeting); the
  page's tools (`team-calendar-site-agent.test.ts`: what an inspection reads,
  people and times by reference only, one change of the page, refusals, a
  reference ending with the page); planning (`calendar-plan.test.ts`,
  `calendar-shifts.test.ts`, `calendar-plan-site-agent.test.ts`: the reader's
  own days, tickets left to plan and the free time they fit, the board's rows,
  the form, and the page's tools); and Help saying what the website guide says
  in all seven languages (`team-calendar-help.test.ts`).

The headless journeys run locally, never in CI, against a real local API and
admin on this worktree's ports (recipe in
[the build contract's As built](../../plans/2026-11-17-family-teams/as-built.md#wave-2-calendar)):

```sh
export DATABASE_URL=postgresql://…   # a migrated local database
export FAMILY_CALENDAR_EVIDENCE_DIR=/absolute/folder/outside/the/checkout
pnpm --filter @nessie/admin test:e2e:family-calendar
export TEAM_CALENDAR_EVIDENCE_DIR=/absolute/folder/outside/the/checkout
pnpm --filter @nessie/admin test:e2e:team-calendar
export CALENDAR_PLAN_EVIDENCE_DIR=/absolute/folder/outside/the/checkout
pnpm --filter @nessie/admin test:e2e:calendar-plan
```

**The family journey** seeds three people into the local family (Tom shares
everything, Gran never chose, Ella shares nothing) and a mail-only Microsoft
account for the owner, then checks the real API's answer first: Ella hidden,
Tom unavailable (the provider cannot be reached locally), Gran busy by
default, the owner's Allow calendar step. In the browser it then supplies only
the provider events the server would have returned under each choice and
checks, at 1280 px (seven days beside each other) and 390 px (one day under
its strip): each day against the clock, busy blocks, the clash in a sentence,
a press on an empty place opening the form on that day, the quiet lines, week navigation, the choice saving through
the cascade, an item added for Ella through the task writer, the Allow
calendar request body, Czech, and the work doorway in Settings › Connected
accounts › Email. It removes what it seeded and leaves the team a family.

**The work journey** keeps the local team a work team and seeds six people:
Jana (titles, places and guests), Petr (only busy), Lucie (everything, London
hours, away in the afternoon), Marek (a calendar that cannot be read), Eva (no
calendar) and Tomas (nothing, away all day). It checks the real API first
(the roster, each choice, hours and time off shown whatever the choice, a
read narrowed to one person, a refused `people`). In the browser, on the next
working day, it supplies the provider events and checks at 1280 px: Help
beside the page with the guide's words, closed into the header; each
lane, the three reasons and "Not counted as free", shading, away, time marked
free, the other clock; working hours saved for the reader in the device's
zone; the one free stretch for the four people who can be checked, and none
for two hours; a block's details by its owner's choice, a teammate guest by
name, and one meeting outlined on both rows it is on; the page's own tools
(inspect, show by reference, a user id refused, the meeting dialog opened on a
free time); a block's hover card (title, online, a face per guest, the
tally of answers) and the same card in full; the people filter
narrowing the rows, the read and the address; a person's week; time off added
and removed; and a meeting scheduled from the free stretch (the request the
page sends, fulfilled by the journey because no provider is reachable). At
390 px: names staying put above lanes that scroll sideways and open on the
working morning, the reason for an empty lane staying in view, the controls
in two even rows, the reader's own hours fitting, and no sideways scroll of
the page.
It then keeps a calendar in Nessie for Eva (the real API counts her as
known), creates a team calendar, adds an event from its row naming two people
through the "To"-style field, reads its hover card and details, changes and
removes it, and renames and removes the calendar. The menu lists the new calendar under Calendars, and its row shows that calendar alone until Show all calendars. Then Czech, and the doorways: the Channels sidebar (Calendars › Overview, and the reader's own account, which opens their own week), Settings › Connected accounts
› Email with four levels, and an address that asks for a meeting once. It
removes what it seeded.

**The planning journey** signs four people in and seeds a crew of installers
with hours, places, a van, a project and tickets, then uses the real API for
everything. The reader's own days: a week by the hour, answering a shift,
planning time for a late ticket, dragging an event, each view and Today, a
detail page and Back, and the assistant's tools. The shifts: the board by
person, crew, project, place and vehicle, its warnings, publishing drafts, a
shift added from a cell with its clash said before it is saved, dragging one
to another person, a day by the hour, copying a week, moving a whole repeat
with its journeys, and removing one. Set up: a place that saves as it is
typed, a crew's new member put on the shifts ahead, who may plan, and removing
a tool. The doorways: a project, a ticket, the menu, the Team tab and the
bell, then English, Czech and German in light and dark. A phone at 390 px:
each view, cards in place of the board, a shift planned and published, then
declined, accepted, started and finished by an installer; and a tablet at
820 px. It removes what it seeded.
