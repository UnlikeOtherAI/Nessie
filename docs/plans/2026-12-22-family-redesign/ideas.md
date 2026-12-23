# Family redesign: what else would help

Everything considered for families and children, with a verdict on each:
**Now** (built in this redesign on web, iOS and Android), **Next** (worth
building, waits on one named platform capability) or **Declined** (with the
reason). The order inside each group is the order of value.

The test for every idea: would a parent, a grandparent or a nine-year-old use
it in the first week without being shown how? An idea that needs explaining
went to Next or out.

## Now

Twelve changes. Each fixes a finding in [review.md](review.md) or is the
smallest thing that makes the app worth opening daily.

| # | What | Who it is for | Built on |
| --- | --- | --- | --- |
| 1 | **Children and other grown-ups can chat with the family's helpers** | Everyone who is not a parent | A new universal rule on a team agent (F1) |
| 2 | **Three presentations by age** | Children | The stored age band, told to the session (F3) |
| 3 | **Native apps**: every family screen in SwiftUI and Compose, phone and tablet | Everyone | The work app's native sections (F2) |
| 4 | **For you**: one card of what waits on this person | Everyone but the youngest | Alerts, approvals, setup progress (F5, F6) |
| 5 | **Today first**: the day's entries for the whole family, a dot per person | Everyone | The team week read |
| 6 | **A real family calendar**: an entry has a time, a place and people; it opens and can be changed | Everyone | Calendars kept in Nessie (F4) |
| 7 | **Say it**: a microphone on Ask Nessie and on "add to the list" | Parents with their hands full, children who type slowly | Transcription, already in the message box |
| 8 | **Things to tap in an empty helper chat**: "Help me with my homework", "Quiz me", "Tell me a story" | Children | Family copy per helper; sent as the child's own message |
| 9 | **A helper says when it is back** | Children | The hours a parent set, readable by the member they apply to |
| 10 | **Dark at night** | Everyone | A second palette that follows the device (F9) |
| 11 | **Help** in More and on Me | Grown-ups | The family help pages (F7) |
| 12 | **The small faults**: search in Chat, a name that can be changed on Me, the Safe's empty text, one place to choose which calendars show | Everyone | F10 |

## Next

Designed here so the Now screens leave room for them. Each names the one
platform capability it waits on. All of them are universal: the work app
gains the same thing.

### Calendar

| What | Why a family wants it | Waits on |
| --- | --- | --- |
| **Entries that repeat** | School, clubs, bin day and the Wednesday pick-up are most of a family's calendar | Repeating events in Nessie calendars ("Not built" in `nessie-calendars.md`) |
| **A reminder before an entry** | "Leave in 15 minutes" | Reminders on events, delivered through alerts |
| **Say it and it is in the calendar** | "Football every Tuesday at four for Tom" | Nessie's agents writing to Nessie calendars |
| **Photograph a school letter** | The date goes in the calendar, the slip to sign goes in To do, the letter is kept in Notes | The same, plus what exists (to-dos and notes work today, so a letter can already become to-dos) |
| **The school's calendar** | Term dates and inset days without typing | Subscribing to an `.ics` address |
| **Meals for the week** | Dinner on each day; one press puts the ingredients on the shopping list | A second team calendar ("Meals") and the meal helper writing to it |

### Jobs

| What | Why | Waits on |
| --- | --- | --- |
| **Jobs that come back** | "Feed the cat" every day, "Tidy your room" on Saturdays | Repeating tickets |
| **Routines** | Morning and bedtime as a short list with pictures that is new each day | The same |
| **Steps inside a job** | "Pack your PE kit" holds four things | Nothing: ticket checklists exist. Interface work, first after Now |
| **Stars** | A count on a job; a child sees their week's total. No money, no shop | A number on a ticket and a weekly sum. Off unless a parent turns it on for a child |
| **Show it is done** | A child adds a photo when ticking; a parent sees it | Nothing: an item takes an attachment. Interface work |

### Lists and notes

| What | Why | Waits on |
| --- | --- | --- |
| **Lists just for grown-ups** | Present ideas a child must not find | Nothing: a list in the parents' project. Interface work |
| **The usual** | Shopping suggests what the family buys most weeks | A read of a board's completed items by frequency |
| **In the shop** | Large type, grouped by aisle, the screen stays on | Grouping judged by a model, kept on the item |
| **The house book** | Three notes offered when Notes is empty: Emergency contacts, For the sitter, The house (Wi-Fi, bins, alarm) | Nothing: family copy. Interface work |
| **Send the sitter's sheet** | A parent sends a link; the sitter needs no account | Nothing: a document's public link |

### People and devices

| What | Why | Waits on |
| --- | --- | --- |
| **A child signs in without an email** | The largest barrier under 13 (F8) | Managed child accounts in UOA, outside this repository |
| **Who is using this?** | Faces on a shared tablet; a grown-up's account asks for the device's own unlock | Several signed-in accounts exist. The unlock is new and native-only, so the browser cannot offer it |
| **The kitchen board** | A tablet on the wall shows today, shopping and jobs for everyone and nothing private | A display session that can read shared things and open nothing else |
| **A sitter or grandparent who sees only some things** | Today's plan and the shopping list, never the family chat | Project guests (live since 21 December) and the family's lists and calendar being separate projects, which they are not |
| **Ask a parent** | "Can I go to Sam's on Friday?" with Yes and No for the parent | A question card any member can send. Cards exist; a member-made one does not |

### Helpers

| What | Why | Waits on |
| --- | --- | --- |
| **Read aloud** | A child who cannot read hears the answer. Without it the youngest presentation is only larger | A "Read aloud" action on a message, using the device's own speech on all three platforms |
| **The week ahead** | Every Sunday evening Nessie posts next week in the family chat | Nothing new: a scheduled message. Offered as a setup step |
| **A list of reminders** | "Remind Tom at four to feed the cat" can be seen and cancelled | A person reading the reminders they asked for (the list is for admins today) |
| **Nessie answers "how do I…?"** | The help tools are withheld in a family | A guide for the family interface behind the same two tools |
| **Talk to Nessie** | A grown-up cooking, hands full | Nothing: live voice exists. Grown-ups only (see Declined) |

### The Safe

| What | Why | Waits on |
| --- | --- | --- |
| **Expiry dates** | "Tom's passport runs out in three months" | A date on a document and a reminder from it |

## Declined

| What | Why not |
| --- | --- |
| **Where everyone is** (location) | A tracking product is a different promise from "help the family run". It also needs background location on a child's phone, which is the hardest permission to justify to a store and to a teenager |
| **Pocket money with balances** | It becomes a bank the moment a child is owed something. Stars count effort without holding value |
| **Photo albums** | Phones already do it better, and it is storage cost with no helper in it |
| **Friends outside the family** | A child's chat with people a parent did not invite is a safeguarding product of its own. Chats stay inside the family |
| **Streaks and daily nudges for children** | They raise use and nothing else. A child's Home never counts days in a row and the app sends a child no notification that is not from a person or an entry in their day |
| **Live voice calls for children** | A call is one long turn: nobody has checked that the safeguarding rules and a helper's hours hold in the middle of one, and it is charged by the minute. Voice notes and read aloud cover what a child needs |
| **A parent's live feed of a child's messages** | Parents can already read a child's helper chats. Pushing each message to a parent's phone turns reading into watching, and the child was told "can read", not "is told at once" |
| **A setting for which presentation a child gets** | The age a parent recorded already decides it. A second answer to the same question is a setting nobody finds |

## What this asks of the platform

The Now list needs three universal changes. They are specified in
[build.md](build.md):

1. A team agent can be opened one to one by the people of its team.
2. A supervised member's session carries its own age band, and a member can
   read the hours and helpers that apply to them.
3. The team has one calendar of its own that every member reads and changes
   (the routes exist; the family needs the calendar made with the team).

The Next list reduces to six platform capabilities, in the order a family
would feel them: repeating events and reminders, agents writing to Nessie
calendars, repeating tickets, read aloud, a member's own reminders, and
managed child accounts in UOA.
