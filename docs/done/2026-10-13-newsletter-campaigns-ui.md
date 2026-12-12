# Newsletter: campaigns, reports, resends, the builder and the unsubscribe page

Status: built on the API contract (2026-10-14). The design below was drawn
over mock data and reviewed on 2026-10-13; every screen now reads the routes
in [the newsletter standard](../standards/newsletter.md) through
`admin/src/facades/comms-newsletter/hooks.ts`, and "What the real contract
changed" lists where the reviewed pictures had to move. The reference was
Mailchimp's campaign list, report and unsubscribe breakdown, read in Ondrej's
account on the day; audiences there are Nessie's contact lists.

## What a person can do

- **Clients › Newsletter** is a section of its own in the Clients menu,
  between Inbox and Contacts, with three rows: **Campaigns** (every
  campaign, newest first, with a Drafts / Scheduled / Sent strip and a
  search), **Performance** (how the newsletters do across campaigns) and
  **Settings** (who follows up, where pictures live, what the footer says).
- **New campaign** asks for a name, a list and a starting point, in four
  tabs as Mailchimp lays them out: Layouts (Blank, then arrangements — one
  column, 1:2, 1:2:1, 1:3, 1:3:1, a picture beside its text, and banded
  versions — drawn as wireframes), Designs (five finished emails of
  Nessie's, the team's logo already in each), the team's saved templates,
  and a past campaign.
- **A draft** is five rows filled in place — recipients, sender, subject and
  preview text, the email, who follows up — the four it cannot go without
  ticked once done; *Write the email* on an email not begun asks what to
  start from first. Then a *Send me a test*, and at the
  bottom one sentence saying whether it can go beside *Send to 1,840
  people* and *Schedule…*. **Scheduled**, the rows lock until *Unschedule*.
- **The builder** is blocks on the left, the email in the middle as it will
  arrive, the newsletter designer on the right. Drag a block in or press
  it; press a block on the canvas to edit it; the email's font (Google
  Fonts) and colours sit under the blocks. *Preview* shows it at a desktop's
  and a phone's width. *Save as template…* keeps it for next time.
- **A sent campaign** is its report: opened, clicked, unsubscribed and
  bounced against the team's own average, the first 24 hours hour by hour,
  the links people clicked, why people left, and the agent following up.
  **Recipients** lists everyone with what they did; a row opens the contact.
  *Resend…* sends the same email to the people who joined the list since,
  the people who did not open, or both. *Duplicate* starts next month's
  letter from this one.
- **The unsubscribe page** (`/newsletter/unsubscribe/:token`) asks one
  question — just this newsletter, or all mail from the organisation — and
  an optional reason, then offers the way back.

## Every element, and why it is there

Menu: a *Newsletter* section after Inbox, because what the team sends is
not what it receives, with Campaigns, Performance and Settings as its
rows — the three jobs a person comes for, each its own door. No counts:
drafts and scheduled are a strip on the Campaigns page, and a count that is
not news is clutter.

Home, first time: the one title, "Send your first newsletter", the sentence
that says what happens (list, email, Send, who opened, an agent follows up)
and the one button. Nothing else, because nothing else exists yet.

Home, campaigns: the strip *All / Drafts (2) / Scheduled (1) / Sent*, because
a half-written campaign is what a person comes back for and a scheduled one
is what they may want to stop. Search, because twelve months of letters is
more than a screen. The table: the name (the team's) over the subject (the
recipient's); status with its moment ("Sent 1 Oct 2026, 09:30", "Goes out 15
Oct, 09:30"); To, the list and how many; Opened and Clicked as rates, the two
numbers campaigns are compared by; Unsubscribed, what the email cost. A "⋯"
holds Duplicate and, for a draft, Delete. A sent campaign cannot be deleted
from here: it is the record of what went out.

Home, performance: a period strip (3 months, 12 months, all time); four
tiles — opened and clicked on average (the baseline a campaign is judged
by), unsubscribed in the period, people on the lists; one sentence naming
the most opened, the most clicked and the one most people left after; a
line over time, one point per campaign, because a falling line is the thing
a small business most needs to notice; and the ranked table, best to worst,
with *Above average* / *Below average* chips, so the subjects to copy and the
ones to avoid are at the two ends.

Home, settings: *Who follows up* — for every newsletter, then one row per
list, each a dropdown of agents with "Same as every newsletter (Scout)" as
the inherited choice; *Pictures* — the Documents folder, with Change;
*Sending* — the addresses (a link row to Admin › Email addresses, where they
are made) and the postal address, because the law wants it in every footer.

New campaign: name (for the team), list (with counts; "Lists are made under
Contacts" because that is the question a first-time person asks), and the
starting points drawn small but true — a quarter-size render of the real
blocks — so a person picks by look. Blank is one of them.

Draft: each row says what it is for in one line ("The first thing a
recipient reads; most decide here whether to open"). *Who follows up*
offers the inherited agent as the first choice, named with where it comes
from ("Scout, the list's agent"). The content row shows the email small,
pressable for a preview, beside *Write the email* / *Edit the email*. The
footer's sentence is the readiness: "Still needed: a list, a subject." or
"Ready to go to 1,840 people on Newsletter." *Send me a test* exists
because every small business checks its own inbox first. Send asks once,
with the count, the list and "A sent email cannot be taken back."

Builder: the subject line above the canvas, because the body answers it.
*Desktop / Phone* on the canvas, because most newsletters are read on a
phone. Gaps between blocks open while a block is dragged; a Two columns
block has gaps of its own; a Two columns cannot hold another. A selected
block shows move up, move down, duplicate and remove, so a keyboard or a
finger can do what a mouse drags. The footer is fixed and drawn: why they
got it, Unsubscribe, Stop all mail, the postal address — nobody can ship an
email without the way out. Fonts: the whole Google Fonts catalogue,
grouped as Google groups them, with the one line that matters: Gmail and
Outlook show the fallback. Pictures come from the team's folder in
Documents; Upload puts the file there too.

Report: the four tiles answer the four questions. Under each, the
comparison with the team's own average, because 47% means nothing on its
own. The first 24 hours, hour by hour, because the peak says when to send
next time. Links, because they say what people wanted. Why people left,
only when somebody did, with "Too many emails is a reason to send less
often" — the one line that turns a number into an action. Follow-up names
the agent and opens the conversation with it; without one it says where to
choose one. Resent lists the resends; a resend names its original.

Recipients: the outcome strip with counts, search, and one row per person
with what they did, how often, when last, and for someone who left, from
where and why. A row opens the contact in Contacts, because the rest of
their history is there and the newsletter never keeps its own copy.

Unsubscribe page: the organisation's name as the only heading, the email
address so the person knows which one this is about, the two real choices
(this newsletter / all mail), five reasons that feed the report, one
button, and "It takes effect at once." Done offers *Subscribe again*,
because a slip of a finger should not cost a subscriber. An expired link
says how to get a fresh one.

## The journeys a small business needs, and where each one is

| A person wants to… | Where | Status |
| --- | --- | --- |
| Send a first newsletter without reading a manual | Campaigns, first time: one sentence and *New campaign*; a preset; the five rows; *Send to 1,840 people* | Drawn |
| Start from last month's letter | *Duplicate* on any campaign; the row's "⋯" | Drawn |
| Start from a design the team keeps | *Save as template…* in the builder; *Your templates* under New campaign | Drawn |
| Put the logo in without finding the file | the *Team logo* block, in every preset | Drawn |
| Use a brand font and colours | *Email style* under the blocks: Google Fonts, three colours | Drawn |
| Add a picture already used before | *Picture* block › Choose a picture: the Documents folder | Drawn |
| See it as a phone shows it | *Phone* on the canvas; *Preview* › Phone | Drawn |
| Check it in their own inbox first | *Send me a test* | Drawn (mock notice) |
| Send at a better time | *Schedule…*, then *Unschedule* to change anything | Drawn |
| Stop a scheduled send | *Unschedule* in the notice and the footer | Drawn |
| Know whether a campaign did well | the four tiles, each against the team's average | Drawn |
| Know when people read, to pick the next send time | *The first 24 hours* | Drawn |
| See what people wanted | *Links clicked* | Drawn |
| See who clicked, and talk to them | *Recipients* › Clicked; a row opens the contact | Drawn |
| Reach the people the email missed | *Resend…*: joined since, did not open | Drawn |
| Understand why people leave | *Why people left*; *Recipients* › Unsubscribed | Drawn |
| Know which subjects to copy | *Performance* › Best to worst | Drawn |
| Notice fatigue before it costs the list | *Performance* › Over time, and the unsubscribed tile | Drawn |
| Hand the follow-up to an agent | *Who follows up* on a campaign, a list, or everything | Drawn |
| Let a recipient leave cleanly, and come back | the unsubscribe page: scope, reason, *Subscribe again* | Drawn |
| Have an agent write and send the whole thing | the same functions as MCP tools | Documented, not built |
| Segment a list (only customers in Prague) | — | Not in this pass: a list is the segment; make a second list under Contacts |
| A/B test two subjects | — | Not in this pass; *Resend…* with a new subject is the manual form |
| Automate a welcome email to new subscribers | — | Not in this pass: an automation, not a campaign |

## What the real contract changed (2026-10-14)

The approved design stands. These are the places where real data made the
mock's version untrue, and what the screens do instead.

- **Send and Schedule work out the audience first.** The footer's button is
  *Send…*, not *Send to 1,840 people*: 1,840 is the list, and who gets the
  email is only known once the list has been read from the CRM as the person
  sending. The dialog shows the read ("Reading the list: 700 of 1,840"), then
  the exact count and one line per reason people are left out (unsubscribed,
  mail bounced before, no email address, a record the CRM would not show,
  a second record with the same address), and only then its button, *Send to
  1,812 people*. Nobody to send to is said plainly and cannot be confirmed.
  Schedule adds that the audience is fixed now, and that people who join
  before it goes out are who *Resend* is for. If the list moved after it was
  read, the confirm takes the dialog back to reading it, and says why; a CRM
  that could not be read is named, with *Try again*.
- **A test needs no list**: *Send a test to my inbox* is there once the
  sender, the subject and the email are. A picture that has left the
  pictures folder stops a test or a send, and the sentence says so.
- **No postal address** is a note under the rows, linking to Settings, not a
  step that holds the send back.
- **From is a mailbox and a name.** The address is one of the team mailboxes
  the person may send from; with none, the row says so and links to Admin ›
  Email addresses.
- **A draft saves as it changes**: a choice when it is made, a text field
  when it is left or after a short rest. A refusal is said under the control.
- **Scheduled** has no *Send now*: sending needs a draft and a fresh
  audience, so the way is *Unschedule*, then *Send…*. A scheduled campaign is
  not deleted from its page; it is unscheduled first.
- **A campaign going out** says how far it has got ("Sent to 400 of 1,812")
  in the list and on its page, and, when the send has paused, why and when it
  carries on by itself. Rates appear once it has all gone.
- **The report** has no "Marked as spam" (nothing reports it). Under the
  tiles: delivered, the emails the mail server did not take, and who on the
  list was left out and why.
- **Recipients** are the server's pages: the strip and the search are its
  query, "Showing 50 of 1,812" is its total, *Show more* loads the next page.
  A filter is a fact: somebody who opened and then left is under *Opened* and
  *Unsubscribed* both, and rows come by email address.
  Two more outcomes exist while a send is going out: *Not sent yet* and
  *Could not be sent*, with the mail server's own words.
- **Resend** is two steps: the choice and the subject, then — once the
  resend exists as a campaign — its own audience and the send. Left halfway,
  it is a draft in the list, and the dialog says so.
- **Leaving is from a list or from every newsletter**, not from "all mail":
  the report, the recipients and the help rail say *Left this list* and *Left
  every newsletter*.
- **The unsubscribe page never shows a list's name** (it is the team's own
  label): the choices are *This mailing list* and *Every newsletter from
  Acme Coffee*. Links do not expire, so the "expired" state is gone; a link
  that names nobody says it is not valid.
- **A saved template can be deleted** from New campaign, after it asks.
- **A person's record** has a *Newsletters* section when there is something
  to say: an address newsletters skip, why, and the one action that undoes
  it; and the last campaigns they got, each opening its campaign.
- **A contact list's header** has *Send a newsletter to this list*, which
  opens New campaign with that list chosen.

## The data

The contract is `@nessie/schemas` (`newsletter.ts`, `newsletter-email.ts`):
a campaign summary and its `counts`, the report (totals, the first day,
links, reasons, who was skipped, the resend's two counts), recipients a page
at a time, templates, settings, senders, agents, and a record's standing.
**The people are the CRM's**: a recipient names a CRM record by reference,
and a row opens that record's page. A list is the Contacts section's
`GET /api/comms/contact-lists` row.

`newsletter-model.ts` holds only what the pages work out from those types,
kept pure and tested (`admin/test/newsletter-model.test.ts`): rates as a
share of delivered emails, the team's own average and what counts as clearly
above or below it, the home's strip and order, the recipients strip's counts,
and the reasons people were left out, in the order they are shown. Who
follows up (`newsletterEffectiveAgent`) and what a draft still needs
(`newsletterMissingSteps`) are the contract's own functions, so the server
and the page give one answer.

The email is one document, the builder's own; see the standard's "The
email".

## Agents and tools

Everything a person presses is one mutation in
`admin/src/facades/comms-newsletter/hooks.ts` over one route, and each route
is a function in `@nessie/team-admin` that its agent tool calls too
([personal-assistant tools](../standards/personal-assistant-tools.md)); the
standard's "Agents" lists them. The follow-up agent is told what recipients
did in batches ([internal events](../standards/internal-events.md)); its home
conversation is where "Open your conversation with Scout" leads. The
newsletter designer beside the canvas is the Agent Designer's chat panel.

## The naive-user review (2026-10-13)

An Opus reviewer briefed as a roastery owner who had used Mailchimp once
went through every desktop and phone picture. Adopted: the Send button's
"NaN" (a formatted string fed to a number format); recipient strip counts
from the whole send rather than the page of rows, with "Showing 60 of
1,812"; one average on every screen; the Resend dialog's lead ("Nobody who
opened it gets it again"), both audiences ticked, and "In case you missed
it:" prefilled; "When people opened it, counted from the moment it went
out"; the designer's button says *Ask*, the dock says *Open Newsletter
designer*, and its intro says what to type; the font line leads with where
the font shows; the draft's rows stack their control under the words on a
phone; a scheduled campaign's notice says it goes back to a draft, *Send
now* is no longer the filled button, and *Send a test to my inbox* stays
offered; a just-sent campaign says "Sent a few minutes ago. Opens and
clicks come in over the next day." instead of a full report; "Edited 12
Oct" instead of "Draft Draft"; "Last edited …" instead of a block count;
"Check before sending"; what the agent does and that its emails wait for
approval; "Most unsubscribes: “May: too many emails” (15 people)"; "0.4% of
emails delivered"; the unsubscribe page's "Unsubscribing jana@…", "Only
“Newsletter” from Acme Coffee", "no longer gets", and an expired link that
names the address to write to; the schedule dialog names the time zone and
the hour past letters went out; *A past campaign* as a starting point under
New campaign; the Picture block says which folder; totals and last-opened
lines cut from the report; the font sample cut; the "People on your lists"
tile and the "Most opened / most clicked" sentence cut; "Lists are made
under Contacts" said once; the preview and the canvas open on the phone's
width on a phone; a one-click plural for "1 click".

Not adopted, and why:

- A pressable logo box that uploads a logo: the Team logo block is the
  team's own picture (Admin › Team), so every email follows one change; the
  block's settings say so.
- Colour fields without hex: the swatch is first and is the picker; the code
  stays for a brand colour typed from a style guide.
- Closing the help rail after the first visit and one rail per page: the
  rail follows the shared rule (open on a wide screen until closed, one per
  section).
- "Open conversation" on each recipient row: the row opens the contact,
  whose page holds the conversations.
- A reasons line on the Unsubscribed tile: *Why people left* is the section
  under it.
- Unsubscribe links that never expire: a server decision, and the right one
  (an expired link makes people mark spam); noted under Open.

## Decisions taken, and ones Ondrej should make

Taken:

- The section's rows are the three pages, not the campaign states: the
  states are a strip on the Campaigns page, and the Clients menu is already
  long.
- Rates are of delivered emails. Bounces are shown separately.
- "Opened" is a floor: mail apps that block images do not report opens, and
  the help rail says so.
- A sent campaign cannot be deleted; it is the record. A draft can.
- The resend's default choice is the new people on the list; "did not open"
  is a tick, since a few of them read it without an open being counted.
- Follow-up is three levels (campaign, list, everything), with the
  inherited choice always named where it is chosen.
- Pictures come from one Documents folder the team names; uploads go there.
- The footer is fixed and includes both ways out and the postal address.
- The unsubscribe page asks scope first and reason second; the reason is
  optional.

Open:

1. **Who may send.** The design lets any team member send to a team list.
   A "needs approval from an owner" step before Send is one row away if
   wanted.
2. **Sending address.** Senders are the team's addresses from Admin › Email
   addresses; whether a newsletter needs its own verified domain is a
   deliverability decision for the sending infrastructure.
3. **Opens tracking.** A tracking pixel is what every provider does; it is
   also what privacy-minded readers dislike. The help rail's wording
   assumes a pixel.
4. **Google Fonts.** The picker's full catalogue needs the Google Fonts API
   read server-side; the mock holds a shortlist of 76 families.
5. **Resend window.** Mailchimp waits 24 hours before a resend to
   non-openers is offered; the design offers it at once and leaves the
   wait to the person.
6. **Unsubscribe links should not expire.** The page has an expired state
   because a signed token can; the reviewer's point stands that a reader
   who cannot unsubscribe marks spam, so the token should be long-lived.

## Meeting the contact-lists branch

Contact lists land through UnlikeOtherAI/Nessie#1315 (`CommsContactList`,
`CommsContactListMember`, `GET /api/comms/contact-lists`, members through
`GET /api/comms/contacts?listId=<id>`; rules in
[comms contact lists](../standards/comms-contact-lists.md)). When this
branch meets it: the mock `ContactList` rows become that endpoint's; the
list page's header actions in `CommsContactsPage.tsx` (built while
`openList` is set) take "Send a newsletter to this list", a link to
`/comms/newsletter?new=1&list=<id>`; and
`buildClientsMenuModel.tsx` conflicts on its inputs (their `lists`, Lists
heading and Contacts `header.menu`; this branch's Newsletter group) as does
`CommsSidebarNav.tsx`.

## The fixture

`admin/e2e/newsletter/` mounts the same components the routed pages wire,
over an API mocked in the browser: `mock-api.ts` answers `fetch` from a
year of Acme Coffee's letters in the contract's shapes (`mock-data.ts`),
reads every request with the contract's own schemas, and throws a page error
for a request the real API would refuse — so a screen that posts the wrong
shape fails the suite. Audience resolution takes three requests, a send
becomes a campaign going out, and the public unsubscribe routes and the
Documents routes the pictures use are answered too. The record page and the
contact list's door are pictured on the routed admin itself, over the CRM
suite's fixture.

Run it (the ports are this worktree's; see AGENTS.md → "Ports"):

```sh
pnpm --filter @nessie/admin test:e2e:newsletter
```

Pictures land in `e2e/screenshots/newsletter/` (or `NEWSLETTER_SHOTS_DIR`)
at 1280 and 390 px. `NEWSLETTER_ONLY=name,name` reruns a few screens,
`NEWSLETTER_WIDTHS=390` one width, `NEWSLETTER_FLOW=0` skips the journeys
and `NEWSLETTER_IN_CONTEXT=0` the record page and the list's door. The
fixture's query switches, one per state a screen can be in, are listed at the
top of `admin/e2e/newsletter/fixture.tsx`.

The other six locales carry the English catalog until the wording is
translated.
