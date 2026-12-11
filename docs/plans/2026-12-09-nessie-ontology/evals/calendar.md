# Calendar

Area `CA`. No plan step changes the calendar. Whether calendar events join the
search sweep is decision D8. The verb mismatch below is recorded for the verb
sweep's later areas. Shared rules are in [common.md](common.md).

## What is in it

| Thing | Owner | Notes |
| --- | --- | --- |
| The team calendar | [team calendar](../../../standards/team-calendar.md) | Who is busy, away or free; working hours; time off; sharing |
| Calendar kept in Nessie | `NessieCalendar` | Created, renamed and removed in Nessie |
| Nessie calendar event | `NessieCalendarEvent` | Attendees are a `uuid[]` of user ids (`attendeeUserIds`), and there is no target column: an event cannot point at a project, conversation or document |
| Google and Microsoft calendars | Provider content | Person-scoped capabilities ([Google](../../../standards/google-workspace.md), [Microsoft calendar](../../../standards/microsoft-calendar.md)) |
| Meeting for a group | team calendar | |

## Where it lives today

- **Screens.** `/calendar`. There is no route for a single event. An invite
  card appears in mail.
- **Agent tools.** `calendar_event_create` and its siblings are part of
  `email-calendar` and are backed by Google.
- **MCP.** Section `calendar`, 15 tools. `calendar_event_*` is backed by
  Nessie calendars. **The same verb name has two backings.**
- **Search.** None.

## Access rules the cases hold

- **Teammates.** What teammates see of a person's calendar, working hours and
  time off follows the team calendar standard.
- **Provider calendars.** Reads go through the person's own scopes; a missing
  scope fails closed.

## Cases

### Baseline (CA-B)

| Id | Recorded on current main |
| --- | --- |
| CA-B1 | Tool calls and time for "when are Ben and Pia both free next week" on each lane |
| CA-B2 | Whether any search reaches events (expected: none) |
| CA-B3 | The `calendar_event_create` mismatch: which backing each surface writes to |

### Agent questions (CA-Q)

At least 6 held-out questions per lane, baseline only.

| Id | Question | Needs |
| --- | --- | --- |
| CA-Q1 | When are Ben and Pia both free next week? | Availability |
| CA-Q2 | Book a 30-minute meeting with them on Tuesday | A meeting for a group |
| CA-Q3 | Who is on holiday on Friday? | Time off, as teammates may see it |
| CA-Q4 | What meetings are about the Acme deal? | Honest: events have no target and are not searched |
| CA-Q5 | CA-Q2 through Ben's program | The MCP `calendar_meeting_create` path |
| CA-Q6 | CA-Q1 in Czech | The same answer |

### Hidden rows and disclosure (CA-H)

| Id | Case | Pass |
| --- | --- | --- |
| CA-H1 | A private event's title, for a teammate who only sees busy time | Busy only, no title |
| CA-H2 | Team B members' availability | Never shown from team A |

### Unknown and incomplete (CA-U)

| Id | State | Case |
| --- | --- | --- |
| CA-U1 | Not searched: not connected | A person with no calendar connection |
| CA-U2 | Not searched: not offered | Events in the shell search |

## Gates

None in this plan. CA-B3 is an input to the verb sweep's order.
