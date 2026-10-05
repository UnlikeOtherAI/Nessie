# The Console — the configuration interface

Part of [Nessie Embedded](overview.md). This is the screen-level design of
the interface "that allows us to configure any of those tools for the
customers". It is one section of the existing admin, `/admin/embedded`, built
from the admin's primitives and its one navigation framework.

## Two audiences, one surface

| Who | Sees | Because |
|---|---|---|
| Nessie staff (members of the publisher organisation) | Partners, Offers, Reviews, and every partner's Console when they switch into it as support | They author the know-how and review what partners connect |
| A partner's owners and admins | Overview, Catalogue, Connections, Merchants, Install, Billing, Settings — for their own partner | They integrate and run the programme |
| A partner's ordinary members | The same pages, read-only | A control a reader lacks standing for stays on screen, disabled, saying who can use it |

It is the same components for both; what differs is entitlement, decided by
the route's access predicate inside the selected team. There is no partner
portal application, and no second implementation of any screen (D11).

Embedded appears in the Admin menu — the one `SidebarMenu` — only for an
organisation that has an `EmbedPartner` row or is the publisher.

## Information architecture

```
/admin/embedded
├── Overview                 go-live checklist, health, this week
├── Catalogue                the partner's listings
│   └── :listingId           overlay, plan, what merchants may change, rollout
├── Connections              the partner's own systems
│   ├── :connectionId        an API connection: sources, operations, tests, health
│   └── :connectionId        a page connection: site map, flows, explore, health
├── Merchants                every merchant, state, hires
│   └── :tenantId            policy for this merchant, hires, health, events
├── Install                  keys, origins, session tester, webhooks, event log
├── Billing                  UOA-authored partner statement
├── Settings                 brand, environments, roles
│
├── Offers          (staff)  every offer
│   └── :offerId             the offer editor
├── Partners        (staff)  enrol, suspend, switch into
└── Reviews         (staff)  connections and site maps waiting for a decision
```

Every page is a route, on the `split` layout and on `single` alike — a page
that lives in component state disappears on a phone. Dialogs are for
confirmation and capture only.

## Overview

The first screen answers one question for a partner who is not live — what
is left — and a different one for a partner who is: what needs me.

```
┌ Embedded ─────────────────────────────────────────────────────────────────┐
│ Test environment                                    [ Switch to live ]    │
│                                                      3 steps left         │
│ Go live                                                                   │
│  ✓ Origins registered            pos.example, staging.pos.example         │
│  ✓ Signing key registered        2 keys                                   │
│  ✓ Session endpoint answered     2 min ago                                │
│  ○ Connect your system           An API or your web product   [ Connect ] │
│  ○ List an employee              Nothing in your catalogue    [ Browse ]  │
│  ○ Webhook endpoint              Not set                      [ Add ]     │
│                                                                           │
│ Needs attention                                                           │
│  ⚠ Expenses › "Record expense" is failing its check   since 09:12 [ Open ]│
│  ⚠ 4 hires are waiting for their owner to confirm an update     [ See ]   │
│                                                                           │
│ This week         212 merchants · 264 hires · 3 held · 0 failed rollouts  │
└───────────────────────────────────────────────────────────────────────────┘
```

Every row drives a decision: a checklist row opens the page that completes
it; an attention row opens the thing that is wrong. The counts are the
programme's size and the two numbers a partner acts on (held, failed). No
token counts, no run timings — operational telemetry stays in Advanced, for
the instance super-admin, as Rule zero's third check requires.

## Offers and the offer editor (staff)

The offer list shows each offer's name, published revision, listings using
it and hires on each revision. An offer opens in the editor: one page per
revision, a `TabBar` across the top, a persistent preview on the right.

```
┌ Bookkeeper · revision 7 (draft)                       [ Test ] [ Publish ] ┐
│ Job  Know-how  Tools & access  Connections  Routines  Asking first        │
│ Limits  Team  Merchant controls  Revisions                                │
│──────────────────────────────────────────────┬────────────────────────────│
│ Tools & access                               │ What the merchant sees     │
│                                              │                            │
│ ▾ Files & attachments              4 of 4 on │ It will be able to         │
│ ▾ Knowledge base                   7 of 9 on │  Read    sales, payments,  │
│ ▾ Spreadsheets                    12 of 12 on│          refunds, expenses │
│ ▸ Web & research                   2 of 3 on │  Read    the pages you     │
│ ▾ Browser                                    │          have open while   │
│    Work the partner's pages       [ on  ]    │          it is working     │
│    Cloud browser                  [ off ]    │  Change  expense           │
│ ▸ Agent mailbox                    optional  │          categories        │
│ ▸ Schedules and triggers           on        │  Ask you first before      │
│ ▸ Email & calendar        not in embedded ⓘ  │          creating or       │
│ ▸ Executors               not in embedded ⓘ  │          deleting a record │
│                                              │          sending any email │
│ Partner system                               │                            │
│  needs  sales:read  payments:read            │ It will never              │
│         expenses:read  expense-category:write│  move money · file a       │
│  [ Add capability ]                          │  return · read passwords   │
│                                              │                            │
│ Apps                                         │ Access changed since rev 6 │
│  Xero (optional)        12 of 31 tools       │  + Change expense          │
│  [ Add an app ]                              │    categories              │
│                                              │  Hires will be held until  │
│                                              │  their owner confirms.     │
└──────────────────────────────────────────────┴────────────────────────────┘
```

The preview is the editor's point. An author never has to imagine what a
merchant will be asked to agree to, and the note under it says in advance
whether publishing this revision will hold existing hires for consent.

### The tabs

| Tab | Edits | Built from |
|---|---|---|
| Job | Name, role, portrait, voice, summary, duties, the never list | The agent page's About and Settings fields |
| Know-how | `AGENTS.md`, `personality.md`, procedure and reference documents, checklists, the seeded house notes | The document editor; the checklist template editor |
| Tools & access | Every builtin by category; the page grant; the cloud browser grant; needed partner capabilities; apps | `loadAgentToolCatalog` rendered by the existing `ToolPicker`; categories from `TOOL_CATEGORIES`; a tool the programme does not allow shows its reason, per [capability-matrix.md](capability-matrix.md) |
| Connections | Which connections are required or optional, and the capabilities each must provide | The offer extension's `connections` |
| Routines | Schedules, partner events, mail; the instruction each fires with; what a merchant may change | The trigger editor's forms |
| Asking first | The approval policy per action class; what may be relaxed and by whom | A closed table: class × `allowed`, `ask`, `always_ask` |
| Limits | Model tier and range, effort, run limits, the run credit cap ceiling, memory | The model field and the run-limits fields |
| Team | Specialists under the lead, with each one's purpose | The Sub-agents graph |
| Merchant controls | The lock on every field a lower layer could set | One list; each row is a field with "partner may / merchant may" |
| Revisions | History, a difference view between any two revisions with access changes first, rollouts | New |

Nothing in the editor is a new way to configure an agent. Each tab reuses
the control the agent page already has for that field, pointed at a manifest
instead of a row; where the admin has one control per concept, the editor
uses that control.

### Test

**Test** stamps the draft into the offer's sandbox merchant in the test
environment and opens a real sidebar beside a sample page — the partner's
staging product, or the sandbox POS (see [delivery.md](delivery.md) →
"Fixtures"). The author talks to the employee, watches it use tools, and
sees each approval.

A revision also carries **cases**: a short task, the context it starts from,
and what a good outcome is, written in prose. Running the cases plays each
against the draft and has a model judge the outcome against the description
— never a string comparison — with the transcript kept per revision. Publish
shows the last run's result and does not hide a failing case. Cases are how
"our know-how" stays true across revisions and model changes.

### Publish and roll out

**Publish** freezes the revision. Nothing changes for any hire. From
Revisions, **Roll out** chooses listings, stages and soak times and shows,
before it starts, how many hires will apply cleanly and how many will be
held for consent.

## Catalogue (partner)

The listings a partner's merchants can hire. A listing page has four parts:

- **The employee as merchants see it** — name, portrait, accent — with each
  field showing the layer that decided it.
- **Switch off.** The offer's tools and routines with the partner's
  switches. A partner can only narrow.
- **What merchants may change.** The offer's unlocked fields, each with the
  partner's own lock.
- **Plan.** A picker over the plans UOA offers this partner for this offer,
  rendered from UOA's display model. The Console stores the reference and
  shows no number it computed.

A listing whose required connection is missing or unreviewed cannot be
listed, and says which connection and why.

## Connections (partner; reviewed by staff)

One row per system. The two kinds have their own pages.

**An API connection** ([api-connections.md](api-connections.md)):

```
┌ Example POS API                                  Reviewed · rev 3 · healthy┐
│ Sources  Operations  Capabilities  Credentials  Tests  Events  History    │
│───────────────────────────────────────────────────────────────────────────│
│ Operations                                    38 on · 9 off · 4 need review│
│                                                                           │
│  Group        Operation              Class      Asks   Capability         │
│  Sales        list_orders            read       —      sales:read         │
│  Sales        get_order              read       —      sales:read         │
│  Expenses     create_expense         write      ask    expenses:write     │
│  Expenses     delete_expense         destructive always —            [off]│
│  Inventory    adjust_stock           write ⚠    ask    —      needs review│
│                                                                           │
│  ⚠ adjust_stock — the specification changed its request body on 4 Oct.    │
│    [ See the change ]  [ Re-test ]  [ Approve ]  [ Turn off ]             │
└───────────────────────────────────────────────────────────────────────────┘
```

**A page connection** ([site-learning.md](site-learning.md)): the site map as
a tree of routes with their actions and flows, each flow's last verification,
an Explore control that opens the partner's product with the sidebar in
teach mode, and the review queue of proposed changes.

Both kinds end in the same act: a person reads what the agent will be able
to do to the partner's system and approves it. A partner approves for its
own test environment; Nessie staff approve before the connection can be used
in `live`, from Reviews.

## Merchants (partner)

```
┌ Merchants                                      [ Import ]  Search…        │
│  Reference    State        Hires             Attention        Last active │
│  m_10422      Active       Bookkeeper        —                 2 h ago    │
│  m_10423      Active       Bookkeeper, Stock ⚠ consent needed  1 d ago    │
│  m_10424      Suspended    —                 Paused by you     12 d ago   │
└───────────────────────────────────────────────────────────────────────────┘
```

The list is keyed by the partner's own reference, because that is the id the
partner has in its hand when it opens this page. A merchant's page has:

- **Policy** — the partner's layer for this one merchant: tools switched
  off, approvals tightened, the credit cap lowered, rollouts held. This is
  where "configure any of those tools for the customers" is done for a single
  customer.
- **Hires** — listing, revision, state, the reason for any attention.
- **Connection** — whether this merchant's credential is present and
  accepted; a Re-send control for partner-provisioned credentials.
- **Events** — the webhook deliveries and inbound events for this merchant.
- **Suspend / Offboard** — both behind a confirmation that says what stops.

It shows nothing from inside the merchant's team
([tenancy-and-identity.md](tenancy-and-identity.md) → "What the partner's
staff can see").

## Install (partner)

```
┌ Install                                                    Test │ Live    │
│ 1  Keys                                                                   │
│    Publishable   npk1_test_8f2c…            [ Copy ]                      │
│    Secret        nsk1_test_…  created 3 Oct, last used 2 min ago [ Roll ] │
│    Signing keys  JWKS https://pos.example/.well-known/jwks.json  ✓ 2 keys │
│                                                                           │
│ 2  Where it runs                                                          │
│    https://pos.example      https://staging.pos.example       [ Add ]     │
│                                                                           │
│ 3  Your session endpoint                                                  │
│    https://pos.example/api/nessie/session              [ Test it ]        │
│    ✓ reachable  ✓ assertion signature  ✓ audience  ✗ origin               │
│      The assertion named https://www.pos.example, which is not registered.│
│                                                                           │
│ 4  The script                                                             │
│    <script async src="https://embed.nessie.works/v1/bridge.js"            │
│            data-key="npk1_test_8f2c…"></script>              [ Copy ]     │
│                                                                           │
│ 5  Webhooks                                                               │
│    https://pos.example/hooks/nessie   ✓ verified   14 events  [ Edit ]    │
│    Recent deliveries  hire.created 200 · task.completed 200 · … [ Log ]   │
└───────────────────────────────────────────────────────────────────────────┘
```

A secret key is shown once, at creation. The session tester calls the
partner's endpoint the way the Bridge would and reports each check
separately, because "it doesn't work" is the most expensive message in an
integration. The delivery log shows each webhook's attempts and offers
Replay.

## Billing (partner)

A UOA-authored statement: what the partner owes for the period, by merchant
and by hire, with downloads. It is the customer-billing surface for the
partner's own organisation and follows every rule of
`docs/standards/customer-billing.md` — no token counts, no provider cost, no
number Nessie calculated. The model it renders is new on the UOA side
([billing-and-metering.md](billing-and-metering.md) → U5).

## Partners and Reviews (staff)

**Partners** enrols a partner (organisation, key, environment), suspends
one — which suspends its identity source in UOA and ends every session it
vouched for — and lets staff switch into a partner's Console.

**Reviews** is the queue of connections and site-map changes waiting for a
decision before `live`. Each item opens the same page the partner sees, with
the differences since the last approved revision first. A review records who
approved and against which hash.

## Controls and states

- **Locks use the scoped-setting gate.** A field decided by a higher layer
  is greyed and names the layer (`ScopedSettingGate`'s pattern), never
  hidden.
- **Health names its remedy.** Every "needs attention" has a persisted
  reason from a closed set and one action
  (`docs/standards/capability-health-alerts.md`).
- **One of each.** Tab strips are `TabBar`, portraits are `IdentityTile`,
  pages are `PageBody`, panels are `Card`, messages are `Notice`. Colour is
  tokens only.
- **Every string is translated** in every supported language before the
  pull request, as `pnpm lint:translations` enforces.
- **Phone.** Every page stacks at 390 px; tables page to the columns that
  drive a decision.

## Doorways

| Standing on | Doorway | Opens |
|---|---|---|
| An ordinary agent's page (staff) | Publish as an offer | A draft revision built from that agent |
| A hired agent's page, seen by the publisher's staff in a test merchant | Edit offer | The offer editor at its revision |
| Apps (`/admin/apps`) for a partner | "Connect your own system for your customers" | Connections → New |
| Credits and billing for a partner | Embedded statement | Console → Billing |
| An alert about a failing flow or a rejected credential | The alert's link | The connection's page at that operation or flow |

## Verification

Each screen gets a fixture suite in the pattern of the admin's existing ones
— the real components over answered HTTP, at 1280 and 390 px, in English,
German and Czech, with screenshots — and the real-stack halves named in
[delivery.md](delivery.md). Two things are asserted and not only pictured,
because a picture cannot show them: the payload a save posts (a lock that
renders but is not sent is invisible), and that the access preview equals
the access list the hire route later serves for the same revision.
