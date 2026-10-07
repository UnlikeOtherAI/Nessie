# The Console — the configuration interface

Part of [Nessie Embedded](overview.md). This is the screen-level design of
the interface "that allows us to configure any of those tools for the
customers". It is one section of the existing admin, `/admin/embedded`, built
from the admin's primitives and its one navigation framework.

## Who sees what

| Who | Sees | Because |
|---|---|---|
| A partner's owners and admins | Overview, Catalogue, Connections, Merchants, Install, Settings — for their own partner | They integrate and run the programme |
| A partner's ordinary members | The same pages, read-only | A control a reader lacks standing for stays on screen, disabled, saying who can use it |
| Members of the organisation that publishes an offer | Offers, for the offers their organisation publishes | They author the know-how; an offer is their team's own object |
| The instance super-admin | Partners and Reviews | Enrolling a partner and approving a connection for live are platform acts |

It is the same components for everyone; what differs is entitlement,
decided by the route's access predicate. Two kinds of authority are kept
apart on purpose. Authoring an offer is ordinary work inside the publishing
organisation's own team — Nessie's first offers are published by an
organisation Nessie operates, and its members author them as any team
authors its agents. *Platform* acts are gated on the instance super-admin
flag, which is a property of a user and "a separate user flag"
(`docs/standards/organization-administration.md`), never on which
organisation someone happens to be in. There is no "switch into a partner's
Console": a super-admin's pages read programme data — partners, links,
connections, reviews — through routes of their own, audited.

There is no partner portal application, and no second implementation of any
screen (D11). Embedded appears in the Admin menu — the one `SidebarMenu` —
for an organisation that has an `EmbedPartner` row or publishes an offer.

## Information architecture

```
/admin/embedded
├── Overview                 go-live checklist, health, this week
├── Catalogue                the partner's listings
│   └── :listingId           overlay, plan, what merchants may change, rollout
├── Connections              the partner's own systems
│   ├── :connectionId        an API connection: sources, operations, tests, health
│   └── :connectionId        a page connection: site map, flows, explore, health
├── Merchants                every merchant: declared, linked, hires
│   └── :tenantId            policy for this merchant, hires, health, events
├── Install                  keys, origins, the script, webhooks, event log
├── Settings                 brand, environments
│
├── Offers       (publisher) the publishing organisation's offers
│   └── :offerId             the offer editor
├── Partners   (super-admin) enrol, suspend
└── Reviews    (super-admin) connections and site maps waiting for a decision
```

Every page is a route, on the `split` layout and on `single` alike — a page
that lives in component state disappears on a phone. Dialogs are for
confirmation and capture only.

There is no billing page. A merchant pays on its own account and the
partner is not entitled to its bills; the partner's own organisation is
billed in the ordinary admin.

## Overview

The first screen answers one question for a partner who is not live — what
is left — and a different one for a partner who is: what needs me.

```
┌ Embedded ─────────────────────────────────────────────────────────────────┐
│ Test environment                                    [ Switch to live ]    │
│                                                      2 steps left         │
│ Go live                                                                   │
│  ✓ Origins registered            pos.example, staging.pos.example         │
│  ✓ Script seen on your site      pos.example, 4 min ago                   │
│  ○ List an employee              Nothing in your catalogue    [ Browse ]  │
│  ○ Connect your system           Needed by: Bookkeeper        [ Connect ] │
│                                                                           │
│ Optional                                                                  │
│  · Declare your merchants        So owners link by signing in [ Import ]  │
│  · Webhook endpoint              For your own badges and alerts  [ Add ]  │
│                                                                           │
│ Needs attention                                                           │
│  ⚠ Expenses › "Record expense" is failing its check   since 09:12 [ Open ]│
│  ⚠ 4 hires are waiting for their owner to confirm an update     [ See ]   │
│                                                                           │
│ This week         212 linked · 264 hires · 3 held · 0 failed rollouts     │
└───────────────────────────────────────────────────────────────────────────┘
```

Every row drives a decision: a checklist row opens the page that completes
it; an attention row opens the thing that is wrong. A connection is on the
checklist only when a listed employee needs one. The counts are the
programme's size and the two numbers a partner acts on (held, failed). No
token counts, no run timings — operational telemetry stays in Advanced, for
the instance super-admin, as Rule zero's third check requires.

## Offers and the offer editor (publisher)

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
│ ▸ Web & research     off · needs a host list │  Read    the pages you     │
│ ▾ Browser                                    │          have open while   │
│    Work the partner's pages       [ on  ]    │          it is working     │
│    Cloud browser                  [ off ]    │  Change  expense           │
│ ▸ Agent mailbox                      later ⓘ │          categories        │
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

**Test** stamps the draft into the publisher's own test account in the test
environment and opens a real sidebar beside a sample page — the partner's
staging product, or a sandbox POS (see [delivery.md](delivery.md)). The author talks to the employee, watches it use tools, and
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

## Connections (partner; approved for live by Nessie)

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
an Explore control that opens the partner's product on its demonstration
merchant with the sidebar on the explorer, and the review queue of proposed
changes.

Both kinds end in the same act: a person reads what the agent will be able
to do to the partner's system and approves it. A partner approves for its
own test environment; the instance super-admin approves before the
connection can be used in `live`, from Reviews.

## Merchants (partner)

```
┌ Merchants                                 [ Declare ] [ Import ] Search…  │
│  Reference    State        Hires             Attention        Last active │
│  m_10422      Linked       Bookkeeper        —                 2 h ago    │
│  m_10423      Linked       Bookkeeper, Stock ⚠ consent needed  1 d ago    │
│  m_10424      Declared     —                 Owner has not signed in      │
│  m_10425      Suspended    —                 Paused by you     12 d ago   │
└───────────────────────────────────────────────────────────────────────────┘
```

The list is keyed by the partner's own reference, because that is the id the
partner has in its hand when it opens this page. **Declare** and **Import**
take a reference, a business name and the owner's email — the declaration
that lets an owner link by signing in. The email is not shown again; the
row says only that an owner was declared.

A merchant's page has:

- **Policy** — the partner's layer for this one merchant: tools switched
  off, approvals tightened, rollouts held. This is where "configure any of
  those tools for the customers" is done for a single customer.
- **Hires** — listing, revision, state, the reason for any attention.
- **Connection** — whether this merchant's credential is present and
  accepted; Re-send for a provisioned credential; Confirm for a credential
  change that is waiting.
- **Events** — the webhook deliveries and inbound events for this merchant.
- **Suspend / Unlink** — both behind a confirmation that says what stops.
  Neither touches the merchant's account.

It shows nothing from inside the merchant's team
([tenancy-and-identity.md](tenancy-and-identity.md) → "What the partner's
staff can see").

## Install (partner)

```
┌ Install                                                    Test │ Live    │
│ 1  Where it runs                                                          │
│    https://pos.example      https://staging.pos.example       [ Add ]     │
│                                                                           │
│ 2  The script                                                             │
│    <script async src="https://embed.nessie.works/v1/bridge.js"            │
│            data-key="npk1_test_8f2c…"></script>              [ Copy ]     │
│    Nessie.init({ merchant: '<your id for this business>' })               │
│    ✓ seen on pos.example 4 min ago   ✗ refused on www.pos.example         │
│      That origin is not registered.                          [ Add it ]   │
│                                                                           │
│ 3  Server key (only for events, tasks, credentials, declaring merchants)  │
│    nsk1_test_…  created 3 Oct, last used 2 min ago  [ Roll ] [ Restrict ] │
│                                                                           │
│ 4  Webhooks (optional)                                                    │
│    https://pos.example/hooks/nessie   ✓ verified   14 events  [ Edit ]    │
│    Recent deliveries  hire.created 200 · task.completed 200 · … [ Log ]   │
└───────────────────────────────────────────────────────────────────────────┘
```

The first two steps are the whole of tier 0. Step 2 reports what the Bridge
itself saw — where it loaded and where it was refused, with the reason —
because "it doesn't work" is the most expensive message in an integration.
A secret key is shown once, at creation. The delivery log shows each
webhook's attempts and offers Replay.

## Partners and Reviews (super-admin)

**Partners** enrols a partner (its organisation, a key handle, the test
environment), enables live when its checklist is complete, and suspends
one — which stops its listings, events, tasks and connection everywhere and
leaves every merchant's account alone.

**Reviews** is the queue of connections and site-map changes waiting for a
decision before `live`. Each item opens the same page the partner sees, with
the differences since the last approved revision first, and for a site map,
every action whose class is new or changed. A review records who approved
and against which hash.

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
| An ordinary agent's page, in a publishing organisation | Publish as an offer | A draft revision built from that agent |
| A hired agent's page in the full product | "Managed by its hire" with what may be changed | The hire's settings |
| Apps (`/admin/apps`) for a partner | "Connect your own system for your customers" | Connections → New |
| An alert about a failing flow or a rejected credential | The alert's link | The connection's page at that operation or flow |

## Verification

Each screen gets a fixture suite in the pattern of the admin's existing ones
— the real components over answered HTTP, at 1280 and 390 px, in English,
German and Czech, with screenshots — and the real-stack halves named in
[delivery.md](delivery.md). Two things are asserted and not only pictured,
because a picture cannot show them: the payload a save posts (a lock that
renders but is not sent is invisible), and that the access preview equals
the access list the hire route later serves for the same revision.
