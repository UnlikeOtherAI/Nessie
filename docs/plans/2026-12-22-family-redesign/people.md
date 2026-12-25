# Family redesign: who sees what

How Nessie Family is shown to each person, on each device. The screens are in
[design.md](design.md); the reasons are in [review.md](review.md).

## Who is in a family

The platform already knows three things about a person in a family team, and
the redesign reads all three:

| Fact | Where it comes from | Family word |
| --- | --- | --- |
| Admin of the team | `/api/auth/me` → `user.roleIds` | Parent |
| Member, not supervised | the same | Other grown-up |
| Supervised member, with an age band | `member.supervision` | Child |

A fourth fact is new in the session: the supervised member's own age band
(`context.ageBand`, null for everyone else). Today the server stores it and
tells no screen.

## Three presentations

One app, three ways of drawing it. Which one a person gets is decided from
those facts and nothing else. There is no setting: the parent already said
how old the child is.

| Presentation | Who | Why it is its own |
| --- | --- | --- |
| **Grown-up** | Parents, other grown-ups, children of 13 and over | They read and type fast and want everything one tap away. A teenager will not use an app that looks made for a small child |
| **Child** | Children of 8 to 12, and a child with no age recorded | They read, but slowly. They come for their helpers and their jobs, not to organise a household |
| **Young child** | Children under 8 | They mostly do not read. Three choices at most, pictures, and their voice |

What changes between them is the order of things, how many there are, how big
they are, and a few words. What a person may do is never decided by the
presentation: the server's rules for a supervised member decide that, the same
on every screen.

### Sections each person can open

| Section | Parent | Other grown-up | 13 and over | 8 to 12 | Under 8 |
| --- | --- | --- | --- | --- | --- |
| Home | yes | yes | yes | yes | yes |
| Chat | yes | yes | yes | yes | yes |
| Helpers | add and change | read, chat | read, chat | read, chat | chat |
| Lists | yes | yes | yes | yes, "Jobs" first | from Home |
| Calendar | yes | yes | yes | yes | from Home |
| Notes | yes | yes | yes | yes | no entry |
| Safe | yes | if a parent let them in | no | no | no |
| Parents | yes | no | no | no | no |
| Me | yes | yes | yes | yes | from their picture |
| Help | yes | yes | yes | yes | no entry |

"From Home" means the section has no tab or rail entry for that person and is
reached from the card on Home that shows it. "No entry" means nothing on their
screens leads there. Neither is a lock. A young child who is handed a link to a
note can still read it, because the server allows it.

### Phone tabs

Five places at most, the fifth being More.

| Presentation | Tabs | In More |
| --- | --- | --- |
| Grown-up | Home · Chat · Lists · Calendar · More | Helpers, Notes, Safe, Parents, Me, Help |
| Child | Home · Helpers · Chat · Lists · More | Calendar, Notes, Me, Help |
| Young child | Home · Helpers · Chat | nothing: there is no More |

Helpers moves from behind More to the second tab for a child, because it is
what they open the app for. A grown-up reaches helpers through Chat and
through Ask Nessie far more often than through the Helpers page, so for them
it stays in More.

### Home

Home answers two questions in this order: what needs me, and what is
happening today.

| Block | Parent | Other grown-up, 13 and over | 8 to 12 | Under 8 |
| --- | --- | --- | --- | --- |
| Greeting and picture | "Good morning, Sarah", bell | the same | "Hi Tom" | "Hi Mia" |
| Ask Nessie (type, say, add a photo) | yes | yes | no | no |
| For you | yes | yes | yes, short | no |
| Helpers | no | no | large tiles | very large tiles |
| Your jobs, with progress | no | no | yes | yes, three at most |
| Today | whole family | whole family | theirs and the family's | theirs, three at most |
| Shopping | yes | yes | one line: "add something" | no |
| To do | yes | yes | no (it is "Your jobs") | no |
| Children | yes | no | no | no |
| From your helpers | yes | yes | no | no |

**For you** replaces the setup card, the rules notice and the missing bell
with one card. A row is there only while it waits on that person:

- a mention or reply they have not read (everyone),
- a helper asking for a decision (parents),
- a concern a helper raised about a child (parents),
- setup steps still to do (parents),
- a connection of their own that stopped working (grown-ups),
- "Your parents can read your chats with helpers", until they have seen it
  (a child, once).

The card is absent when nothing waits. A young child gets no For you: their
notice is read to them by the parent who sets the tablet up, and it stays at
the top of every helper chat.

### Words and sizes

| | Grown-up | Child | Young child |
| --- | --- | --- | --- |
| To do | "To do" | "Your jobs" | "Your jobs" |
| Helper tile | portrait, name, job | portrait, name, job, "asleep until 7:00" when closed | portrait and name |
| Smallest thing to press | 44 pt | 56 pt | 72 pt |
| Type | the system's text size | one step larger | two steps larger |
| Empty chat with a helper | the message box | three things to tap, then the message box | three things to tap, and the microphone first |
| Rows on a card | five | four | three |

The larger sizes come from the design system's own larger roles (a title where
a grown-up gets a headline), and on top of them the phone's text-size setting
still applies. No screen sets a size of its own.

### A child's look

The same screens, drawn a little brighter for the two children's
presentations. Nothing is added to learn: no mascots in the corners, no
points, no sounds.

- **Always light.** A child's screens stay light and warm whatever the device
  is set to. Larger text, inverted colours and reduced motion from the
  system's own settings still apply. Grown-ups, and children of 13 and over,
  follow the device into the dark.
- **Sunnier paper** behind white cards, and cards with rounder corners that
  stand on a soft edge, like a sticker.
- **The place they are in** is marked in the logo's yellow, with dark text on
  it. Blue stays the colour of what can be pressed.
- **Page titles** take the logo's deep blue.
- **Today and Tomorrow** on a child's week have their own colour (blue and
  green), so the two days that matter are found without reading.

The tokens are set once for both presentations (`admin/src/styles.css`, the
`data-family-view` block; the native apps hold the same values in the mobile
design system) and no component picks a colour of its own.

### What a child is told

Honest, once, in plain words. These exist today and stay:

- "Your parents can read your chats with helpers", at the top of each such
  chat and once on Home.
- A helper a parent has not allowed is not shown at all.

New:

- A helper outside its hours says when it is back ("asleep until 7:00
  tomorrow") on its tile and in its chat, instead of going quiet.

## Devices

The same screens on three widths. The rule for each section is one line.

| | Phone | Tablet | Wide browser |
| --- | --- | --- | --- |
| Where | iPhone, Android phone, a browser under 768 px | iPad, Android tablet, a browser from 768 px | a browser from 1280 px |
| Sections | tab bar | sidebar | rail |
| Home | one column | two columns | two columns |
| Chat | list, then the chat | list beside the chat | list beside the chat |
| Lists | lists, then one list | lists beside the open list | the same |
| Calendar | a week strip and the day's entries | the week beside the chosen day in the apps; seven columns in a browser | seven columns, with people beside them |
| Notes | notes, then one note | notes beside the open note | the same |
| Helpers, Safe, Parents, Me | one column | one readable column, 560 pt at most | the same |

On a tablet the sidebar holds every section the person may open, in their
presentation's order, so there is no More. A child's and a young child's
sidebar is the same short list as their tabs plus what their More holds.

Both orientations work on a tablet. A phone stays upright except in a chat's
photo viewer, as in the work app.

## Five people, briefly

**Sarah, a parent.** Opens the app on the school run. Sees one thing waiting
(Digit asks to use the web), today's four entries with a coloured dot for each
person, and the shopping list with a field to add to it. Says "football moved
to five on Thursday" into Ask Nessie.

**Jan, Sarah's father, an other grown-up.** Collects the children on
Wednesdays. Sees today, the shopping list and the family chat. Nothing about
rules, the plan or anybody's helper chats.

**Ema, 15.** Gets the grown-ups' layout. Her own calendar, her to-dos, her
notes, a tutor for chemistry. The once-only line about who can read her helper
chats.

**Tom, 9.** "Hi Tom", Digit and Nessie as two large tiles, "Your jobs: 2 of 5"
with a ring, football at four. Taps Digit, taps "Help me with my homework",
holds the microphone.

**Mia, 6.** Three tabs. Two very large helper tiles and three jobs with
pictures. She cannot yet be read to (see [ideas.md](ideas.md), "Read aloud"),
so until that is built her presentation helps only with size and fewer
choices.
