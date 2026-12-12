# Product and journeys

Part of [Nessie Embedded](overview.md). This chapter says who does what, in
what order, and on which screen. It owns Rule zero for the programme: the last
section names the home and the doorway of every capability.

## Actors

| Actor | Who | Signs in with | Surface |
|---|---|---|---|
| Nessie | Authors offers, approves connections and site maps for live, enrols partners | UOA, as today | The admin, including the Console |
| Partner staff | Product and engineering people at the POS company | UOA, as today, in the partner's own organisation | The Console; their own code |
| Merchant owner or admin | Runs the business or manages it; may link, hire, end a hire, approve, and pay where UOA says so | Their own Nessie account, inside the sidebar | The sidebar in the partner's product; the full product if they want it |
| Merchant staff | Asks questions, hands over receipts, answers confirmations addressed to them, sees their own conversations | The same | The same |
| Hired agent | The employee | — | Appears in the sidebar; works through tools |

A merchant has its own Nessie account as part of the implementation deal,
and its people are ordinary members of it. Nessie treats owner and admin
alike, so there are two tiers of merchant people, not three; see
[tenancy-and-identity.md](tenancy-and-identity.md) → "Roles and colleagues".

## What a merchant is buying

A named employee with a job description, working hours and a manager. The
framing is deliberate and has three consequences in the product:

- **A hire has a job, not a prompt box.** The offer states duties ("records
  each day's takings, chases missing receipts, prepares the VAT summary on the
  first working day"), and the sidebar's first screen is what the employee did
  and what it needs, not an empty chat.
- **A hire is managed.** It asks before it changes anything it was told to ask
  about, it reports, and it can be paused or let go. Those are approval
  policy, routines, and hire lifecycle — existing machinery given a face.
- **A hire is an AI and says so.** The employee framing never hides it; see
  [security-and-compliance.md](security-and-compliance.md) → "Transparency".

"Finance" in the first offers means bookkeeping preparation: recording,
categorising, reconciling, summarising, drafting. Filing a return and moving
money are outside every offer; the limits are in the security chapter.

## Three integration tiers

The request is that integration be "super easy". Ease is measured in what the
partner must build, so the product is cut into tiers that each stand alone.

| Tier | The partner builds | What merchants get | Typical effort |
|---|---|---|---|
| 0 — Sidebar | One script tag with its id for the business on screen. No backend work | Sign in, link, hire, chat, files, approvals, schedules | An afternoon |
| 1 — Connected | Tier 0, plus a system connection approved in the Console: an API (with per-merchant credentials) or the partner's own pages (a reviewed site map) | The employee works in the partner's system | Days for a documented API; longer where the product must be explored |
| 2 — Woven in | Tier 1, plus events, tasks and webhooks from its backend; its own launcher and buttons | Routines that react to the business ("day closed"), buttons in the partner's own screens, the partner's own badges | The partner's choice |

Two honest notes on "easy". Tier 0 really is a script tag — the member
signs in to their own account, so there is no endpoint to write — but an
employee with no connection can only work on what it is handed, which is a
weak bookkeeper. And before anything runs for real merchants, a connection
is approved by Nessie; that review is measured in days, and the Console
shows where it stands.

Tiers compose: a partner starts at 0 and adds the next without changing
what it already shipped.

## Journey 1 — a partner goes live

1. **Agreement and enrolment.** Nessie creates the partner in the Console
   (Partners → New): its UOA organisation, a key handle, the test
   environment. The partner's owners now see Embedded in their admin.
2. **Install.** On Install, the partner registers the origins its product is
   served from and adds the script tag, passing its own id for the business
   on screen. The page says where the script was seen and where it was
   refused.
3. **Catalogue.** The partner lists one or more offers, sets what its
   merchants may change, and chooses a plan per listing.
4. **Connect the product.** Either an API connection
   ([api-connections.md](api-connections.md)) or a page connection: the
   partner signs in to a demonstration merchant in its own product and
   starts Explore ([site-learning.md](site-learning.md)). Either one ends in
   a review screen.
5. **Declare merchants (recommended).** The partner imports its merchants'
   ids with each owner's email, so that an owner links by signing in.
6. **Go-live checklist.** The Console's Overview shows what is missing —
   origins, the script, a listing, an approved connection where a listing
   needs one — and enables `live` only when the list is empty.
7. **Later, at its own pace:** a server key for events, tasks and
   credentials; a webhook endpoint.

## Journey 2 — a merchant hires

The member is signed in to the partner's product. The first time they open
the sidebar in a browser there are two one-time steps before the catalogue:
they sign in to Nessie — UOA's sign-in, in its own window — and, if the
business is not linked yet and they are its owner, they link it
([tenancy-and-identity.md](tenancy-and-identity.md) → "Linking"). After that
the sidebar opens straight onto this:

```
┌─ partner's page ─────────────────────────────┬─ sidebar ─────────────────┐
│                                              │ Your team            ✕    │
│  Orders        Today  ▾                      │                           │
│  ───────────────────────────────             │ Nobody here yet.          │
│  #1042   Table 4      £38.50   Paid          │                           │
│  #1041   Takeaway     £12.00   Paid          │ ┌───────────────────────┐ │
│  #1040   Table 2      £61.20   Paid          │ │ ◉ Bookkeeper          │ │
│                                              │ │ Records takings, ...  │ │
│                                              │ │ from £— / month       │ │
│                                              │ │            [ Hire ]   │ │
│                                              │ └───────────────────────┘ │
│                                              │ ┌───────────────────────┐ │
│                                              │ │ ◉ Stock controller    │ │
│                                              │ └───────────────────────┘ │
└──────────────────────────────────────────────┴───────────────────────────┘
```

1. The sidebar's Team tab lists the partner's listings. The price line is a
   UOA-authored display value for the listing's plan.
2. **Hire** opens the consent screen. It is generated from the pinned
   revision and is the whole of what the merchant agrees to:

```
┌─ sidebar ────────────────────────────────────┐
│ ← Hire the Bookkeeper                        │
│                                              │
│ What it does                                 │
│  Records each day's takings and expenses,    │
│  asks for missing receipts, prepares your    │
│  VAT summary each month.                     │
│                                              │
│ It will be able to                           │
│  Read    sales, payments, refunds, expenses  │
│  Read    the pages you have open while it    │
│          is working with you                 │
│  Change  expense categories                  │
│  Ask you first before                        │
│          creating or deleting any record     │
│          sending any email                   │
│                                              │
│ It will never                                │
│  move money · file a return · read passwords │
│  or card numbers                             │
│                                              │
│ It works  weekdays 23:30 [change]            │
│ It reports to  You (Dana Okafor)             │
│                                              │
│ An AI employee provided by Nessie through    │
│ <partner>.  Terms · What it stores           │
│                                              │
│              [ Cancel ]   [ Hire ]           │
└──────────────────────────────────────────────┘
```

3. **Hire** by an owner or admin records the consent, proposes a monthly
   cap for this employee, and — where the plan is a paid one — opens UOA's
   hosted purchase. When UOA says the hire is funded the agent and its
   routines are stamped and its first conversation opens; see
   [billing-and-metering.md](billing-and-metering.md) → "Admission".
4. The employee introduces itself, says what it needs — usually a connection
   the merchant must agree to, or a first walk through a page — and waits.

A member who is not allowed to hire sees the same list with the button
disabled and the line "Ask <owner> to hire" — the control stays on screen and
says who can use it, as channel agent controls do in the admin.

## Journey 3 — a working day

The sidebar has four tabs. Chat is where the person is when they have a
question; Work is what the employee did and what waits; Team is who is hired;
Billing appears only for a person UOA says may see it.

```
┌─ sidebar ────────────────────────────────────┐
│ Bookkeeper ▾        Chat  Work  Team  Billing │
│──────────────────────────────────────────────│
│ ◉ Yesterday's takings are in: £1,284.60      │
│   across 47 orders. Two card payments have   │
│   no matching order — want me to look?       │
│                                  09:02       │
│                                              │
│                        Yes, and here's the   │
│                        receipt from the      │
│                        cash and carry  📎    │
│                                  09:05       │
│                                              │
│ ◉ ┌──────────────────────────────────────┐   │
│   │ Record expense                       │   │
│   │ Booker Wholesale · £212.40 · Stock   │   │
│   │ VAT £35.40 · 4 Oct                   │   │
│   │        [ Edit ]  [ Decline ] [ Record ]│  │
│   └──────────────────────────────────────┘   │
│──────────────────────────────────────────────│
│ 📎  Message the Bookkeeper…            [ ↑ ] │
└──────────────────────────────────────────────┘
```

- **Chat** is a conversation with one hired agent: the admin's message feed,
  composer, streaming, cards and approval cards, from the extracted chat
  package. A person's conversation is theirs; the agent is team-visible, so an
  owner can open any work thread.
- **Work** lists the employee's tasks (done, doing, waiting on someone),
  its routines with their next run, and a count of conversations waiting for
  the viewer. It links into conversations; it is not an approvals list — an
  approval is still answered in the conversation it came from.
- **Team** lists hires with state (working, paused, needs attention and why),
  and the listings still available.
- **Billing** is the account's existing Credits and billing, narrowed to the
  sidebar: UOA's member or manager projection.

Receipts, invoices and statements arrive two ways, both existing paths:
dropped into the composer (`POST /api/uploads`), or fetched by a tool from
the partner's system. Forwarding them to an address of the employee's own
is the obvious third and is Later — no agent path reads an email attachment
yet ([capability-matrix.md](capability-matrix.md) → `agent-mailbox`).

## Journey 4 — the employee works the page

The member asks, in their own conversation with the employee, for something
the partner's API cannot do — or the partner has no API. The agent has the
page grant from the hire's consent, and the member has said once that it
may read the pages they have open.

1. The agent says what it is about to do and the sidebar header shows
   "Working on this page" with a Stop control that is always visible.
2. Each action draws a ring on the element it touches. The member watches the
   expense form fill.
3. At the submit, the offer's policy says "ask before creating a record": the
   run parks on an approval card in the sidebar. The page shows the filled,
   unsubmitted form. Approve clicks Save; Decline leaves the form for the
   person.
4. If the member types or clicks in the page while the agent is acting, the
   agent stops and says so. The person's hands win.

If the member navigates away mid-task, the page agent reconnects on the next
page and the run continues if that page is the one it needs, or parks with
"Open Expenses and I'll carry on". See [bridge.md](bridge.md).

## Journey 5 — the night shift

A routine fires at 23:30, or the partner posts `day_closed`. There is no
live person: the run acts as the member who hired
([tenancy-and-identity.md](tenancy-and-identity.md) → "Unattended work").

- With an API connection, the run does its work and posts a report to the
  hire's work thread; if the partner asked for it as a task, the partner
  hears `task.completed`.
- A routine never holds the page tools. Work that needs a page becomes an
  item waiting for a person: the morning's first sidebar says "3 things are
  waiting — open Expenses and press Continue", and the work resumes on that
  press, in that member's conversation. A cloud browser replaces the wait
  later, under its own consent.
- Anything that must be agreed parks on its card with an expiry that fits a
  night — the next working morning, not thirty minutes. The partner hears
  `attention.changed` with a count and can raise it in its own
  notifications; it cannot see what waits.

## Journey 6 — change

| Event | What happens | Who is told |
|---|---|---|
| Owner pauses a hire | Routines pause; conversations stay readable; billing follows UOA's rule for the plan | Members in the sidebar; `hire.paused` |
| Owner ends a hire | Triggers and grants are revoked with the agent's soft delete; its documents and work threads stay in the account | `hire.ended` |
| The member who hired leaves the business | Their membership ends in UOA; unattended work stops with `needs_reauthorization`; another owner sees "Confirm the Bookkeeper keeps working for you" | Owners; `hire.needs_attention` |
| A new revision is rolled out | Applied if it asks for no more than was agreed; otherwise held and the owner sees what changed and a Confirm | Owners; `hire.updated` or `hire.needs_attention` |
| The partner's page changes | A flow starts failing verification; the site map entry is marked suspect; the agent asks before its next write there, or parks | Partner staff in the Console; `connection.needs_attention` |
| A credential is rejected | Dependent routines pause; a recovery card appears in the conversation that needs it | The member; `connection.needs_attention` |
| Credits run out | The run stops with the typed `CREDITS_EXHAUSTED` reason; the notice sends a billing manager to Billing and anyone else to their own usage | The member; `hire.needs_attention` |
| The merchant stops using the partner | Unlinking: that partner's hires pause and its connection is removed. The account, the conversations and everything the employees produced stay the merchant's | `merchant.unlinked` |
| The partner is suspended | Its listings, events and connection stop everywhere; merchants keep their accounts | Members in the sidebar |

## Journey 7 — woven into the partner's own screens

A partner that wants its product to feel like one thing hides Nessie's
launcher and uses its own: a button on an order that calls
`Nessie.open({ context: { order: '1042' } })`, a "Reconcile this day" button
that posts a task from its backend and then opens the sidebar on it, a
badge fed by `attention.changed`.

The conversation, the hire screen and every decision are still drawn in
Nessie's frame, which the partner sizes and places and which takes its
accent ([bridge.md](bridge.md) → "Without the sidebar"). A partner drawing
the conversation itself — in a phone app, on a till — is later work that
needs a member to delegate access to their account
([partner-api.md](partner-api.md) → "Later: a partner's own interface").

## The sidebar's rules

- **It is one component set.** The feed, composer, cards and approval cards
  are the admin's, moved into a package both applications import. A second
  chat implementation is the defect Rule zero names.
- **It takes the partner's accent and nothing else.** A listing may set an
  accent colour, a logo for the launcher and the employee's name and portrait.
  Layout, type and the "provided by Nessie" line are fixed.
- **It works at 320 px and as a bottom sheet on a phone.** The frame is
  resizable between 320 and 480 px on a desktop and collapses to a launcher.
- **It speaks the member's language.** The session carries a locale from the
  partner; every string ships translated, as the admin's must.
- **Every state names its remedy.** "Needs attention" is never shown without
  the reason and the next action, per the capability-health standard.

## Rule zero — home and doorway of every capability

| Capability | Home | In-context doorway |
|---|---|---|
| Enrol a partner | Console → Partners (super-admin) | Admin sidebar → Embedded |
| Author an offer | Console → Offers | "Publish as an offer" on an ordinary agent's page |
| List an offer for merchants | Console → Catalogue | "List this" on an offer's page |
| Install the script, keys, webhooks | Console → Install | Go-live checklist rows; a refused origin's "Add it" |
| Declare merchants | Console → Merchants | The checklist's optional row; a link request waiting for confirmation |
| Connect an API | Console → Connections | "Connect your system" on the checklist; a listing whose required connection is missing |
| Teach a site | Console → Connections → the page connection | Explore, which opens the product on the explorer; a suspect flow's alert |
| See merchants and their hires | Console → Merchants | A webhook delivery row; a health alert |
| Sign in | The sidebar's first screen | The launcher |
| Link the account | The sidebar's link screen | Shown to an owner on an unlinked business; "Ask <owner>" for anyone else |
| Invite a colleague | Sidebar → Team | "You're not on this team — ask <owner>" for the colleague |
| Hire | Sidebar → Team | The empty Chat tab; a `Nessie.open({ listing })` call the partner wires to its own button |
| Talk to the employee | Sidebar → Chat | The launcher; a partner deep link from an order or an invoice with context |
| See work and routines | Sidebar → Work | The waiting count on the launcher; a report message's link |
| Approve | The conversation the request came from | The launcher's count; the partner's own badge from `attention.changed` |
| Continue work that needs a page | The member's conversation | "Open Expenses and press Continue" on the launcher |
| Pause or end a hire | Sidebar → Team → the hire | "Needs attention" on the hire's row |
| Pay, see credits, set a cap | Sidebar → Billing | A `CREDITS_EXHAUSTED` notice; the hire screen's price line and proposed cap |
| Agent audit for a merchant | Sidebar → Team → the hire → Activity | A report message's "What I did" |
| Everything else in the account | The full product | "Open in Nessie" in the sidebar |

A capability that cannot fill both columns is not in the plan. Three were
cut for that reason: a merchant-facing tool picker (nobody stands anywhere
wanting it — the hire screen's list is the decision), a partner-facing view
of merchant conversations, and a partner-facing bill for its merchants (the
partner has no reason to stand in either place, and must not).

