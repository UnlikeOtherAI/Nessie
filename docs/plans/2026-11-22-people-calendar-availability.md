# People's time: who is free, on one page, from any calendar

Status: steps 1 to 3 are built; step 4 (CalDAV and calendar links) is not.
The rules as built are in [the team calendar](../standards/team-calendar.md);
this plan keeps the reasoning and what is left.

## As built, and where it differs from this plan

| Plan | Built |
| --- | --- |
| A rail section named Calendar | A **Calendars** section in the Channels sidebar: **Overview** is the page (`/calendar`), and below it are the reader's own accounts and each calendar kept in Nessie they may read, each of which narrows the page. Not a rail section: the native apps accept only the section ids they know, so a new one needs a native release. Not in Clients: every `/comms` address sits behind the Clients introduction until a team starts Clients, and the calendar is for every team. |
| Time off in a table of its own | A personal setting, `person.timeOff`, beside `person.workingHours`: no migration, no new routes, and the same rules as the person's other settings. |
| A new agent tool, `calendar_find_time` | `calendar_events_list` with `scope: "team"` takes `people` and `freeMinutes`. No new tool to grant. |
| A project in the people filter | Not built. The filter is by person. |
| Doorways from a Clients record, a conversation and Admin › People | Not built. The Calendar is reached from the Channels sidebar and from Settings › Connected accounts, and any address `/calendar?schedule=1&guest=<address>` opens Schedule a meeting with that guest, which is what a record's button would link to. |
| The same tools for paired agents | Built: seven `nessie_calendar_*` tools behind two new scopes, `calendar_read` and `calendar_write` (the second never ticked for the person), each calling the page's own function ([paired agents](../standards/paired-agents.md#calendar)). |
| Nothing about page tools | The page publishes three WebMCP tools (`calendar_inspect`, `calendar_show`, `calendar_open_free_time`), by reference only, sending nothing. |
| Nothing about one meeting on several calendars | A meeting is told as one across the rows that show its title, a declined meeting is not busy time, and a person's two copies are one ([one meeting, several people](../standards/team-calendar.md#one-meeting-several-people)). |
| Nothing about help | The page's Help rail carries the website guide's own words, held equal by a test. |
| CalDAV and calendar links (step 4) | Not built. Google and Microsoft only. |

People are the scarce resource; agents work at any hour. This plan gives a
work team one page that shows who is free, lets each person decide what the
others see, reads a calendar on any system, and books a meeting for a group.

## What exists today

Checked in code on 22 November 2026.

- **One read of the team's week.** `GET /api/calendar/team-week`
  (`readTeamCalendarWeek`, `@nessie/team-admin`) returns each person in the
  selected team with their events as far as they show them. It fails closed,
  stores nothing, never leaves the selected team, and treats a calendar it
  cannot read as unknown, never as free
  ([team calendar](../standards/team-calendar.md)).
- **The owner's choice.** `calendar.teamVisibility`: `everything` (title, time,
  place), `busy` (the default) or `nothing`. Only the person can set it; no
  owner or admin can widen it.
- **Two providers.** Google and Microsoft, through each person's own
  connection (`CALENDAR_PROVIDERS`). The Microsoft calendar has never been run
  against a real account ([Microsoft calendar](../standards/microsoft-calendar.md)).
- **Agent tools.** `calendar_events_list` (own or `scope: "team"`),
  `calendar_freebusy`, `calendar_event_create`, `_update`, `_cancel`,
  `_respond`. They change only the acting person's own calendar and ask first
  when guests are notified.
- **One page, in Family only.** `admin/src/family/calendar/` draws the week as
  seven columns. A work team has no Calendar page: the read is unreachable
  there, apart from the sharing choice in Settings › Connected accounts ›
  Email. Under Rule zero that is unfinished work.

## What is missing

| Need | Today |
| --- | --- |
| A work-team page of who is free | None |
| Filter by person | None |
| "I am not working then" | No working hours, no time off |
| Showing who a meeting is with | Title, time and place at most |
| Any calendar system | Google and Microsoft only |
| A meeting for a group | An agent can create an event; nothing finds a common time |

## 1. Calendar, a section of every work team

**Home:** `/calendar`, a rail item named Calendar, after Clients.

**The view is people down, time across.** One row per person, so twenty
people stay readable where seven columns of entries do not.

- **Day** (default): hours across, in the reader's time zone, opened on
  today's working day. **Week:** seven days across, each a compressed bar.
- Each row shows one of four things at any moment:

  | State | Drawn as | Means |
  | --- | --- | --- |
  | Free | Empty | Inside working hours with nothing on |
  | Busy | A block in the person's colour | An event; titled where its owner shows details |
  | Not working | Hatched | Outside working hours, time off, or out of office at the provider |
  | Can't tell | Dotted, with the reason in words | No calendar connected, it cannot be read now, or the person shows nothing |

- **Can't tell is never free.** The existing rule, kept: an unreadable
  calendar leaves the row unknown, and the group finder never counts it.
- A block opens what the reader may see: time only, or title and place, or
  those and the guests.
- A person in another time zone carries a note ("London, 1 h behind") and
  their working hours are drawn in the reader's time.
- A row opens that person's own week, drawn by the components Family uses.
- **Phone:** a list of people with what each is doing now and when that
  changes ("Busy until 14:30", "Free until 16:00", "Away today"); a person
  opens their day.

**Filter by person.** A multi-select of the team's people, and a project,
which selects its members. The selection lives in the address
(`?people=…&project=…`), so a link reopens the same view. The server reads
only the selected people's calendars.

**One implementation.** The layout model (`week.ts`), entries and the sharing
choice move from `admin/src/family/calendar/` to
`admin/src/components/features/team-calendar/`. Family's page and the work
page are both composed from them, over the one read.

## 2. What each person shows

The choice stays the person's alone, in the same setting, read the same way.
It gains a fourth value so that nobody who already chose `everything` starts
showing guests without choosing to.

| Value | Label | Teammates see |
| --- | --- | --- |
| `nothing` | Nothing | Nothing of the calendar |
| `busy` (default) | Busy only | Blocks of busy time |
| `everything` | Titles and places | Title, time and place |
| `guests` (new) | Titles, places and guests | The same, and who is in each meeting |

- An event marked private at the provider is a busy block at every level.
- Working hours and time off are always shown to the team, whatever the
  choice: the person wrote them for the team. The choice says so beside it.
- Doorways: the reader's own row on the Calendar page, and Settings ›
  Connected accounts › Email, both drawing the one `CalendarVisibilityChoice`.

## 3. Working hours and time off

**Working hours** are a personal-only setting, `person.workingHours`: a time
zone and, for each weekday, a start and end or "not working". It follows the
rules of the other personal settings ([person settings](../standards/person-settings.md)):
only the person writes it, and a row that does not parse is no value.

- The first time a person opens Calendar, the page saves Monday to Friday,
  09:00 to 17:00, in their device's time zone, and says so in one line with a
  Change link. Nobody is asked a question.
- A person who has never opened Calendar has no hours. Their row draws none,
  and the finder marks them "hours not set".

**Time off** is a dated range: "Away" from one moment to another. It is
Nessie's own data, in a small table of its own, so it works for a person with
no calendar and for a read-only one. It carries no reason.

- Entered on the person's own row ("Add time off"), or by their Personal
  Assistant through a tool that calls the same function.
- Out-of-office time already in a provider calendar (Google's out-of-office
  events, Microsoft's "away" status) is read as Away too, so nobody types it
  twice.

## 4. Any calendar

| System | How it connects | Read | Create and change |
| --- | --- | --- | --- |
| Google | Sign in with Google (exists) | Yes | Yes |
| Microsoft 365, Outlook | Sign in with Microsoft (exists) | Yes | Yes |
| Apple iCloud, Fastmail, Nextcloud, Zoho, Yahoo, any CalDAV server | Server, user name and an app password; a preset fills the server | Yes | Second step |
| Anything else that can publish a calendar link (Proton, Calendly, an HR system) | Paste the private `.ics` link | Yes | No |

- One new adapter package, `@nessie/comms-caldav`, serves both: CalDAV asks
  the server for a time range with recurrences expanded; a link is fetched,
  parsed and expanded locally. Both return the existing provider-neutral
  `ConnectedCalendarEvent`, so `readTeamCalendarWeek` changes only where it
  lists providers.
- Credentials go in the existing encrypted token bundle and are opened only
  through `loadCommsSyncCredential`. The server address comes from the person,
  so every request goes through `safeFetch` ([egress](../standards/egress.md)).
- A feed that is too large or too slow makes the person's week unknown, never
  a shorter week.
- Connecting follows [setup flows](../standards/setup-flows.md). Doorways: the
  reader's own row on the Calendar page ("Connect a calendar") and Settings ›
  Connected accounts.
- Each account still contributes its primary calendar. Choosing further
  calendars of one account is a later step.

## 5. A meeting for a group

- **One function finds the time.** `findCommonFreeTime` is pure: it takes the
  week as the reader may see it, the people, a length and a window, and
  returns the slots when every person who can be checked is inside working
  hours and free, with the list of people who cannot be checked. The page, the
  API and the agent tool all call it.
- **On the page:** select people, choose a length, and the free slots light up
  across every row. Pressing one opens a dialog: title, guests (the selected
  teammates, plus a Clients contact or any email address), place or call link,
  Create.
- **Creating** puts one event on the organiser's own calendar with the others
  as guests. The provider sends the invitations and each guest answers in
  their own calendar. Nessie never writes another person's calendar. The
  button and `calendar_event_create` call the same function.
- An organiser whose calendar is read-only or missing is offered Allow changes
  or Connect a calendar in the dialog.
- **Agents:** a new `calendar_find_time` tool, run as the person the agent
  acts for, so it sees no more than that person does on the page. Booking
  stays `calendar_event_create`, which asks before guests are notified. Both
  are mirrored for paired agents ([paired agents](../standards/paired-agents.md)).

## 6. Doorways

| From | What it opens |
| --- | --- |
| The rail | Calendar |
| Clients: a person, a business, a conversation, a next step | "Schedule a meeting": the dialog with that contact as a guest and the record's assignee selected; the meeting becomes the record's next step ([client next steps](../standards/client-next-steps.md)) |
| A room or direct conversation | "Find a time", with its people selected |
| Admin › People, a person's row | That person's week |
| Settings › Connected accounts | Connect a calendar, what the team sees, working hours |
| A conversation with an agent | "Find an hour for Jana, Petr and me next week" |

## 7. Rules carried over unchanged

- The selected team is the boundary; nobody from another team appears.
- The owner's choice is the only authority, read at the personal level alone.
- Nothing from a provider is stored; each answer is read with the member's
  own connection.
- One failing account of several makes the whole person unknown.
- An agent reads as the person it acts for, and the answer is stamped with
  the same disclosure scopes as today.

## 8. Build order

Each step ships with its docs section, translations and focused gate.

1. **The Calendar page for work teams**, on the existing read: Day and Week,
   the four states, the person and project filter, the reader's own row with
   Connect and the sharing choice. Useful at once for Google and Microsoft.
2. **Working hours, time off, out of office, and the guests level.**
3. **Find a time and create a meeting**, the agent and paired-agent tools,
   and the Clients and conversation doorways.
4. **CalDAV and calendar links**, read first; CalDAV create and change after.

## 9. Calendars kept in Nessie

Built on 22 November 2026 as far as [the standard](../standards/nessie-calendars.md)
says: the three owners and their rules, events that take time from the people
they name, the week, the page, the paired-agent tools and the page tools. Not
built: the subscribe link, invitations by email, repeating events, reminders,
and writing by Nessie's own agents. It came before step 4 because it fixes
"No calendar connected" for every team, while CalDAV helps only people on
iCloud, Fastmail and similar.

A calendar stored in Nessie, read through the same seam as Google and
Microsoft, so the page, the four sharing levels, Free for all, the MCP tools
and the page tools work with it unchanged. One kind of calendar, one owner
each, with the rule its owner already has:

| Owner | Who reads it | Who changes it | Use |
| --- | --- | --- | --- |
| A person | The team, as far as the person shows it | The person, and agents acting for them | Somebody with no Google or Outlook |
| The team | Everyone in the team, nobody outside it | Any member of the team | Holidays, a rota, a room |
| A project | People who can open the project | People who can change it (`canModifyProject`) | Launch and sprint dates, milestones |

- **Agents get no fourth kind.** An agent reads and writes the calendars its
  person can, through the page's functions, under the calendar grant it needs
  today. Its own planned work (scheduled messages, follow-ups, due tickets)
  is drawn on the team or project calendar it belongs to.
- **Busy time stays a person's.** An event on a team or project calendar takes
  time only from the people named on it.
- **Compatible means three things:** a private `.ics` subscribe link per
  calendar, standard invitations by email, and reading the replies. Not a
  CalDAV server.
- **The cost:** being the system of record means owning repeating events, time
  zones, reminders and replies. Start with single and simply repeating events
  and no import.
- **Open:** a person with both a provider calendar and a Nessie one. Proposed:
  both count as their busy time.

## Risks and what is not known

- **Speed with many people.** Every row is a live provider read. The plan
  bounds concurrency, gives each person a time limit (after which the row is
  unknown), and reads only the filtered people. If a 30-person team is still
  slow, a short-lived cache would need a change to the "nothing is stored"
  rule; that is not proposed here.
- **Microsoft** has not been exercised against a real account.
- **CalDAV invitations** depend on the server. iCloud and Fastmail send them;
  others may not, which is why CalDAV writing is a second step.
- **The native tab bar** may not have room for another section; check
  [the native shell contract](../navigation/native-shell.md) in step 1.
