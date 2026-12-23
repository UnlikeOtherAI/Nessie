# Family redesign: review

What a family meets in Nessie Family on 22 December 2026, what is wrong with it,
and what the platform has gained since the section was last touched
(23 November) that the family does not use. The redesign that answers it is in
[people.md](people.md), [ideas.md](ideas.md), [design.md](design.md) and
[build.md](build.md).

## In short

The family section is a tidy set of nine screens over the work platform, and
three things stop a real family from living in it:

1. **A child cannot open a chat with a tutor.** Only a parent can put a helper
   in a chat. The product's main promise to children does not work outside the
   test fixture.
2. **The apps are a web page in a native frame.** Every native screen the work
   app has is switched off for the family app.
3. **Everyone gets the adults' app.** A seven-year-old sees the same tabs,
   sizes and words as a parent, with two sections removed. The age a parent
   records is stored and never read.

Seven smaller findings follow. None needs a family-only server feature: each
fix is either interface work or a rule the work app gains as well.

## What is there today

Nine sections under `/family`, one folder each in `admin/src/family/`
(161 files, about 10,800 lines), in English and Czech.

| Section | What it holds | Who sees it |
| --- | --- | --- |
| Home | Greeting, Ask Nessie, a setup card, a rules notice, today, what helpers said, shopping, to do, children | Everyone. A child gets their helpers first and no children card |
| Chat | The family chat, group chats, one-to-one chats with people, Nessie and helpers | Everyone |
| Lists | Shopping, To do and lists the family adds; items with a person and a date | Everyone |
| Calendar | A week of everyone's connected calendars and dated to-dos | Everyone |
| Notes | The family's notes and each person's own | Everyone |
| Helpers | The nine helpers a family can add, what each may do, their email addresses | Everyone reads; parents add and change |
| Safe | Logins and documents | Parents, and grown-ups a parent let in |
| Parents | People, invitations, each child's rules, chats, memories and hours, the plan | Parents |
| Me | Picture, connections, account | Everyone |

Phone: four tabs (Home, Chat, Lists, Calendar) and More for the rest. Wider
than a phone: a rail with every section. One light theme.

## Findings

### F1. A child cannot start a chat with a helper

`POST /api/v1/messaging/channels/conversations` refuses a chat that holds an
agent unless the caller is an admin or owns that agent
(`api/src/routes/channels.ts:422-482`,
`api/src/services/private-agent-conversations.ts:140-200`). A hired helper is
a shared team agent owned by the parent who added it
(`docs/standards/nessie-recruits.md`, "What it makes"). So a child, and any
grown-up who is not a parent, is offered only their own Nessie.

The web shows this honestly and nobody noticed: a child's Home lists a helper
only when a chat already exists or the server calls it addressable
(`admin/src/family/home/home-model.ts`, `childHelperDoors`), and no code path
makes that first chat. The browser journey passes because its seed writes the
child's chat with Digit straight into the database
(`admin/e2e/family-home/seed.mjs:102-113`).

A parent can allow Digit for Tom, set Digit's hours, and read Tom's chats with
Digit. Tom cannot talk to Digit.

**Fix.** A universal rule: a team agent may be marked "people here can chat
with it one to one". A member then opens their own conversation with it
through the existing doorway (`POST /api/v1/agents/:agentId/conversations`).
The agent still acts with the asker's access, a supervised member is still
held to their allowed list and hours, and the flag is an admin's to set. Work
doorway: the agent's Access tab. A family helper is hired with it on.

### F2. The native apps draw nothing natively

The family app is the Expo project built with `NESSIE_APP_VARIANT=family`.
Every gate that turns on a native screen checks for the work app:

- `mobile/src/components/NativeChatCapabilities.tsx:33` installs the native
  module only when `APP_VARIANT.id === 'nessie'`.
- `mobile/src/components/AndroidPages.tsx:20-21`, `mobile/src/lib/native-shell.ts:139-166`
  and `admin/src/lib/native-shell.ts` do the same for Android pages, the
  native stack and the section lists.
- `FamilyShellFrame.tsx` mounts the native More sheet and nothing else.

So on a phone a family gets a native tab bar over a web page. There are no
native family screens in SwiftUI or Compose, no tablet layout, and no entry in
the mobile design system for anything a family screen needs.

### F3. One presentation for every age

`familySectionVisible` hides Safe and Parents from a supervised member and
changes nothing else (`admin/src/navigation/family-sections.ts`). A child gets
the adults' four tabs, with Helpers (the thing they came for) behind More. The
age band a parent picks (`under-6` to `16-17`,
`packages/schemas/src/member-supervision.ts`) reaches no screen:
`/api/auth/me` says only `supervised: true`. Home changes the card order and
that is all. Nothing can be said instead of typed outside the message box, and
nothing is read aloud for a child who cannot read yet.

### F4. The calendar is a list of to-dos

"Add" on Calendar makes a dated to-do (`AddToCalendarDialog.tsx`). An entry
cannot be opened or changed. Nothing repeats, so school, clubs and bin day are
typed again every week. A child's football has no home unless a parent
connects a Google calendar for it. Since 23 November the platform keeps
calendars of its own, with events that name the people they are for
(`NessieCalendarEvent.attendeeUserIds`, `everyone`), and the family uses none
of it.

### F5. Nothing tells a person what is waiting for them

The work app has a bell and an alerts page
(`GET /api/v1/messaging/alerts`). The family shell has neither. A mention, a
helper asking for a decision, a broken connection or a safeguarding concern is
found only by opening the right screen.

### F6. Home is a list of lists

Home answers "what is on my lists". It does not answer "what is happening
today and what needs me". The setup card and the rules notice are two more
cards above the day, each with its own shape.

### F7. No help

The work rail's Help is not in the family shell. The two help tools are
withheld from agents in a family team because the guide describes the work
app (`worker/src/run/execute/run-setup-toolset.ts:218-220`). The family
website has help pages (`web/src/family/help.tsx`) the app never links to.

### F8. A child needs an email address to sign in

Every member is a UOA identity with an email. A parent who wants a
six-year-old on the family tablet makes up a mailbox. Fixing it needs managed
child accounts in UOA, which is outside this repository. It is the largest
remaining barrier for under-13s and is listed in [build.md](build.md) as the
one outside dependency.

### F9. Light only

`:root[data-shell='family']` defines one light palette
(`admin/src/styles.css:7145-7185`). A phone in dark mode gets a bright page at
bedtime, which is when a child reads a story with a helper.

### F10. Smaller faults

- The Safe's empty text speaks to a parent when a let-in grown-up reads it.
- "Plan" under Parents is the work billing screen.
- Which calendars a person shows is chosen in three places.
- Chat has no search.
- A person's name on Me cannot be changed there.
- Reminders a person asked Nessie for are listed nowhere they can see
  (`GET /api/v1/workflows/triggers/scheduled` is for admins).

## Arrived since 23 November and unused

| Capability | Where it is | What a family would get |
| --- | --- | --- |
| Calendars kept in Nessie | `docs/standards/nessie-calendars.md` | A real family calendar: events with a time, a place and people (F4) |
| Alerts and the bell | `docs/standards/user-alerts.md` | "For you" on Home (F5) |
| Voice notes and dictation | `POST /api/v1/messaging/voice/transcriptions` | Say it instead of typing it, on Home as well as in chat |
| Live voice with an agent | `POST /api/v1/messaging/voice/sessions` | Hands-free Nessie for a grown-up who is cooking or driving |
| Scheduled messages | assistant tools `schedule_message`, `schedule_task` | Reminders, and "the week ahead" every Sunday |
| Prompt cards | `docs/standards/project-kickoff.md` | Big tappable starters in a child's chat with a tutor |
| Ticket checklists | boards | Steps inside a job: "pack PE kit" has four things in it |
| Public links to a document | Docs sharing | A sitter's sheet a parent can send without an account |
| Project guests | `docs/plans/2026-12-17-project-guests` | A sitter or grandparent who sees chosen things only |
| Several signed-in accounts | multi-account cookies | "Who is using this?" on a shared tablet |
| Native sections | Clients, Dev, Projects, Finance, Admin | The pattern every family screen follows (F2) |
| Mobile design system | `packages/mobile-ui`, 93 components | The parts every native family screen is built from |
| Search | `GET /api/v1/messaging/search` | Find a message (F10) |
| Person time zone | profile | The right "today" for a parent who is travelling |

Each row is taken up, deferred or declined in [ideas.md](ideas.md).
