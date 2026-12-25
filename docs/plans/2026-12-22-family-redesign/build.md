# Family redesign: how it is built

The order of work, the platform changes it needs, how the native apps are
wired, and what proves it. It keeps the contract of the first build
([2026-11-17 build.md](../2026-11-17-family-teams/build.md)): the family is
only an interface, nothing on the server is family-only, and a new capability
is universal with a doorway in the work app.

## Order

One branch, one pull request at the end, because a change must reach web, iOS
and Android together.

| Step | What | Where |
| --- | --- | --- |
| 1 | The platform changes below, with tests | `api/`, `packages/`, `admin/` (work doorways) |
| 2 | Web: presentations, sections in the person's order, dark set, Help, For you, Home | `admin/src/family/` |
| 3 | Web: calendar entries, chat (search, things to tap, hours), helpers, the small faults | `admin/src/family/` |
| 4 | Native foundations: the shared route table, the gates, the family theme, person colours in the design system | `packages/screen-bar`, `mobile/`, `packages/mobile-ui` |
| 5 | iOS: every family screen, iPhone and iPad | `mobile/modules/nessie-chat/ios/Family/` |
| 6 | Android: every family screen, phone and tablet | `mobile/modules/nessie-chat/android/…/family/` |
| 7 | Catalogue, user docs, release note, checks, pull request | |

Apple builds run on the Mac through Builderella and nowhere else. Everything
else (API, web, Android, the design system's Compose and React Native halves)
runs on the other machines and never on the Mac.

## Platform changes

Three. Each is universal and each has its doorway in the work app.

### 1. People can chat one to one with a team agent

Today `POST /api/v1/messaging/channels/conversations` lets only an admin, or
the agent's owner, start a chat that holds a shared team agent.

- **Rule.** A shared team agent has a switch, off by default: "People in the
  team can chat with it one to one" (`Agent.memberConversations`). With it on,
  any member who can see the agent may start their own one-to-one chat with
  it. Group chats are unchanged: placing an agent among people stays an
  admin's decision.
- **Unchanged.** The agent runs with the asker's access. A supervised member
  is still refused an agent outside their allowed list
  (`refuseAgentsNotAllowedForMember`) and outside their hours. The team is
  still the boundary.
- **Told to the page.** `dmAddressable` on an agent record is true for a
  member when the switch is on, so every list that offers "Chat" offers it.
- **Work doorway.** The agent's Access tab, for admins, in all seven
  languages. The agent update route, the paired-agent tool and the page tool
  that change an agent accept the field.
- **Family.** A recruit's definition may say it starts with the switch on;
  the nine family helpers do. Helpers hired before this change are switched on
  by the migration that adds the column.

### 2. A member's session knows their age band and their hours

- `/api/auth/me` → `context.ageBand`: the supervised member's own band, null
  for everyone else. It is the fact [people.md](people.md) reads to choose a
  presentation.
- `GET /api/v1/identity/me/agent-hours`: the hours that apply to the caller
  and whether agents answer now. Today only an admin can read them, and the
  member finds out by writing and getting the away line.
- **Work doorway.** The work app's message box says "Back tomorrow at 7:00"
  under an agent's name for a member with hours, from the same read.

### 3. Nothing for the calendar

The family calendar is a team calendar kept in Nessie. Every member can
already create one, read it and change it
(`docs/standards/nessie-calendars.md`), so this is interface work: the family
page uses the team's oldest team calendar and makes one named for the family
with the first entry anybody adds.

## Web

- **Presentation.** `familyPresentation(me)` in
  `admin/src/navigation/family-sections.ts` returns `grown-up`, `child` or
  `young` from the role and `context.ageBand`. The shell writes it as
  `data-family-view` on its root; the larger sizes are token overrides under
  that attribute in the family stylesheet. No component reads the age.
- **Sections.** `FAMILY_SECTIONS` gains, per presentation, an order and
  whether the section has a navigation entry. The rail, the tab bar, the More
  sheet and the tabs published to the native apps keep reading the one list.
- **Dark.** A second block of the family tokens under
  `prefers-color-scheme: dark`; no component changes colour by itself.
- **Home.** `homeLayout` takes the presentation. For you is one card over
  three existing reads (alerts summary, approvals, setup progress) and the
  supervision notice.
- **Calendar.** Entries are read from the week's `calendars` beside the
  people's rows; the dialog writes `POST /api/v1/comms/calendars/:id/events`
  and `PUT`/`DELETE …/events/:id`.
- **Words.** English and Czech, as before. The work doorways are in all
  seven.

## Native

The family app becomes what the work app already is: the hosted page stays
loaded as the owner of the session and the router, and each family address is
drawn by a native screen.

- **One route table**: `packages/screen-bar/src/family.ts`, the native family
  addresses, read by the page (`admin/src/navigation/native-family-routes.ts`),
  by Swift (`FamilyRoute.swift`) and by Kotlin (`FamilyRoute.kt`), with the
  tests that hold the three equal.
- **Gates.** The checks that admit native screens only in the work app
  (`NativeChatCapabilities.tsx`, `AndroidPages.tsx`, both `native-shell.ts`)
  admit the family app for the family table. The family app still draws no
  Clients, Dev, Projects, Finance or Admin screen.
- **Chat** is the work app's native chat under the family theme. Nothing of it
  is written twice.
- **Screens** are built only from `packages/mobile-ui`, one file per screen:
  `ios/Family/Family<Screen>.swift` and `android/.../family/Family<Screen>.kt`.
  Data comes through the existing `ChatAPI` and `PageSession`, from the same
  routes the web uses.
- **Tablets.** iPad uses the app's existing two-column stack; Android uses a
  navigation rail and a two-pane layout from 600 dp. Both orientations.
- **Words.** `Family.xcstrings` and `page-strings/family.json` in English
  (GB and US) and Czech. The two checks that demand seven languages for a
  native strings file learn that the family's are in the family's languages.

### Additions to the mobile design system

The rule is to build from what is there and to ask before adding. One thing
is missing and cannot be composed:

- **Person colours.** Six identity colours in the tokens, light and dark, and
  where they show: a ring on `NessieAvatar`, a `NessieDot`, and a block in
  `NessieCalendarGrid`. Today a tone is one of six meanings (good, warning,
  danger…), and using "danger" as Mum's colour would be wrong.

It enters as `proposed` in SwiftUI, Compose and React Native together, with
phone and tablet screenshots in light and dark in the catalogue, and waits for
the developer's approval like every component there.

Everything else is composed: a tick row from `NessieRowLayout`,
`NessieSelectionMark` and struck `NessieRichText`; a helper tile from
`NessieCard` and `NessieAvatar`; progress from `NessieProgressBar`; the day
from `NessieTimelineItem`.

## Proof

| What | How | Where it runs |
| --- | --- | --- |
| Platform rules | Postgres suites beside the routes they change; the supervised-member suite gains "a child opens a chat with an allowed helper and is refused a disallowed one" | Builderella, not the Mac |
| Web | Unit tests for the models; the family browser journeys at 1280 and 390 px for a parent, an other grown-up, a child of 9 and a child of 6, light and dark. The seed stops writing the child's helper chat into the database and opens it as the child | Builderella, not the Mac |
| Route tables | The tests that hold page, Swift and Kotlin tables equal | Builderella, not the Mac |
| iOS | A simulator walk through every screen as the four people on an iPhone and an iPad | The Mac, through Builderella |
| Android | The pages probe app on a phone and a tablet emulator | Not the Mac |
| Design system | `pnpm lint:mobile-ui` and the regenerated catalogue | Compose and React Native off the Mac; the Swift half on it |

## Outside this repository

- **Managed child accounts** (F8) are UOA's to build. Until then a child signs
  in with an email address a parent controls.

## Decisions taken here

Stated once so they can be overturned in one place.

1. Three presentations chosen by age, no setting.
2. Children of 13 and over get the grown-ups' layout.
3. The switch for one-to-one chats is off by default in the work app and on
   for family helpers.
4. The native apps use the platform font, not a rounded one.
5. Tablet apps show the week beside the day, not seven columns.
6. No live voice calls for children.
