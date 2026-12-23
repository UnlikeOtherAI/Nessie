# Family redesign: the screens

Each screen once, for web, iOS and Android. Who gets which presentation is in
[people.md](people.md). Mockups: [mockups/](mockups/).

A screen is described by what it answers, its blocks top to bottom, its states
and what each press does. "Phone" is an iPhone, an Android phone and a browser
under 768 px. "Tablet" is an iPad, an Android tablet and a browser from 768 px.

## Look

- **Colours** stay: paper `#fff7ec`, ink `#0b172a`, blue `#0266fa`, green,
  sun, pink. A dark set joins them and follows the device: paper `#12161f`,
  card `#1b2130`, ink `#f3efe7`, muted `#9aa3b5`, blue `#5b9dff`. On native the
  two sets are the family theme given to the mobile design system's three
  scopes (content, navigation, bar), which the app already seeds for the
  family build.
- **A colour for each person.** Six: orange, blue, green, violet, pink, sun,
  given in the order people joined, as today. It is the ring on a picture, the
  dot on a calendar entry and the edge of a job. It never carries meaning alone:
  the name or the picture is always beside it.
- **Type.** The web keeps its rounded system font. The native apps use the
  platform's own font (San Francisco, Roboto): Android has no rounded system
  font, and the two apps must match.
- **Pictures over icons** wherever a person or a helper is meant. Helpers keep
  their portraits. Empty states keep one plain sentence and one button.
- **Cards** hold one subject each, with the title as a link to the section
  that owns it. Radius, spacing and shadow come from the tokens on every
  platform.

## Navigation

| | Phone | Tablet | Wide browser |
| --- | --- | --- | --- |
| Sections | tab bar, five at most | sidebar | rail |
| A list and its item | list, then the item pushed | side by side | side by side |
| Back | the system's | the system's; none at a section's root | the browser's |
| Make something | a button in the top bar, or the field on the card | the same | the same |

The order of sections is the person's presentation's
([people.md](people.md), "Phone tabs"). Tapping the picture in the top bar of
Home opens Me on every device.

Every screen has an address under `/family`, so a link, a notification and
Nessie's own page tools open the same place on all three platforms.

## Home (`/family`)

Answers: what needs me, and what is happening today.

**Grown-up**

1. Greeting, date and family name. A bell with a count when For you holds
   unread alerts; the person's picture.
2. **Ask Nessie**: a field, a microphone and a paperclip. Send opens the
   person's chat with Nessie with the words, the voice note or the photo as
   their own message.
3. **For you**: rows that wait on this person, newest first, each with its one
   action on the row ("Allow", "Open", "Finish"). Absent when empty.
4. **Today**: entries in time order, whole-day ones first, a dot and a first
   name for who each is for. "Add" opens a new entry on today. After the last
   entry of the day, the first three of tomorrow under "Tomorrow". Empty:
   "Nothing on today" and Add.
5. **Shopping**: up to five items to tick, a field to add one, the count in
   the title.
6. **To do**: up to five, mine and nobody's, overdue first.
7. **Children** (parents): each child with their picture, jobs done today
   ("3 of 5") and their helper chats today. A press opens the child's page.
8. **From your helpers**: the newest reply from each helper chat that moved
   since the person last looked.

Tablet and wide: 1 to 3 full width, then two columns (Today and Children on
the left; Shopping, To do and From your helpers on the right).

**Child**

1. "Hi Tom" and his picture.
2. **Helpers**: a tile for each helper he may use, Nessie last. A tile is the
   portrait, the name and the job. Closed helpers stay visible and say when
   they are back.
3. **Your jobs**: his open to-dos as large tick rows with a ring "2 of 5" in
   the title. All done: "All done for today" and the family mascot.
4. **Today**: his entries and the ones for everyone.
5. **For you**: the same card, short.
6. "Add to the shopping list": one field.

**Young child**: 1, 2 and 3 of the child's Home, with three jobs at most and
"Today" as up to three rows.

States, every card by itself: loading (a skeleton of its own shape), failed
("Could not load" and Try again), empty (a sentence and its one action).

## Chat (`/family/chat`)

Unchanged in what it does: the family chat, group chats and one-to-one chats
with people, Nessie and helpers, on the shared conversation surface. Changed:

- **Search** in the top bar finds messages in the person's chats.
- **An empty chat with a helper** offers three things to tap, written for that
  helper. A tap sends it as the person's own message. For a child they are the
  first thing on the screen; for a grown-up they sit above the message box.
- **New chat** offers every helper the person may chat with, which after F1 is
  every allowed helper and not only Nessie.
- A helper outside its hours shows "Back tomorrow at 7:00" under its name in
  the list and in the chat's top bar.
- Native: the chat list and the conversation are the work app's native chat
  screens under the family theme, with the family's plain message box.

## Helpers (`/family/helpers`)

Answers: who can help us, and what may each do.

- **Yours**: the helpers the family has, as portrait tiles. A press opens the
  helper: its job in one sentence, **Chat**, and for a parent what it may do
  (lists, calendar, the web, email), its hours, who may use it, its email
  address, rename and remove.
- **More helpers** (parents): the ones not yet added, each with "Add".
- A child sees only the helpers they may use and only Chat.

## Lists (`/family/lists`)

Answers: what do we need, and who is doing what.

- Lists in order: Shopping, To do, then the family's own. A child sees
  "Your jobs" first: To do narrowed to them.
- One list: a field to add at the top (with a microphone), open items with a
  tick, a person's picture and a date where given, then "Done" folded.
- An item opens as a sheet: name, who, when, a note, a photo, Remove.
- Ticking strikes the item and leaves it in place until the list is left.

## Calendar (`/family/calendar`)

Answers: what is on, for whom.

- **Phone**: a strip of seven days with a dot under each day that has
  something; under it the chosen day's entries in time order. Swiping the strip
  moves a week.
- **Tablet apps**: the week as a list of days on the left, the chosen day on
  the right.
- **Browser from 768 px**: the week as seven columns, people beside it to show
  or hide.
- **An entry** shows its time, title, place and who it is for. A press opens
  it: the same facts, notes, **Edit** and **Remove** where the person may
  change it. An entry from a connected Google or Outlook calendar opens
  read-only and says where it lives.
- **Add** makes an entry on the family's calendar: what, which day, a time or
  the whole day, where, who it is for (pictures to tap; "Everyone"), a note.
  It is no longer a to-do.
- A to-do with a date still shows on its day, with a tick.
- **Your calendar**, one place: under the picture on this page, a person
  connects their own calendar and chooses how much the family sees of it.

## Notes (`/family/notes`)

Unchanged apart from layout: the family's notes and the person's own, a note
opens beside the list on a tablet. Native: the list and a readable note; the
editor opens the web editor in place, as documents do in the work app.

## Safe (`/family/safe`)

Unchanged in what it does. The empty text is written for whoever reads it.
Native: logins and documents as lists; showing a password asks for the device's
unlock and then for the server's own check, in that order.

## Parents (`/family/parents`)

Answers: who is in the family, and what may each child do.

- **People**: everyone with their picture, colour and role; Invite.
- **A child's page**: age, the helpers they may use, helper hours, house
  rules, their chats with helpers, what helpers remember about them.
- **Plan**: what the family pays and how to change it, in the family's words,
  on the family's page. The work billing screen is no longer shown.

## Me (`/family/me`)

Picture, name (now changeable), language, connections, signed-in accounts,
Help, sign out.

## Setup (`/family/setup`)

Unchanged steps. It is reached from its row in For you instead of a card of
its own.

## Help

"Help" in More and on Me opens the family help pages in the app.

## What every screen owes

- The three presentations where it differs, and both themes.
- Loading, empty and failed states of its own.
- English and Czech.
- The same address, the same actions and the same states on web, iOS and
  Android.
- Every action reachable by keyboard on the web and by the screen reader on
  all three, with a name that says what it does.
