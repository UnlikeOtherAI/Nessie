# Clients: the first-time person's review

Status: review and first refinement pass, 10 October 2026, on the user's
direction to look at the whole Clients section as a brand-new person would,
in the browser, and to start refining it rather than only report. What
changed is marked **Changed**; what is proposed and not built is marked
**Proposed**, with its home and doorways named so it can be built without a
second design round (AGENTS.md Rule zero). The section's contracts stay in
[the Clients plan](2026-09-28-comms/overview.md); this document records the
review and the decisions it produced.

## 1. How the review was done

The hosted admin was walked at 1280×800 and 390 px as the owner of a team
with nothing set up — no channel, no CRM, no contacts — because that is what
every new organisation is on its first day: Dashboard, Inbox, Contacts,
Records, Businesses, Locations, Mailboxes, and Admin › Channels, Saved
replies and Customer records. The pages' sources and the plan chapters were
read beside the screens. The product direction the user gave during the walk
frames every judgement below:

- Channels (email, WhatsApp, SMS, Facebook, Instagram) are set up, and agents
  route each conversation to a person or answer it themselves, from the
  team's documentation.
- Sales runs through the same section. Sales Nerd — a sibling product on the
  same UOA users and teams — supplies batches of prospects by region; agents
  prepare a strategy for each; a dossier on each prospect lives in Clients;
  the whole thing is seamless. The link between the two products is given
  and out of scope here; the interface is in scope.
- Clients is to become a paid add-on with a month's trial, met with an
  introduction overlay on first entry. The gating is not built now; the
  interface is.
- Every element on a screen must justify itself, and nothing may read as
  filler ([the UI design skill](../../skills/ui-design/SKILL.md) §2).

## 2. What a new person met

Every screen was technically correct and told the person nothing about what
to do. Ranked by how much it costs a first-time person:

1. **The home was a wall of zeros.** Dashboard: "Last updated now", "Time
   zone · Europe/London (GMT+01:00)", Refresh, "Connect a CRM to see lifecycle
   stages", an Inbox card with Open (0) / Assigned (0) / Unassigned (0),
   "Page 1 of 1", View all, a Team members card with a status filter over
   "No team members yet", and a chart of nothing. Nothing said what Clients
   is, that agents can answer, or where to start. The one doorway, Set up
   CRM, led to the most technical page in the section.
2. **Every list was a dead end.** Inbox: "No conversations match this view"
   — a filter message when the real fact is that no channel exists. Contacts:
   a search field, a sort, Import, Fields and Add client over "No contacts
   yet". Records: "Set up a CRM for this team before adding clients" under a
   header still offering Add client, Import and Fields. Businesses: a team
   select with one team, a search, "No records found", Fields, Add business.
   Locations: the same with nothing at all to do. Mailboxes: "No connected
   email accounts are available to you."
3. **Set-up spoke in developer words.** Customer CRM: "Customer object
   type: person", "Display name attribute: name", "Email attribute
   (optional)", "Save CRM choice". Saved replies: "This team has no Knowledge
   space for replies — Create team space". Nobody setting up a sales inbox
   knows what an object type or a Knowledge space is, and nobody needs to.
4. **Words did not agree with each other.** Add *client* on a page called
   *Contacts* under a menu whose plus says Add *contact*; *CRM records*
   beside *All*; a section called *Clients* whose Admin group was *Client
   tools*; *Customer records* in Admin for a page titled *Customer CRM*.
5. **The menu listed furniture.** Mailboxes for a person with no mailbox;
   Merge suggestions greyed at zero; Locations at the top level, a concept a
   new business has no use for on day one; two lists of people (All, CRM
   records) with no way to tell them apart.
6. **Set-up lived in another section with no way back.** Set up CRM and
   Connect a channel jumped from Clients into Admin, where the whole menu
   changes, and Back read "Back to Admin" rather than returning to the
   Dashboard the person left.
7. **Nothing explained the words anywhere.** Inbox, Channel, Lifecycle,
   Records, Merge suggestions, Mailboxes, Saved replies — no help rail, no
   definitions, while the Computers page already has the pattern.

## 3. The journey as it now stands

A person opens Clients from the rail. The section forwards to the Dashboard,
as before.

**First time** — no channel the person can see (`clients-setup-state.ts`):

1. An introduction (`ClientsIntroDialog`) says in three lines what the
   section does: one inbox across every channel; agents that answer from the
   team's documents and saved replies within the role set per channel; the
   people and businesses behind the conversations, in Nessie or HubSpot. One
   choice follows, *Try Clients free for a month* or *Not now*. Both land on
   the steps; the overlay is remembered in the browser and never shown
   twice.
2. The Dashboard shows the three setup steps (`ClientsSetupGuide`) where
   the cards will be, each ending in the control that does it. Connect a
   channel opens the same Add channel dialog Admin uses, in place. Decide who
   answers names the three agent roles the channel page already offers and
   links to the first channel's page, to Docs and to Saved replies. Keep
   customer records sets Nessie's own records up in one press or opens
   HubSpot with the choice made. Done steps show a check.
3. The help rail (`ClientsHelpRail`) stands beside it and says what the
   words mean. It closes to one button and remembers the choice.

**Returning** — a channel exists: the Dashboard's cards, with one "Updated 2
minutes ago" beside Refresh, no time zone, no pager on a single page. The
help rail is still there, closed or open as the person left it.

**Every list says why it is empty and what to do.** The Inbox tells
no-channel ("No channels are connected yet…", Add channel in place),
narrowed-away ("No conversations match this view") and nothing-waiting
("Nothing is waiting…") apart. Contacts offers Add contact once a CRM exists
and the home otherwise; Add contact, Import and Fields are not drawn until
there is a CRM to write to. Records, Businesses and Locations say what the
word means and offer the next step, with Set up records where no CRM
exists; a team select of one is not drawn. Mailboxes explains a mailbox read
as yourself and offers Connect a mailbox. Admin › Clients › Channels widens
its list column into the explanation and Add channel instead of "Select a
channel" beside nothing.

**Set-up pages speak plainly.** Customer records asks *Nessie records or
HubSpot?* in two sentences and keeps the DeepCRM field names under *Record
field names*, a fold that opens itself only for a custom mapping or a refused
field. Saved replies opens with one line saying what they are and how `/`
inserts one, and asks to create *the replies space* rather than a Knowledge
space. Back from any of the three set-up pages returns to the screen that
opened it (`parent: 'origin'` in the registry), Dashboard or Admin.

**The menu draws only rows that open onto something.** Mailboxes only for a
reader with a mailbox of their own; Merge suggestions only while one is open,
under Contacts with its count; Locations under Businesses; *Records* in place
of *CRM records*; Admin's group is *Clients*, like the section.

## 4. Navigation and consistency

The structure matches what a person who has used a helpdesk or a CRM
expects, and that was kept: a Dashboard, an Inbox with All / Mine /
Unassigned, Contacts, Businesses, and set-up in the administration area
(Respond.io, Intercom and HubSpot all keep settings apart from the work).
The three defects were dead rows, jumps with no return, and labels that
disagreed; all three are fixed above. Two things were deliberately left:

- **Set-up stays in Admin.** The user moved it there on 2026-09-30, and
  one home for configuration is right. Reaching it from the Dashboard and
  the empty states, with Back returning, is the in-context doorway Rule zero
  asks for; a second Settings row in the Clients menu would be the duplicate
  navigation the user asked not to have.
- **Dashboard stays the home.** A person at work wants the queue and the
  team at a glance; a first-time person needs the steps. One page carries
  both states, which is the UI skill's first rule.

**Phone (390 px).** The `/comms` root is the menu, as the shells require;
the Dashboard's steps stack under the header; the introduction fits the
dialog's phone geometry; the help rail is a drawer. See §7 for the pictures.

## 5. The email client, and why it is there

Two different things wore one word. A **shared mailbox** connected in
Company connections and added as a channel is a *team* door: its messages
are conversations in the Inbox, assigned and answered by anyone, with
agents. The **Mailboxes** reader at `/mail` is a *personal* door: a mailbox
somebody connected as themselves — their Gmail — read and answered here as
themselves, with nothing shared. The second is useful to the person who has
one and meaningless to everyone else, which is why its row was a dead end on
every new team. The decision: keep the reader where it is, draw its row only
for a reader who has a mailbox, and say the difference in one sentence in the
help rail and on the empty page. The setup step for channels says the shared
mailbox route; the account menu and Your settings keep the personal one.

## 6. Businesses, prospects and clients — Proposed

Today a *business* is a CRM record with a lifecycle stage, listed under
Businesses, with Locations and People as its tabs. That is the right
skeleton for sales; what it lacks is the prospect's journey through it. The
proposal, in the words of the direction given:

- **A prospect is a business at the first lifecycle stage.** No second
  object. Sales Nerd's batches arrive as businesses with the stage the CRM
  names first (*Lead* / *Prospect*), their region on the record, and the
  Sales Nerd workspace as their source — one owning source per business, as
  external sources already pin one owning board for tickets.
- **Home: Businesses.** The list gains the CRM's lifecycle stages as
  filters, the way Contacts already has them, and a *Request prospects*
  action for a team whose Sales Nerd workspace is linked: region, how many,
  what you sell (prefilled from the seller profile Sales Nerd already holds).
  The request is a Sales Nerd job; the batch lands as businesses when it is
  done, and the list says so in a notice ("12 prospects arrived from Sales
  Nerd for Brno").
- **The dossier is a document on the business.** Sales Nerd's research —
  findings, evidence, sales angles — is written as a Docs page in the team's
  space and linked from the business's page as its *Dossier* tab, which is
  where a person is standing when they ask "what do we know?". Agents read
  it the way they read every other document; the strategy an agent prepares
  is the same document's next section, or a second page beside it, never a
  third store.
- **Doorways where the question arises.** A conversation whose contact is
  linked to a business shows the business and its stage in the customer
  panel, with the dossier one press away. A business's page shows its open
  conversations. The Dashboard's Lifecycle row already opens each stage.
- **Sorting** stays the lists' own: last seen or name for contacts; name,
  stage and last activity for businesses; nothing bespoke.

Nothing of this is built. It needs a Sales Nerd job contract (request a
batch, deliver businesses and dossiers), the source pin on a business record,
and the Dossier tab; the home and doorways are named above so the build
starts from them.

## 6a. The Inbox beside Respond.io's

The user opened their Respond.io workspace in the pane with the instruction
that the Inbox is to be as close to it as possible, and that the lifecycle
stages seen there (New trial, Onboarding, …) are that team's own
configuration, as Nessie's are the team's CRM's. Read side by side at the
same width:

| Respond.io | Nessie today | Decision |
| --- | --- | --- |
| Inbox nav: All, Mine, Collaborations, Unassigned, Incoming calls; Lifecycle stages as conversation filters; Team inbox per team; Custom inbox per channel and saved views | Clients menu: All, Mine, Unassigned; Teams; Accounts (one queue per channel); Lifecycle stages under Contacts | Same shape. **Built (2026-10-11):** lifecycle stages as Inbox filters — a Lifecycle heading under Accounts with each stage's open conversations, `GET /api/comms/conversations?stage=` and a stage chip ([inbox](2026-09-28-comms/inbox.md) §2, §6). Saved views were always a later slice; Collaborations and Calls have no Nessie concept. |
| List header: Chats/Calls tabs; one **Open, Newest** menu; an **Unreplied** switch; search | `Inbox · All`; a state menu; a sort icon; search | **Changed:** one *Open, Newest* control whose menu holds the state and the sort, and an *Unreplied* switch beside search. The switch independently narrows to outstanding incoming replies; off includes replied and unreplied within the chosen status. |
| Row: avatar with channel badge; name; time; ↙/↗ preview; **lifecycle pill** (emoji + stage); unread badge; assignee avatar | The same, with the **topic pill** and the reply wait where the stage is | **Built (2026-10-11):** the contact's lifecycle stage as a pill in its stage's tone, a per-person unread count as an accent badge with bold unread rows, the arrow only on a customer's message, Respond.io's times, and the topic pill only for email ([inbox](2026-09-28-comms/inbox.md) §2). The stage carries no emoji: CRM stages have none. |
| Conversation header: avatar, name, lifecycle chip, assignee picker, collaborators, search, snooze, call, ⋯ | avatar, name, topic · state · wait, assignee picker, Resolve, customer details, ⋯ | Equivalent for what Nessie supports; the chip joins when the row carries the stage. |
| Composer: channel selector top-left, **AI Assist** top-right, "/ snippets, $ variables, : emoji", toolbar, send; **Add comment** and **Summarize** under it | Reply / Internal note tabs, sender and recipient, `/` saved replies, send | Equivalent; AI Assist and Summarize are the agent-reply slice ([inbox](2026-09-28-comms/inbox.md) §1 Out of scope), Add comment is the Internal note tab. |
| Empty reader: an illustration, "Looks like your inbox is empty", "You can respond here once new messages arrive" | "Select a conversation", or nothing beside a queue that explains itself | Kept: the sentence that says *why* belongs in the list. |

## 7. Verification

Everything ran on Maxis (the user's build host), on a worktree of this
branch, against a fresh migrated Postgres reached over an SSH tunnel; the
browser pane on Minis reached Maxis's dev servers over the same tunnel.

- **Typecheck, unit tests, lint, translations.** The admin typecheck passes;
  the full admin unit suite through Turbo passes (every file, including the
  menu model, the menu render, the Admin menu model, the dashboard formatters
  and the mutation-feedback ratchet, which the one-press records set-up now
  satisfies with its own `onError`); admin lint passes; `pnpm
  lint:translations` passes for all seven locales.
- **Browser, by hand, signed in as a fresh owner on a team with nothing set
  up.** At 1280×800: the introduction over the Dashboard, *Try Clients free
  for a month* landing on the three steps beside the open help rail, *Not now*
  landing on the same steps and staying dismissed after a reload; the Inbox
  with its no-channel sentence and *Add channel* and no "Select a
  conversation" beside it; Contacts, Records, Businesses and Locations each
  with their sentence and doorway and no dead search, sort, Fields or Add;
  Mailboxes with *Connect a mailbox*; Customer records in plain words with
  the field names folded; Saved replies with its line and *Create the replies
  space*; Admin › Clients › Channels with its explanation and *Add channel*;
  the menu as drawn in §3. At 390 px: the Clients menu as the root page, the
  introduction fitting the dialog, the steps stacked under the header, and
  the help rail as a drawer. On this instance, which has no UOA link, the
  records step rightly offers HubSpot only.
- **Browser suites, headless on Maxis.** `test:e2e:clients-menu` passes at
  320, 820 and 1280 px. `test:e2e:comms` passes every step through the
  Dashboard, the Inbox list and its new list control, the conversation, the
  Customer records page, Saved replies and the phone Inbox. The phone's reply
  draft after Back from Customer details failed here and at this branch's
  merge base (`589a21478`); it was a navigation defect on `main` — Back onto
  the conversation pushed a second copy of its layer — and is fixed in the
  phone stack ([Same-depth origin screens](../navigation/stacks-and-layout.md#same-depth-origin-screens)).
  With that fixed the suite's later steps were reached for the first time
  since this change and had three stale lookups (the reader's *Back to Inbox*,
  Locations as the menu's last row, the page's *Add contact* beside the
  menu's), now brought up to date. That also surfaced a defect in this
  review's own change: the Records page judged "has a CRM" by any visible
  team, while a contact is always added to the active team's, so a team
  without one was offered *Add contact* over "No records yet". It now judges
  the active team, and the whole suite passes end to end. Both suites were
  also stale on `main` in several places (the
  Admin menu's old collapsible Clients group, the old CRM page's Back, a Saved
  replies team select that no longer exists, saved replies as links) and were
  brought up to date here.
- **Not run.** The API and worker suites (no server code changed), the
  native shells, and a live channel: no Facebook Page, mailbox or number was
  connected.

## 8. What was left and why

- **The trial button changes nothing server-side.** There is no entitlement,
  billing or gating; the overlay's wording is the product direction. Since the
  second pass (§9) the overlay is the only door — Go back leaves the section
  and only Start opens it, remembered in the browser — but nothing on the
  server knows. The user asked for the interface first.
- **Two lists of people remain.** *All* is everyone who wrote to a channel;
  *Records* is the CRM's own list. One list is the right product answer and
  needs an API change: the contact list would also return records with no
  linked contact, paged across both sources, as the lifecycle view already
  does for one stage. The help rail explains the two words until then.
- **Step 2 never shows a check.** Nothing structural says a team has decided
  who answers; a false tick is worse than none.
- **Dismissed merge suggestions** are reachable from the Dashboard card,
  from a contact's notices and by address, not from the menu at zero.
- **WhatsApp** is in the Add channel catalogue as a card that says "Not
  available yet": there is no WhatsApp Business (Cloud API) integration —
  embedded sign-up, webhooks, sends, templates and the 24-hour window are a
  backend project of their own. SMS's card opens Admin › Phone numbers, where
  a number is bought and allocated to a team.

## 9. Second pass (2026-10-11)

The user's second look, after clicking through the review branch: "the thing
doesn't look too good" — Locations and Businesses were bare lists; the pop-up
forms wanted "more fields and details" and showed "something called domains"
that "doesn't make any sense"; Add channel lacked WhatsApp; pages were empty
without a channel; the Inbox's "State / Sort" control did not fit its column;
Mailboxes wanted provider marks and a way to add one; the mail page's layout
had no separation and offered New email while it could not load; not taking
the trial "lets me into the app anyway"; and every input form in the section
was to get "an extra special amount of time". Respond.io stayed the model.

### 9.1 Every form, and what changed

| Form | What a first-time person met | Now |
| --- | --- | --- |
| Add contact / Add business / Add location / record editing (`CrmRecordForm`) | A field search box and a "Show all fields" toggle; fields chosen by HubSpot key names, so a Nessie business showed *Name* and *Domains*; a multi-value field was an "Add value" button with nothing to type into and a Remove beside each row; a name asked for first, last **and** full; an address asked for eight inputs including latitude and longitude with a two-letter country code; CRM-managed fields rendered as read-only boxes in a create form; one generic error sentence. | `record-form-layout.ts` orders what a person fills in first — the name, the ways to reach them, the company or stage — by the slugs DeepCRM's template, Nessie's profile model and HubSpot use, with the rest behind **More fields (n)**, open when one holds a value. A multi-value field always has an input, with **Add another** and an × only past the first. A name is first and last; an address is street, additional line, city, postal code, region and a country chosen by name (`lib/countries.ts`). CRM-managed fields never appear on creation. The template's own labels that said less than they could read plainer (*Domains* → *Website domains*, with the line that people writing from those domains belong to the business; *Emails* → *Email*; *Size* → *Company size*; *Kind* → *Type*; *Registry identifier* → *Company number*) — only while the CRM still carries the template's label, so a label somebody renamed is kept. A refusal lands under its field ("Required." / "Check this value."), required fields are checked before anything travels to the CRM, and the dialog is wider with Cancel beside the submit and a line saying what a contact, business or location is. |
| Add field (`CrmFieldDefinitionDialog`) | Label, a *Field key* with a regex rule, Description, seventeen types in internal order, "Multiple values: Yes/No" as a select, and each choice as a key *and* a label. | Name and type first (everyday types first: Text, Long text, Number, Yes / no, Date…); "Can hold more than one value" as a checkbox; choices by name only, their keys made from the names (`fieldKeyFromLabel`); *Help text* instead of Description; the key under **Technical details**, made from the name and editable only before the field exists. |
| New record type | Four required inputs including a key. | Unchanged beyond wording; it is reached only from the Fields page's settings. |
| Customer records (provider) | Already reworked in §3. | HubSpot's token is named *HubSpot private app token* with where to find it and which scopes it needs. |
| Import | A team select even with one team. | The select appears only with a choice; the consent line still names the team. |
| Saved replies: New reply | A title alone, then a jump to the Docs editor, where the draft also had to be published. | Title and the reply itself in one dialog; saved and published in one go ("… is ready to use"); the space select appears only with more than one space. The same for *Save as reply* in the composer. |
| Channel: who can answer | "People with access" as a list of "Name · Role" lines, a bare select to add a person, and an "Inbox monitor" select with no explanation. | *Who can answer* with one line saying what responders and managers do; each person with a role select; *Add a person* and *Role* as labelled fields; *Reads incoming mail as* (email channels only) with the line that Nessie reads the shared mailbox with that person's access. |
| Channel: start sending | Two raw inputs. | Labelled fields with help: when the previous sender stopped and why that matters; what the handover reference is for. |
| Add channel | Two rows (Facebook & Instagram, Shared mailbox). | A catalogue of cards — WhatsApp (not available yet), Facebook & Instagram, Email, SMS — each with its mark in colour, what it brings in and its one action. |
| Merge review, link record, Meta connect, import mapping, opening hours | Read; no first-time trap found. | Unchanged. |

### 9.2 Lists and pages

- **Businesses and Locations** are tables (`CrmDirectoryPage` on
  `DataTable`): name with the generated avatar, then website, industry, stage
  and last activity for a business; type, address, phone and owner for a
  location — read from the records' own values by the template's keys, with
  option labels from each row's schema (`useCrmRecordSchemas`). Search and
  **Add business** / **Add location** stand above the table from the first
  visit, the empty state sits in its body, and the *Profile model* header
  action is gone (it is reached from Fields › Settings).
- **Contacts** keeps its toolbar over an empty list, as a table a person
  recognises; the first pass had hidden it.
- **Inbox header** takes Respond.io's two rows.
- **Clients is gated**: the introduction's only ways out are starting the
  trial or going back (§7 of the dashboard plan).

### 9.3 The build that followed

The user then asked for the rest of what an inbox is, "the whole shebang",
orchestrated with Opus agents on branches off this one
(`claude/clients-second-pass`): attachments stored and shown on every channel
and sent back (`claude/clients-attachments`); delivery and read receipts with
WhatsApp-style ticks (`claude/clients-receipts`); presence for our people and
an honest "last active" for customers (`claude/clients-presence`); Inbox rows
with unread counts, lifecycle pills and stage filters
(`claude/clients-inbox-rows`); the customer's network profile picture, else a
generated dark-line face on a fixed vivid colour (`claude/clients-avatars`);
the Mail pages with provider marks and a way to add a mailbox
(`claude/clients-mail-pass`); and the Twilio phone-number administration
restored after the admin restructure (`claude/sms-admin-restore`). Each
records its own verification in the documents it touches; this section is
updated as they land.

Landed on the integration branch so far: the Mail pass (Gmail, Outlook,
Yahoo and iCloud marks, a Connect a mailbox chooser from Mail and the
menu's "+", the mail-client page with honest unavailable states, a Mailboxes
section listing each mailbox; the page is titled Mailboxes as the menu is),
the presence pass (one presence mark on every teammate in Clients, "Since …"
on the team card, "Last active" for customers, typing signals to Facebook and
Instagram customers), and the Inbox rows pass (a per-person read marker and
unread badge, the contact's lifecycle stage as a pill, stages as Inbox
queues under a Lifecycle heading, Respond.io's row times), the Twilio admin
restore (Phone numbers back in the Admin menu; a server without Twilio says
which five settings it needs instead of hanging), the attachments pass
(photos, videos, voice messages and files from Facebook, Instagram, email
and MMS stored through the FileService and shown in the conversation, with
a viewer, file cards and Try again; files sent back by email and Facebook —
not to Instagram or by MMS, which need a public link Nessie does not make),
and the customer pictures pass (a Facebook or Instagram customer's profile
picture stored on their stream and shown everywhere the tile is; otherwise
one of eight dark line faces on twelve vivid tones, fixed by the seed), and
the receipts pass (delivered and seen on every reply as timestamps beside
the delivery state, from Meta's delivery and read receipts and Twilio's
status callbacks; WhatsApp-style ticks in the bubble and the row; the
customer sees that the assignee read them through Meta's `mark_seen`; email
stays at "sent" and says so). All seven passes are on the integration
branch; the Clients, Meta and mail browser suites pass on Maxis at its head.
