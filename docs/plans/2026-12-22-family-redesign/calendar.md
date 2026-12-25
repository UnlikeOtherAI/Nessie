# Family redesign: the calendar

The calendar is the screen the family section stands on. This is the direction
for it on the web, iPhone, iPad, Android phones and tablets. It replaces the
Calendar section of [design.md](design.md).

It was argued in two rounds on 2026-12-22 with three outside reviewers (GPT-6.3
Astra, Grok 4.7 and Gemini Neon), each given the same brief and the research in
[competition.md](competition.md). Where they differed, the choice and the
reason are given. After round two all three accepted the direction, with the
changes folded in below.

## The first rule

All three reviewers named the same risk without being asked: **a calendar that
looks complete, or certain, and is not.** A filter somebody forgot, a week that
was read an hour ago, a day folded shut, a wrong name on a tidy row. A family
acts on what this screen says. So the screen always says whose week it shows,
when it was last checked, and what it is unsure of.

## The page

1. **Seven days from today.** One list: Today, Tomorrow, then the next five
   days. Today and Tomorrow always have a heading, also when empty. Later empty
   days fold into one line that can be pressed to add. A week that starts on
   Monday shrinks to nothing by Saturday; on a Sunday evening a parent needs
   Monday.
2. **A strip of those seven days** above the list: a dot for each person who
   has something that day, four at most, then "+". Arrows move seven days,
   "Today" comes back. The title opens a month with the same dots, only to
   jump far ahead.
3. **Faces to choose whose week.** Everyone, then each member with their first
   name, in their colour. Choosing Tom keeps the whole family's entries, turns
   the heading into "Tom's week" and is never remembered: the page always
   opens on Everyone.
4. **A row** is the time from and until, or "All day"; the title; the place if
   there is one; and the faces of the people it is for. No coloured edge: an
   entry for three people has no one colour, so the colour stays on the faces.
   An entry from somebody's Google or Outlook calendar is quieter and says
   whose it is ("Sarah's Google"). A to-do with a date has a tick.
5. **Wide screens** show the same seven days across the width: Today first and
   larger, the other days that have something beside it, empty ones folded. A
   wide browser adds a rail with the faces, the month and when the calendar was
   last checked. Nothing gets a pane of its own: an entry and Add open as a
   sheet. The seven equal columns are gone; five of them said "Nothing on".
6. **When it was last checked, and what it covers**, is always on the page:
   "Last checked 14:02. The family calendar and Sarah's Google calendar." With
   nothing connected it says "The family calendar only", so a quiet week is
   never mistaken for everybody's whole week. The page checks again on return
   to the app and every few minutes while it is open. If a check fails, or a
   connected calendar is failing, the line becomes a notice with the last good
   time, the calendar's name and Retry. (One reviewer wanted a standing notice
   for each person who has connected nothing; in most families that is every
   child, so the line says what is covered instead of who is missing.)
7. **A clash is a sentence** at the entries it concerns: "Tom has football and
   the dentist at the same time, 16:00 to 17:30". It counts busy time from a
   connected calendar without showing more than its owner shares. Whole days
   do not clash.
8. **Connecting your own calendar**, and what the family sees of it, move
   behind one "Calendar settings" button. The "Whose week this is" card goes:
   it was a legend that mostly said who had connected nothing.

## Adding

9. **Add opens the form at once**, with the cursor in What. Then When: Today,
   Tomorrow, or a day; the whole day until "Add a time", then a start and an
   end an hour later, both in view. Then Who, then Where. Under More: a last
   day, repeating, a note. Two reviewers wanted the form first and one the
   sentence first; the form is instant and the sentence costs a wait.
10. **Who is never filled in silently.** When a person is chosen above, it is
    them. A child's own entry is the child's. Otherwise the faces are shown,
    Everyone first, and Save waits for one press. "Everyone" by default puts
    nobody in charge; "me" by default is wrong whenever a parent adds for a
    child.
11. **After saving** the sheet closes, the list moves to that day, the new row
    stays marked until the next press, and "Added · Undo" shows. A new clash is
    said there and then. The chosen face stays unless it would hide the new
    entry.
12. **From a photo or in your own words**, at the top of the same sheet. The
    family's helper answers with proposals in the same form. Each shows where
    it came from (the sentence, or the part of the photo), the weekday beside
    the date, and anything it is unsure of marked and left unticked. A list
    says what could not be read. A proposal that matches an entry already
    there says so. Nothing is saved without a press on that proposal, and a
    batch stays open, each one marked "Added" with Undo, until Done.

## Children

13. **Under 8**: one screen, reached from the card on Home: now, next, and
    tomorrow behind a button. Large cards with the faces of who is involved, a
    sun or a moon for the part of the day, the time in words. A press reads the
    card aloud. No adding: "Ask a grown-up" by voice into the family chat. The
    faces of the grown-ups who can see the calendar are shown, and read aloud.
14. **8 to 12**: "My week". Today and tomorrow large, then the other five days
    as a short list; only their entries and the whole family's; their to-dos
    with a tick. They may add: Who is themselves, and above Save the grown-ups
    who will see it are named ("Mum and Jo can see this"), never "your
    parents".
15. **13 and over** get the grown-up page.
16. **Children's pages are always light and warm**, whatever the device is set
    to. The owner found the dark look wrong for a child. The system's own
    settings for larger text, inverted colours and less motion still apply.
    One reviewer would have followed the device; the owner's judgement decides.

## Order of work

**In this change** (no server work): 1 to 8, 9 to 11, 13 to 16.

**Next, with server work**, in this order:

1. **Repeating entries**: every week on this weekday, optionally until a date;
   a change or a removal asks "only this one" or "this and all later ones".
   Most of a family's calendar repeats, so this is the first addition.
2. **From a photo or in your own words** (12).
3. **Who takes, who collects**: two optional grown-ups on a child's entry,
   shown in that grown-up's own day and counted in clashes. One field would be
   wrong half the time.
4. **Reminders a person chooses**, and an evening look-ahead in the family
   chat.
5. **Search**.
6. A parent's **"something to look forward to"** mark, which gives a child
   "3 sleeps until Grandma comes"; a picture chosen for an entry.
7. **"Tell the family"** after an entry moves or is cancelled.
8. A **kitchen view** that stays on everyone's week.

## As built

The web calendar follows the direction above. Where it differs, or where the
direction left a choice open, this is what was built and why. iOS and Android
follow the same decisions.

- **Jumping far ahead** (2, 5) opens the device's own date picker from the
  dates between the arrows. It has no dots: a month of dots needs a month of
  every calendar read at once, and the family's own question is nearly always
  inside the next two weeks. A month with dots can come with repeating
  entries, when a month has a pattern worth seeing.
- **An entry from somebody's own calendar** (4) says "Sarah's own calendar",
  not "Sarah's Google". The server tells a reader which provider only for
  their own account. The line that says what the week covers names them the
  same way: "the family calendar, your own calendar and Tom's calendar".
- **Who** (10): Add stays enabled. Pressed with nobody chosen, it writes
  nothing and says "Choose who it's for." under the faces, which is where the
  answer goes. A button that is greyed out does not say why.
- **"Added · Undo"** (11) is a bar above the list, not a toast. It stays until
  the next press anywhere else, so a parent who looked away still finds it.
- **A young child's day** (13) lists everything still to come today, not only
  now and next: three or four cards fit one screen, and "what else?" is the
  next question a child asks. "Ask a grown-up" opens the family chat, where
  the microphone already is.
- **Who can see** (13, 14) names everyone else in the family, by first name,
  not only the grown-ups. Every member reads the family calendar, so naming
  only parents would be untrue.
- **One colour for each person** in the family, the same on every screen.
  Colours are given in a fixed order of the people, not "the reader first" as
  a work team does, so Tom is the same colour on the kitchen tablet and on his
  mother's phone.
- **The calendar checks again** when the page comes back into view and every
  five minutes while it is open.

Checked by `admin/test/family-calendar-week.test.ts` (the model) and the
browser journey `admin/e2e/family-calendar/run.mjs` (a parent, a child of 10
to 12 and a child of 6 to 7 against the real API).

### On iPhone, iPad and Android

The same screen, drawn from the mobile design system's parts and nothing new
(`ios/Family/FamilyWeek*.swift`, `FamilyYoungDayPage.swift`, and the same
names in Kotlin). Where a part does not exist there, the native screen says
the same thing another way:

| On the web | In the apps | Why |
| --- | --- | --- |
| A colour for each person on their entries | The person's face on the entry, tinted | The design system has no person colours yet; they are proposed, not approved |
| Dots under a day for each person with something on | A count on the day's tab | Same reason |
| "All day" as a tick box | A switch | The platform's control for on and off |
| "Added · Undo" stays until the next press | A notice with Undo for 20 seconds, and "Just added" on the entry until the next press | The design system's notice leaves by itself |
| The date between the arrows opens a picker | The same, through the design system's date field | |
| "Today" as a button beside the arrows | In the top bar, only after the week was moved: words on iOS, a calendar icon on Android | Where each platform puts a screen's actions |
| Choosing a day pins it to the top | iOS pins it; Android scrolls until the day is in view | Compose's list brings a row into view, it does not place it |
| Calendar settings in the page | A row that opens the web page | Connecting a calendar is a browser sign-in |
| Read aloud | Follows the mute switch on iOS and the media volume on Android | Each platform's own speech |

A tablet lays the days out in columns. Neither app is told when somebody else
changes the calendar: it reads again on return and every five minutes, as the
web does.

Checked by walking the real screens over one example family
([how](../../testing/focused-gates/family-native.md)): a probe app on an
iPhone and an iPad simulator (`mobile/test/family-native`), and the pages
probe on an Android phone and tablet emulator (`mobile/test/android-pages`).

## Refused

Adverts. A helper that saves to the calendar by itself. Notifications sent to
bring people back, as distinct from reminders a person chose. Supervision a
child is not told about.

## The first things to test with a real family

- Leave a tablet open, have one parent move swimming by an hour on a phone,
  then ask the other parent and a child, separately, when they need to leave.
- Give a parent a real school letter with several dates, one of them unclear
  and one overlapping the other parent's busy time. Have them add it from a
  photo, then ask both parents and a child to read the week.
