# Newsletter: campaigns, reports, resends, the builder and the unsubscribe page

Status: design pass over mock data, for Ondrej's review (2026-10-13).
Nothing here is wired to the API; see "What is still mocked". The reference
was Mailchimp's campaign list, report and unsubscribe breakdown, read in his
account on the day; audiences there are Nessie's contact lists.

## What a person can do

- **Clients › Newsletter** is a section of its own in the Clients menu,
  between Inbox and Contacts, with three rows: **Campaigns** (every
  campaign, newest first, with a Drafts / Scheduled / Sent strip and a
  search), **Performance** (how the newsletters do across campaigns) and
  **Settings** (who follows up, where pictures live, what the footer says).
- **New campaign** asks for a name, a list and a starting point: Blank,
  five presets of Nessie's, or a template the team saved. The team's logo is
  already in each preset.
- **A draft** is five rows filled in place — recipients, sender, subject and
  preview text, the email, who follows up — a *Send me a test*, and at the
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

## The data

`newsletter-model.ts` is the shape the API will answer with:

- `Campaign`: name, subject, preview text, sender, `listId`, `agentId`
  (null inherits), `status` draft / scheduled / sending / sent, `content`
  (the block document), `scheduledFor`, `sentAt`, `resend` (`of` the
  original, `newPeople`, `unopened`), `stats`.
- `CampaignStats`: recipients, delivered, bounced, unique and total opens
  and clicks, `unsubscribed { list, all }`, complaints, the first day by
  hour, the links with unique and total clicks, the unsubscribe reasons.
- `RecipientActivity`: a contact id, the outcome (opened, did not open,
  clicked, bounced, unsubscribed), opens, clicks, last activity, and for an
  unsubscribe its scope and reason. **The contact itself is the CRM's**;
  the newsletter stores nothing contact-shaped and a row opens the
  contact's page. Subscription and unsubscribe become facts on the contact
  in the CRM, where the agent and every other surface read them.
- `ContactList` is the other session's `GET /api/comms/contact-lists` row
  (`id`, `name`, `count`, `createdAt`), team-wide.
- `FollowUpSettings`: one default agent and a choice per list; the
  campaign's own choice wins, then the list's, then the default
  (`effectiveAgent`).
- `EmailTemplate`: a preset of Nessie's or one the team saved.

The email (`email-blocks.ts`): a style (font family, text, accent and
background colours) and a column of blocks — logo, heading, text, picture,
button, two columns, divider, space — two deep at most. Every change is a
pure function (`insertBlock`, `moveBlock`, `nudgeBlock`, `updateBlock`,
`duplicateBlock`, `removeBlock`, `updateStyle`), so the canvas, the
designer agent's tools and the tests edit through one door.

## Agents and tools

Everything a person presses is one function in `newsletter-store.ts`
(`createCampaign`, `updateCampaign`, `send`, `schedule`, `unschedule`,
`resendCampaign`, `duplicateCampaign`, `saveTemplate`, `setFollowUp`,
`setPicturesFolder`, `uploadPicture`), and the block functions above. The
MCP tools for agents are these same functions, one tool each, under the
personal-assistant rule that a tool mirrors its route's authorisation
([personal-assistant tools](../standards/personal-assistant-tools.md)):
`newsletter_campaign_create`, `newsletter_campaign_update`,
`newsletter_content_set` (the whole block document, or one block change),
`newsletter_send`, `newsletter_schedule`, `newsletter_resend`,
`newsletter_report_read`, `newsletter_recipients_read`,
`newsletter_template_list` / `_save`. The follow-up agent is woken by
internal events on open, click and unsubscribe, with the contact and the
campaign ([internal events](../standards/internal-events.md)); its home
conversation is where "Open your conversation with Scout" leads. The
newsletter designer beside the canvas is the Agent Designer's chat panel
(`DesignerChat`, given an identity) over the same block functions.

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

## What is still mocked

`newsletter-store.ts` holds the data in memory and every page reads it:
`newsletter-mock-data.ts` seeds a year of Acme Coffee's letters, and a
send settles its report at once (`mockStatsForSend`). Recipients are
generated per campaign. The designer answers with one honest sentence. The
unsubscribe page takes its state from the token's word. The other six
locales carry the English catalog until the wording is settled. The API,
the events, the MCP tools, the sending itself and the Google Fonts
catalogue are all to build.

Run it:

```sh
pnpm --filter @nessie/admin test:e2e:newsletter
```

Pictures land in `e2e/screenshots/newsletter/` (or `NEWSLETTER_SHOTS_DIR`);
`NEWSLETTER_ONLY=name,name` reruns a few screens and `NEWSLETTER_FLOW=0`
skips the two click-throughs. The fixture's query switches are listed at the
top of `admin/e2e/newsletter/fixture.tsx`.
