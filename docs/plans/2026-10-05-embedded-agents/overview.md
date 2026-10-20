# Nessie Embedded — agents as employees inside a partner's product

Status: historical design, 2026-10-05. At that date none of this was built. It is the contract
the implementation phases will build to. Every claim about what exists today
was read from the code or from the sibling repositories on 2026-10-05 and
carries its path; an independent review sampled the claims and its findings
are folded in.

The current-page subset now has an implementation contract in
[Site Agent Toolbox](../../site-agent-toolbox.md): a standalone script,
protected conversation frame, exact selected-team inference and privacy-reviewed
procedures. The partner marketplace, unattended backend jobs and commercial
subscription/trial design below remain future scope.

## Table of contents

| File | Concern |
|---|---|
| [product-and-journeys.md](product-and-journeys.md) | Who the actors are, the three integration tiers, every journey from partner sign-up to a merchant ending a hire, the sidebar's screens, and where each capability lives (Rule zero) |
| [tenancy-and-identity.md](tenancy-and-identity.md) | A merchant as an ordinary Nessie account; linking it to the partner's own id; signing in inside the sidebar; who unattended work acts for |
| [offers-and-hiring.md](offers-and-hiring.md) | The Offer: a versioned agent definition; the four configuration layers and their locks; hiring as consent to an exact access list; stamping; rollout |
| [console.md](console.md) | The configuration interface at `/admin/embedded`: its information architecture, every screen, the offer editor, the test bench |
| [capability-matrix.md](capability-matrix.md) | Every tool category and platform capability Nessie has, whether a hired agent may hold it, how it is switched in the offer editor and what the merchant sees |
| [partner-api.md](partner-api.md) | The server-to-server API, authentication, events in, tasks, signed webhooks out, environments, SDKs |
| [api-connections.md](api-connections.md) | Connecting a system that has an API: self-discovery from a specification, a collection, documentation or probing; generated tools; review; credentials per merchant; drift |
| [bridge.md](bridge.md) | Connecting a system that has no API: the script, the sidebar frame, the in-page agent, the closed verb grammar as a third browser transport, safety on the page |
| [site-learning.md](site-learning.md) | How an agent learns a web product once and reuses it for every merchant: the site map, exploration, verification, review, health |
| [billing-and-metering.md](billing-and-metering.md) | Identifying who pays: the merchant's own account, the deal's tariff, caps, what Nessie must never store, what would be needed for a partner to pay instead |
| [security-and-compliance.md](security-and-compliance.md) | Threat model, prompt injection through pages and APIs, consent, disclosure, audit, data protection roles, limits for finance work |
| [delivery.md](delivery.md) | Dependencies on other plans and repositories, phases with exit criteria, verification, standards to write, risks, open questions |

## What Ondrej asked for

> Design an interface that allows us to sell agents as employees at a B2C
> level. A POS company lets their customers hire our agents to do finance,
> integrated into their platform. We need the interface to configure any of
> our tools and functionality for those customers, so the compute and our
> know-how are super easy to integrate. Connect their existing systems: if
> they have an API it needs to self-discover how to work with it; if a
> programme has no API, a widget living as a sidebar on the existing page
> navigates the website with JavaScript, learns how to use it and talks to the
> clients. Identify those clients by IDs and do billing.

Seven requirements, each owned by a chapter: sell a hireable agent (offers-and-
hiring), configure everything Nessie can do (console, capability-matrix), make
integration trivial (product-and-journeys → tiers, partner-api), learn an API
(api-connections), work a product that has none (bridge, site-learning),
identify the customer (tenancy-and-identity), and bill (billing-and-metering).

"B2C" here is three parties, and the plan uses three words for them. The
**partner** is the POS company. A **merchant** is one of the partner's
customers — a business, or a sole trader, that hires an agent. A **member** is
a person at that merchant using the partner's product.

## Decided on 2026-10-05: merchants get a Nessie account

The first draft of this plan had the partner *vouch* for its customers'
people, so nobody would ever see a Nessie sign-in. That needed a new kind of
user in UOA, a payer that spans organisations, and a session handed through
the partner's page — and the review showed the last of those could not be
made safe.

Ondrej's decision replaces it: **each merchant gets a Nessie account as part
of the implementation deal.** This plan reads that as: every merchant is an
ordinary Nessie organisation with ordinary members who sign in to Nessie —
inside the sidebar, once per browser — and whose billing is the account's
own. If the intended meaning was instead one account for the partner, with
its customers inside it, the identity and billing chapters change and the
rest stands; that alternative is weighed under D2.

What the decision buys:

- **Identity needs nothing new.** Members are UOA users with verified
  mailboxes. No amendment to UOA's brief, no new user kind, no local
  identity.
- **Billing needs nothing new.** A merchant organisation is a UOA billing
  customer like any other: its tariff, its credits, its statements.
- **The integration gets smaller.** With no session to hand over, tier 0 is
  one script tag and no backend work at all.
- **The hardest security problem disappears.** No credential ever passes
  through the partner's page, and the partner's backend can never act as one
  of its customers' people.

What it costs: a member signs in to Nessie once in each browser, and the
partner and the merchant link the two accounts once
([tenancy-and-identity.md](tenancy-and-identity.md) → "Linking").

## The shape in one paragraph

A partner signs an agreement, gets a row in Nessie and a section of the admin
called Embedded. There it lists **offers** — hireable agents such as a
Bookkeeper, each a versioned package of instructions, know-how documents,
tools, routines, approval rules and limits that Nessie's own people author —
connects its own system once (by pointing discovery at its API, or by letting
an agent learn its web product through the sidebar), and pastes one script tag
into its product. Each merchant has its own Nessie account, set up as part of
the deal and linked to the partner's id for that merchant. A member opens the
sidebar — an iframe on Nessie's origin — signs in to Nessie there once, and
sees the employees their business can hire. Pressing Hire shows the exact list
of what that employee will be able to do; agreeing stamps the merchant's own
copy of the agent into its team through the creation and grant functions the
admin already uses. The agent works through generated API tools where the
partner has an API, and through a small in-page script that speaks the
existing closed browser grammar — observe, click, type, press, scroll,
navigate, by node id — where it does not. Every run is attributed to the
merchant's organisation and to a real person, so Ledger meters it and UOA
bills it on the merchant's own account, and Nessie stores no price.

## The system in one picture

```
 Partner's product, in the member's browser          Partner's backend
┌─────────────────────────────────────────────┐    ┌──────────────────────────┐
│ host page (partner's origin)                │    │ secret key               │
│ ┌──────────────┐  MessageChannel  ┌───────┐ │    │  declare merchants       │
│ │ page agent   │◄────────────────►│sidebar│ │    │  send events, tasks      │
│ │ observes and │                  │frame  │ │    │  provision credentials   │
│ │ acts on DOM, │                  │Nessie │ │    │  ◄ signed webhooks       │
│ │ no credential│                  │origin │ │    └────────────┬─────────────┘
│ └──────────────┘                  └───┬───┘ │                 │
└───────────────────────────────────────┼─────┘                 │
          the member's own Nessie session│          acts as the partner only
                                        ▼                       ▼
                    ┌────────────────────────────────────────────────┐
                    │ Nessie API   /api/embed/v1      /api/partner/v1 │
                    │ worker       runs · tools · routines · bridge   │
                    └──────┬───────────────┬─────────────────┬───────┘
                           │               │                 │
                          UOA           Ledger        partner's API
                  people, organisations, metered      generated tools,
                  billing, credits       execution    pinned egress
```

## What exists and what is new

| Need | Reused as it is | New |
|---|---|---|
| A tenant per merchant | An ordinary organisation and team, created by its owner as every organisation is | `EmbedPartner`, `EmbedTenant` (the link to the partner's id) |
| A person | A UOA user; UOA's sign-in; UOA's invitations | Signing in from a frame on another site (a partitioned session slot) |
| A session for the sidebar | The access JWT, `AuthSession`, the per-credential route allowlist in `api/src/lib/global-auth-hook.ts` | The `embedded` session surface |
| A hireable agent definition | The agent package manifest designed in `docs/plans/2026-09-17-agent-package-portability/`; `createAgentRecord`; `writeCanonicalAgentCore`; the explicit-grant writers | `EmbedOffer`, revisions, listings, `EmbedHire`, layered locks, rollout |
| Tools from an API | `ToolRegistryEntry`, review states, fingerprinted grants, `tool_catalog`, `safeFetch`, the unfinished `http` transport (`worker/src/run/tool-http.ts`) | Discovery (ingest, plan, test, revise), the declarative connector, dispatch of `http` rows |
| Working a page | The closed verb grammar (`ExecutorBrowserActArgumentsSchema`), accessibility-tree observation, the browser grant model | The Bridge script, the page transport, the site map |
| Chat, cards, approvals | `POST /api/threads/:threadId/messages`, thread and user SSE streams, agent cards, approval cards | A chat-surface package extracted from the admin; the sidebar frame |
| Paying | Everything: the merchant's tariff, credits, budgets, statements and Stripe lifecycle in UOA; Ledger attribution | Nothing for the merchant-pays model. A partner paying instead is later work in UOA |
| Telling the partner | Nothing — Nessie has no outbound webhooks and no machine credential | `/api/partner/v1`, signed webhooks, partner events |

## Still Ondrej's to decide

1. **The partner agreement.** The draft Terms prohibit a customer to "resell
   or rebrand Nessie Cloud, or use it as the backend of a competing product"
   (`web/src/pages/terms.tsx:62`). The implementation deal is the carve-out;
   it is a legal document and a prerequisite.
2. **What the deal's tariff charges for.** Nessie's published price is per
   user. A merchant's five staff who only read a report would each be a
   seat under the standard tariff. The deal needs a tariff that says what an
   embedded merchant pays for — recommended: the hires and their work, not
   seats ([billing-and-metering.md](billing-and-metering.md)).
3. **The partner → merchant link is enrolment, not structure.** UOA owns the
   organisation structure and has no concept of one organisation standing
   over others. This plan keeps that true: `EmbedTenant` says "this
   organisation is the Nessie account of partner P's merchant m", and gives
   the partner nothing inside it. If Ondrej reads that as a second copy of
   org structure, it moves into UOA and Nessie reads it through the API.

## Decisions

Each decision names its reason and what it rejects. The chapters carry the
shapes.

### D1. Three parties, one product surface, no fork

Embedded is a surface of the one Nessie: the same agents, runs, tools, grants,
approvals, audit and disclosure rules, reached through a sidebar and no
longer only through the admin. A hired agent is an ordinary `Agent` row in
the merchant's team.

*Rejected:* a separate "lite" runtime or a white-label deployment per partner.
Either one forks the grant, disclosure and billing rules that took a year to
get right, and Rule zero's fourth check forbids a second implementation of the
same surface.

### D2. A merchant is an ordinary Nessie account; the partner is another

Each merchant is its own UOA organisation with its own members, created the
way every organisation is. Isolation, the settings cascade, the payer and
Ledger's attribution all key on organisation and team already, so a merchant
is identified, metered and billed with no new dimension anywhere.

*Rejected:* one account for the partner with merchants as teams inside it —
UOA caps an organisation at 1,000 teams (`config-org-features.schema.ts:63`),
the partner's owners and admins would be administrators inside every
merchant's team, and the merchants' people would still need identities.
Its one attraction is real: the partner would simply pay for everything,
through the organisation-wide billing responsibility that exists. A partner
that wants to pay is served instead by D20's later option. *Rejected:* a
Nessie-local sub-tenant under one shared organisation — the "flattening" the
identity invariant names as a violation.

### D3. A member is an ordinary UOA user who signs in inside the sidebar

The sidebar frame is a Nessie client on Nessie's origin. A member signs in
there with UOA's own sign-in, once per browser, and the frame holds the
session. Colleagues join through UOA's existing invitations.

*Rejected:* the partner vouching for people. It needed a user kind UOA's
brief forbids ("Email is the canonical user identifier"), a membership write
on a partner's word that the team model forbids, and it made the partner's
backend able to act as any of its customers' people. *Rejected:* runs that
act as the agent with no person — `completeLedgerAttribution` throws
`LEDGER_ATTRIBUTION_REQUIRED` without a `user_id`, approvals need an
approver, and disclosure needs a reader.

### D4. The two accounts are linked once, and both sides must agree

`EmbedTenant` binds the partner's id for a merchant to one Nessie
organisation. It is created only when the merchant's owner asks from inside
their Nessie session *and* the partner confirms that id belongs to that
business — by having declared the owner's email in advance, which UOA then
verified, or by confirming the link from its backend.

*Rejected:* trusting the id the page passes. A page can say anything; an
organisation linked to the wrong id would receive another merchant's
credential and events.

### D5. The sidebar's session is a Nessie session of a new surface, held only in the frame

It is minted by the same session service, has an `AuthSession` row and the
same claims, carries `surface: "embedded"`, and is accepted only on an
explicit route allowlist — the way a `nag1_` credential is accepted only on
`/mcp`. It never leaves the frame.

*Rejected:* a parallel token format, and the admin's full session reused in
a frame on someone else's site.

### D6. An offer is a versioned agent package with an envelope

The definition format is the `nessie-agent.json` manifest the package-
portability plan already designed, plus an `offer` extension: surfaces,
required connections, routines, approval policy, locks and an opaque plan
reference. Revisions are immutable; a hire pins one.

*Rejected:* code blueprints (`GlobalAgentBlueprint`) — they change only by
redeploy, their rows are `systemManaged` and immutable, and they stamp one per
organisation. *Rejected:* `cloneAgentRecord` — same organisation only, and
shallow. *Rejected:* a second definition format beside the package manifest.

### D7. Four layers, with locks a person can see; access only ever narrows

Offer revision → partner listing → the partner's policy for one merchant → the
merchant's own choices. For a field that is a choice — a name, a routine's
hour — the most specific unlocked layer wins, and a lock comes back with the
answer so a control is greyed and says who decided. For a field that is
access — a tool, an approval rule, a cap — a lower layer can only subtract.

*Rejected:* free editing of the stamped agent (a rollout could never be
reasoned about) and a fully frozen agent (a merchant cannot even set the hour
its books close).

### D8. Hiring is consent to an exact access list, and the consent is the grant authority

The hire screen lists what the employee will read, what it will change and
when it will ask first, generated from the pinned revision. Agreement by an
owner or admin is recorded against that revision's hash and is the authority
under which protected tools are granted, through the existing explicit-grant
writer, as that person. A revision that widens access needs a new consent.

*Rejected:* grants written by the partner on the merchant's behalf, and a
terms-of-service checkbox standing in for the list.

### D9. Unattended work acts as the person who hired

A nightly close or a "day closed" event has no live person. It runs as the
captured origin of the member who consented, the schedule precedent
(`captureScheduledLaunchOrigin`), and stops loudly — hire paused, health
reason stored, one alert — when that person's authority ends, until another
owner re-authorises.

*Rejected:* a service identity per merchant (UOA has none, and inventing one
is inferring a principal) and silent fallback to "the agent".

### D10. Rollout is pinned, staged and reversible

Publishing a revision changes nobody. A rollout moves hires to it in stages,
re-applies each hire's overlay, holds any hire whose consent the new revision
outgrows, and can be reversed to the previous pin.

*Rejected:* the blueprint behaviour, where every organisation changes at the
next deploy.

### D11. The configuration interface is one section of the admin

`/admin/embedded` is the home for a partner's staff and, for the platform
acts — enrolling a partner, authoring offers, approving a connection for
live — for Nessie's own. Platform acts are gated on the instance super-admin
flag, not on membership of some organisation.

*Rejected:* a separate partner portal application, and authority derived
from which organisation someone happens to belong to.

### D12. The partner's API acts as the partner and as nobody else

`/api/partner/v1`, authenticated by a secret key, lets a partner declare
merchants, confirm links, post events and tasks, provision credentials and
read the state of hires. It cannot read a conversation, send a message as a
person, approve or hire. Outbound webhooks are signed, retried, replayable
and carry pointers, not content.

*Rejected:* letting a partner's backend act for its customers' people;
webhook triggers as the integration surface (fire-and-forget into a channel
nobody at the partner can read); widening the `/mcp` server, whose scopes
deliberately exclude chat, runs and agents.

### D13. A system with an API becomes a declarative connector, reviewed before any merchant uses it

Discovery ingests a specification, a collection, documentation or the result
of probing, an agent plans the tools, and deterministic code validates and
dry-runs them. The output is a set of declarative HTTP operations — no
generated code runs — projected into `ToolRegistryEntry` rows through the
rules MCP tools already follow.

*Rejected:* generated plugins that execute code, a generated MCP server per
partner that Nessie would have to host, and a hand-written adapter per
partner.

### D14. Discovery never guesses a write

Reads are tested against credentials the partner supplies; a write is called
only against an environment the partner declares to be a sandbox. Every
operation carries a class the reviewer confirmed, and an unclassified one
does not validate.

*Rejected:* inferring a class from a name or a verb alone — the categories
standard forbids prefix inference, and `POST /search` is a read.

### D15. One connection, per-merchant credentials the merchant never pastes

The partner provisions each merchant's credential through the API, or accepts
calls signed by Nessie that name the merchant. A merchant typing an API key
into a card is the last resort.

*Rejected:* one partner-wide credential used for every merchant — a prompt
injection in one tenant would be one argument away from another tenant's data.

### D16. The Bridge is a loader, a frame and an in-page agent, and the page holds no credential

The sidebar is an iframe on Nessie's origin: the member signs in there, it
holds the session and talks to the API. The page agent is a script in the
partner's page: it reads and acts on the DOM, holds nothing, and never calls
Nessie. They speak over a `MessageChannel` after an origin-checked handshake.
No token, code or key ever crosses to the page.

*Rejected:* one script doing everything in the page, a session handed to the
frame through the page (any script on the page could take one), an iframe
alone (it cannot touch the page), a browser extension as the primary route,
and proxying the partner's site through Nessie.

### D17. The page is a third transport of the browser grammar, used only while its person is there

The model sees node ids from an accessibility-shaped observation and the same
five actions the cloud browser and the executor accept. It never supplies a
selector, a coordinate or a script. Page tools are admitted only in a run
whose requester is live, in that member's own conversation, and commands go
only to that member's own page.

*Rejected:* giving the model `document.querySelector` or free JavaScript, and
a routine acting through whichever tab happens to be open.

### D18. A site is learned once per partner, as structure, corroborated and reviewed

The site map holds routes, landmarks, actions, forms and flows — never a
merchant's data. A change proposed from a merchant's run must be seen at
several merchants and match the demonstration account before a person
reviews it.

*Rejected:* storing selectors as the truth (they rot on the next deploy), a
map per merchant (the same product learned ten thousand times) and automatic
promotion of anything one tenant's agent saw.

### D19. Decisions are made on Nessie's origin, in every tier

Consent to a hire, approval of a write, and every destructive action are
rendered by the sidebar frame and pressed there. Nothing the page draws, and
nothing the partner's backend sends, can approve anything.

*Rejected:* an in-page confirm dialog and an approval route in the partner
API — the party integrating must not be the party able to say the customer
agreed.

### D20. Billing is the merchant's own account in UOA; Nessie stores no price

A merchant organisation is a UOA billing customer under the deal's tariff. A
hire stores an opaque reference to a UOA-owned plan and nothing commercial.
Paid work is admitted the way all paid work is: Ledger reserves against the
payer through UOA and fails closed.

*Rejected:* rating, markup, balances or invoices in Nessie; a usage export
built from Nessie's telemetry. *Deferred:* a partner paying for its
merchants. It needs a payer that spans organisations, which UOA does not
have; it is specified as later work and is not needed to launch.

### D21. Work that needs the page waits for the page

When a task needs a page and nobody has it open, the run parks with a reason
the sidebar and the partner's webhook both state, and continues when that
member opens the page and presses Continue. A cloud browser driven from the
same site map is the unattended transport, later, under its own consent.

*Rejected:* failing the task, and a hidden browser acting with a member's
login.

### D22. A merchant's account is a whole Nessie account

Nothing about it is cut down. Its members can open the full product at any
time and find the same employees, conversations and documents there; the
sidebar is one way in.

*Rejected:* a restricted "embedded-only" organisation kind — a second shape
of tenant that every access rule would have to learn about.

### D23. A partner's events and tasks are their own confined source

An event or a task posted by the partner wakes a hire as the member who
hired, limited per merchant, with only the tools that routine names in the
reviewed offer. Its payload is data.

*Rejected:* Nessie's open events (no confinement, no limit, and an
organisation admin must publish them) and its untrusted catalogue events
(confined so tightly that no connector tool is built at all).

## The ten most important decisions

1. A merchant is an ordinary Nessie account; identification, metering and billing need no new dimension (D2, D20).
2. A member signs in to Nessie inside the sidebar; the partner vouches for nobody and can act as nobody (D3, D12).
3. The two accounts are linked once, with both sides agreeing (D4).
4. An offer is a versioned agent package; four layers resolve with visible locks and access only narrows (D6, D7).
5. Hiring is consent to an exact access list, and that consent is the grant authority (D8).
6. Unattended work acts as the person who hired, and stops loudly when they cannot stand behind it (D9).
7. An API becomes declarative tools after discovery and a human review; no generated code runs (D13, D14).
8. The session lives in Nessie's frame; the in-page script has DOM access and no credential (D16).
9. The page speaks the existing closed grammar, only while its person is there, and a site is learned once per partner as reviewed structure (D17, D18).
10. Every decision is made on Nessie's origin (D19).

## Limits, stated up front

- **"Configure any of our tools" means any tool the programme has opened.**
  Whether a builtin can be held by a hired agent at all is declared on the
  tool, in code, by design; the Console switches what is opened, per offer,
  per partner and per merchant. A third of today's categories are not opened
  ([capability-matrix.md](capability-matrix.md)).
- **A system with neither an API nor a web page has no route.** A native
  till application is reachable only through whatever its back office
  exposes.
- **One sign-in per browser.** That is the price of the partner vouching for
  nobody.

## Glossary

- **Partner** — the company whose product embeds Nessie. One UOA organisation
  for its staff, one `EmbedPartner` row.
- **Merchant** — a customer of the partner, with its own Nessie account: one
  UOA organisation, linked by an `EmbedTenant` row to the partner's id for it.
- **Member** — a person at a merchant. An ordinary UOA user.
- **Offer** — a hireable agent definition. **Revision** — one immutable
  version of it.
- **Listing** — a partner's decision to make an offer hireable by its
  merchants, with the partner's overlay and plan.
- **Hire** — one listing taken up by one merchant; it owns the stamped agent
  or agents.
- **Console** — the Embedded section of the admin, `/admin/embedded`.
- **Bridge** — the script a partner installs: the **sidebar** frame and the
  **page agent**.
- **System connection** — the partner's own system as the agent reaches it: an
  **API connection** or a **page connection** (the Bridge plus a site map).
- **Site map** — the reviewed description of a web product's structure.

## Phases (detail in delivery.md)

| Phase | Outcome |
|---|---|
| 0 | The partner agreement and the deal's tariff; contracts and schemas |
| 1 | One design partner, one offer checked into the repository, the sidebar with sign-in, linking, chat and hiring, a hand-written connection in the final manifest format with per-merchant credentials |
| 2 | Offers as data: editor, revisions, listings, layers, rollout; the Console |
| 3 | API connections: discovery, review, drift; partner events and tasks; webhooks out |
| 4 | The page transport and site maps |
| 5 | Later: unattended cloud browser from the site map, dashboards in the sidebar, public SDK packages, partner-authored offers, a partner paying for its merchants |
