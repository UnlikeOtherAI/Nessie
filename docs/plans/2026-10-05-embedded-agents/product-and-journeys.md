# Product and journeys

Part of [Nessie Embedded](overview.md). This chapter says who does what, in
what order, and on which screen. It owns Rule zero for the programme: the last
section names the home and the doorway of every capability.

## Actors

| Actor | Who | Signs in with | Surface |
|---|---|---|---|
| Nessie staff | Authors offers, reviews connections and site maps, onboards partners | UOA, as today | The admin, including the Console |
| Partner staff | Product and engineering people at the POS company | UOA, as today, in the partner's own organisation | The Console; their own code |
| Merchant owner or admin | Runs the business or manages it; may hire, end a hire, approve, and pay where UOA says so | The partner's product; the partner vouches | The sidebar in the partner's product |
| Merchant staff | Asks questions, hands over receipts, answers confirmations addressed to them, sees their own conversations | Same | The sidebar |
| Hired agent | The employee | — | Appears in the sidebar; works through tools |

Roles for merchant people are asserted by the partner and mapped to UOA's
organisation roles. Nessie treats owner and admin alike, so there are two
tiers, not three; see [tenancy-and-identity.md](tenancy-and-identity.md) →
"Roles".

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
| 0 — Sidebar | One script tag; one backend endpoint that mints a session | Hire, chat, approvals, routines, files, the agent working the partner's pages through the Bridge | A day |
| 1 — Connected | Tier 0, plus an API connection reviewed in the Console, plus per-merchant credentials and events | The agent works through the API when nobody has a page open; routines run overnight | A week |
| 2 — Headless | The API and webhooks; the partner renders everything itself | The same agents inside the partner's own interface, mobile app or till | The partner's choice |

Tier 0 needs no API at the partner at all; that is the point of the Bridge.
Tiers compose: a partner starts at 0 and adds 1 without changing what it
already shipped.

## Journey 1 — a partner goes live

1. **Agreement and enrolment.** Nessie staff create the partner in the
   Console (Partners → New): name, the partner's UOA organisation, environment
   `test`. The partner's owners now see Embedded in their admin.
2. **Install.** On Install, the partner copies its publishable key, registers
   the origins its product is served from, registers the public keys (or a
   JWKS URL) that sign member assertions, and creates a secret key shown once.
3. **The session endpoint.** The partner adds one route to its backend that
   calls `POST /api/partner/v1/sessions` for the signed-in person and returns
   the token. The Install page has a tester that calls the partner's route and
   says which step failed.
4. **The script.** The partner adds the script tag. In `test`, the sidebar
   shows a banner and hires cost nothing.
5. **Catalogue.** The partner lists one or more offers, sets what its
   merchants may change, and chooses a plan per listing.
6. **Connect the product.** Either an API connection
   ([api-connections.md](api-connections.md)) or a page connection: the
   partner signs in to a demonstration merchant account and starts Explore
   ([site-learning.md](site-learning.md)). Either one ends in a review screen.
7. **Go-live checklist.** The Console's Overview shows what is missing —
   origins, keys, a reviewed connection, a listing with a plan, a webhook
   endpoint that answered its challenge — and switches the environment to
   `live` only when the list is empty.

## Journey 2 — a merchant hires

The member is already signed in to the partner's product. Nothing redirects.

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
   UOA-authored display value; with partner-pays it is absent.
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

3. **Hire** by an owner or admin records the consent, checks with UOA that the hire is funded, stamps the
   agent and its routines, and opens its first conversation. If payment is
   the merchant's, the step before stamping is UOA's hosted checkout; see
   [billing-and-metering.md](billing-and-metering.md).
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
- **Billing** renders UOA's member or manager projection.

Receipts, invoices and statements arrive three ways, all existing paths:
dropped into the composer (`POST /api/uploads`), forwarded to the hire's own
address where the offer gives it a mailbox (hosted agent email), or fetched
by a tool from the partner's system.

## Journey 4 — the employee works the page

The member asks for something the partner's API cannot do, or the partner has
no API. The agent has the page grant from the hire's consent.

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

A routine fires at 23:30, or the partner posts `pos.day_closed`. There is no
live person: the run acts as the member who hired
([tenancy-and-identity.md](tenancy-and-identity.md) → "Unattended work").

- With an API connection, the run does its work and posts a report to the
  hire's work thread; the partner receives `task.completed`.
- With only a page connection, work that needs a page parks as "waiting for
  an open page", and the morning's first sidebar says "3 things are waiting —
  open Expenses to let me finish". A cloud browser replaces the wait in
  phase 6.
- Anything that must be agreed parks on its card. The partner's webhook
  `approval.requested` lets the partner raise it in its own notifications.

## Journey 6 — change

| Event | What happens | Who is told |
|---|---|---|
| Owner pauses a hire | Routines pause; conversations stay readable; billing follows UOA's rule for the plan | Members in the sidebar; `hire.paused` |
| Owner ends a hire | Triggers and grants are revoked with the agent's soft delete; its documents and work threads stay for the retention period | `hire.ended` |
| The member who hired leaves | The partner removes the member; UOA bumps their epoch; unattended work stops with `needs_reauthorization`; another owner sees "Confirm the Bookkeeper keeps working for you" | Owners; `hire.needs_attention` |
| A new revision is rolled out | Applied if it asks for no more than was agreed; otherwise held and the owner sees what changed and a Confirm | Owners; `hire.updated` or `hire.consent_required` |
| The partner's page changes | A flow starts failing verification; the site map entry is marked suspect; the agent re-learns or parks | Partner staff in the Console; `connection.needs_attention` |
| A credential is rejected | Dependent routines pause; a recovery card appears in the conversation that needs it | The member; `connection.needs_attention` |
| Credits run out | The run stops with the typed `CREDITS_EXHAUSTED` reason; the notice sends a billing manager to Billing and anyone else to their own usage | The member; the partner if partner-pays |
| The merchant leaves the partner | Offboarding: hires end, export is offered, UOA's deletion workflow runs | `merchant.offboarded` |

## Journey 7 — the same thing with no sidebar

A tier 2 partner calls the API where the sidebar would have been pressed:
`GET /listings`, `POST /hires` with a consent record it collected in its own
screen, `POST /hires/{id}/messages`, and listens for `message.created`,
`approval.requested` and `task.completed`. Approvals are resolved through the
API as a named member. The page transport is not available without the
Bridge; the partner may install the page agent alone, with no sidebar frame
drawn, and render the conversation itself. See [partner-api.md](partner-api.md).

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
| Enrol and configure a partner | Console → Partners (Nessie staff) | Admin sidebar → Embedded, shown to a partner's owners and admins |
| Author an offer | Console → Offers | "Publish as an offer" on an ordinary agent's page; "Edit offer" on a hired agent seen by its publisher |
| List an offer for merchants | Console → Catalogue | "List this" on an offer's page |
| Install keys, origins, webhooks | Console → Install | Go-live checklist rows; the failing step in the session tester |
| Connect an API | Console → Connections | "Connect your system" on the checklist; a listing whose required connection is missing |
| Teach a site | Console → Connections → the page connection | "Explore" in the sidebar when it runs in teach mode; a suspect flow's alert |
| See merchants and their hires | Console → Merchants | A webhook delivery row; a health alert |
| Hire | Sidebar → Team | The empty Chat tab; a `Nessie.open({ listing })` call the partner wires to its own button |
| Talk to the employee | Sidebar → Chat | The launcher; a partner deep link from an order or an invoice with context |
| See work and routines | Sidebar → Work | The waiting count on the launcher; a report message's link |
| Approve | The conversation the request came from | The launcher's count; the partner's own notification from `approval.requested` |
| Pause or end a hire | Sidebar → Team → the hire | "Needs attention" on the hire's row |
| Pay, see credits | Sidebar → Billing | A `CREDITS_EXHAUSTED` notice; the hire screen's price line |
| Partner's bill | Console → Billing | A merchant row's "Paid by you" |
| Agent audit for a merchant | Sidebar → Team → the hire → Activity | A report message's "What I did" |

A capability that cannot fill both columns is not in the plan. Two were cut
for that reason: a merchant-facing tool picker (nobody stands anywhere wanting
it — the hire screen's list is the decision), and a partner-facing view of
merchant conversations (the partner has no reason to stand there, and must
not; see the security chapter).
