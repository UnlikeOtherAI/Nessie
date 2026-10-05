# Nessie Embedded — agents as employees inside a partner's product

Status: design, 2026-10-05. Nothing in this plan is built. It is the contract
the implementation phases will build to, and it names four decisions that are
Ondrej's to make before any code is written (see "Decisions that are not mine
to make"). Every claim about what exists today was read from the code or from
the sibling repositories on 2026-10-05 and carries its path.

## Table of contents

| File | Concern |
|---|---|
| [product-and-journeys.md](product-and-journeys.md) | Who the actors are, the three integration tiers, every journey from partner sign-up to a merchant ending a hire, the sidebar's screens, and where each capability lives (Rule zero) |
| [tenancy-and-identity.md](tenancy-and-identity.md) | Partner, merchant and member mapped onto UOA organisations, teams and users; partner-vouched identity; the embedded session; who unattended work acts for |
| [offers-and-hiring.md](offers-and-hiring.md) | The Offer: a versioned agent definition; the four configuration layers and their locks; hiring as consent to an exact access list; stamping; rollout |
| [console.md](console.md) | The configuration interface at `/admin/embedded`: its information architecture, every screen, the offer editor, the test bench |
| [capability-matrix.md](capability-matrix.md) | Every tool category and platform capability Nessie has, whether a hired agent may hold it, how it is switched in the offer editor and what the merchant sees |
| [partner-api.md](partner-api.md) | The server-to-server API, authentication, events in, signed webhooks out, the headless path, environments, SDKs |
| [api-connections.md](api-connections.md) | Connecting a system that has an API: self-discovery from a specification, a collection, documentation or probing; generated tools; review; credentials per merchant; drift |
| [bridge.md](bridge.md) | Connecting a system that has no API: the script, the sidebar frame, the in-page agent, the closed verb grammar as a third browser transport, safety on the page |
| [site-learning.md](site-learning.md) | How an agent learns a web product once and reuses it for every merchant: the site map, exploration, verification, review, health |
| [billing-and-metering.md](billing-and-metering.md) | Identifying who pays: the commercial unit, partner-pays and merchant-pays, admission, what UOA and Ledger must gain, what Nessie must never store |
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

## The shape in one paragraph

A partner signs an agreement, gets a row in Nessie and a section of the admin
called Embedded. There it lists **offers** — hireable agents such as a
Bookkeeper, each a versioned package of instructions, know-how documents,
tools, routines, approval rules and limits that Nessie's own people author —
connects its own system once (by pointing discovery at its API, or by letting
an agent learn its web product through the sidebar), and pastes one script tag
and one backend endpoint into its product. From then on each merchant is a
UOA organisation with one team, created by Nessie on demand; each member is a
UOA user the partner vouches for; and a merchant who presses Hire reads the
exact list of what that employee will be able to do, agrees, and gets its own
copy of the agent stamped into its team through the creation and grant
functions the admin already uses. The member talks to the agent in a sidebar
that is an iframe on Nessie's origin; the agent works through generated API
tools where the partner has an API, and through a small in-page script that
speaks the existing closed browser grammar — observe, click, type, press,
scroll, navigate, by node id — where it does not. Every run is attributed to
the merchant's own organisation and to a real person, so Ledger meters it and
UOA bills it with no new dimension: who pays is a link inside UOA, and Nessie
stores no price.

## The system in one picture

```
 Partner's product, in the member's browser          Partner's backend
┌─────────────────────────────────────────────┐    ┌──────────────────────────┐
│ host page (partner's origin)                │    │ secret key + signing key │
│ ┌──────────────┐  MessageChannel  ┌───────┐ │    │  mint session            │
│ │ page agent   │◄────────────────►│sidebar│ │    │  upsert merchant, member │
│ │ observes and │                  │frame  │ │    │  send events             │
│ │ acts on DOM, │                  │Nessie │ │    │  ◄ signed webhooks       │
│ │ no network   │                  │origin │ │    └────────────┬─────────────┘
│ └──────────────┘                  └───┬───┘ │                 │
└───────────────────────────────────────┼─────┘                 │
                 embedded session bearer│      secret key + member assertion
                                        ▼                       ▼
                    ┌────────────────────────────────────────────────┐
                    │ Nessie API   /api/embed/v1      /api/partner/v1 │
                    │ worker       runs · tools · routines · bridge   │
                    └──────┬───────────────┬─────────────────┬───────┘
                           │               │                 │
                          UOA           Ledger        partner's API
                  people, organisations, metered      generated tools,
                  payer, credits         execution    pinned egress
```

## What exists and what is new

| Need | Reused as it is | New |
|---|---|---|
| A tenant per merchant | `Organization.externalOrgId` 1:1 with a UOA organisation; `createUoaOrganisation` in backend mode (`packages/team-admin/src/uoa-org-provisioning.ts`) | `EmbedPartner`, `EmbedTenant` (product enrolment only) |
| A person the partner vouches for | `User.uoaSub`, subject assertions, RFC 8693 exchange | UOA: partner-vouched subjects (request U1) |
| A browser session without UOA's login screen | The access JWT, `AuthSession`, the per-credential route allowlist in `api/src/lib/global-auth-hook.ts` | The `embedded` session surface and its mint route |
| A hireable agent definition | The agent package manifest designed in `docs/plans/2026-09-17-agent-package-portability/`; `createAgentRecord`; `writeCanonicalAgentCore`; the explicit-grant writers | `EmbedOffer`, revisions, listings, `EmbedHire`, layered locks, rollout |
| Tools from an API | `ToolRegistryEntry`, review states, fingerprinted grants, `tool_catalog`, `safeFetch`, the unfinished `http` transport (`worker/src/run/tool-http.ts`) | Discovery (ingest, plan, test, revise), the declarative connector, dispatch of `http` rows |
| Working a page | The closed verb grammar (`ExecutorBrowserActArgumentsSchema`), accessibility-tree observation, the browser grant model | The Bridge script, the page transport, the site map |
| Chat, cards, approvals | `POST /api/threads/:threadId/messages`, thread and user SSE streams, agent cards, approval cards | A chat-surface package extracted from the admin; the sidebar frame |
| Paying | Ledger attribution, UOA credits, credit budgets, recurring add-ons, statements | UOA: payer link, hire as a unit, partner statement (requests U3–U5) |
| Telling the partner | Nothing — Nessie has no outbound webhooks and no machine credential that acts for an organisation | `/api/partner/v1`, signed webhooks |

## Decisions that are not mine to make

Global instructions require that a design which touches UOA-owned identity or
structure stops and says so. Four things here do.

1. **Partner-vouched identity amends UOA's brief.** UOA states "Email is the
   canonical user identifier" and accepts "Only provider-verified emails"
   (`UnlikeOtherAuthenticator/Docs/brief.md:39,561`). A member whom the
   partner authenticated has no mailbox UOA verified. This plan proposes a new
   kind of UOA user for exactly this case (D3, request U1) and a pilot path
   that needs no UOA change. It does **not** propose any local user store in
   Nessie; that alternative is rejected below.
2. **The partner → merchant edge.** UOA owns the organisation structure and
   has no concept of one organisation standing over others. This plan keeps
   that true: the edge is two things, neither of which is hierarchy — a
   product enrolment in Nessie ("this organisation is a merchant of partner
   P", the `ProductTeamEnablement` precedent) and a payer link in UOA (D2,
   D18). If Ondrej reads the enrolment as a second copy of org structure, it
   moves into UOA whole and Nessie reads it through the API.
3. **Cross-organisation billing is new UOA work.** Payer scopes today are one
   organisation or one team; nothing lets a partner pay for other
   organisations, and nothing bills a per-hire unit. Requests U3–U5 are
   proposals to the UOA side, not designs of its internals.
4. **The Terms and the licence forbid the business as written.** The draft
   Terms prohibit a customer to "resell or rebrand Nessie Cloud, or use it as
   the backend of a competing product" (`web/src/pages/terms.tsx:62`). A
   partner programme is a separate agreement that carves this out; it is a
   legal document, listed in delivery as a prerequisite.

## Decisions

Each decision names its reason and what it rejects. The chapters carry the
shapes.

### D1. Three parties, one product surface, no fork

Embedded is a surface of the one Nessie: the same agents, runs, tools, grants,
approvals, audit and disclosure rules, reached through a sidebar and an API
and no longer only through the admin. A hired agent is an ordinary `Agent`
row in the merchant's team.

*Rejected:* a separate "lite" runtime or a white-label deployment per partner.
Either one forks the grant, disclosure and billing rules that took a year to
get right, and Rule zero's fourth check forbids a second implementation of the
same surface.

### D2. A merchant is a UOA organisation with one team; the partner is another

Isolation, the settings cascade, the payer scope and Ledger's attribution all
key on organisation and team already, so a merchant that is its own
organisation is identified and metered with no new dimension anywhere. Nessie
already creates organisations in UOA backend mode with a named owner.

*Rejected:* a merchant as a team inside the partner's organisation — UOA caps
an organisation at 1,000 teams (`config-org-features.schema.ts:63`), the
partner's owners and admins would be administrators inside every merchant's
team, and organisation-wide billing responsibility is all-or-nothing.
*Rejected:* a Nessie-local sub-tenant under one shared organisation — it is
the "flattening" the identity invariant names as a violation.

### D3. A member is a UOA user the partner vouches for

The partner proves who is asking with a signed assertion; Nessie asks UOA to
resolve `(identity source, external subject)` to a user, creating it when it
is absent. That user has no password and no trusted email, is never matched to
an existing account by email, and carries the `tv` epoch and domain role that
subject assertions, token exchange and Ledger delegation already require.
Nessie keeps only `User.uoaSub`, as it does today.

*Rejected:* local users or a guest table in Nessie (a second identity
authority). *Rejected:* runs that act as the agent with no person, the
`clients.reply` shape — `completeLedgerAttribution` throws
`LEDGER_ATTRIBUTION_REQUIRED` without a `user_id`, approvals need an approver,
and disclosure needs a reader. *Rejected as the target, kept as the pilot:*
making every member sign in through UOA's own screen.

### D4. The partner proves itself twice; the browser holds only a session

Server calls carry the partner's secret key and, when they act for a person, a
member assertion signed with the partner's own key — the estate's pattern
(app key plus signed assertion, as DeepCRM and Ledger authenticate Nessie).
The browser receives a short-lived embedded session minted by the partner's
backend; the secret key never reaches a page.

*Rejected:* a key in the script tag (anyone can read it), cookies (third-party
cookies are partitioned or blocked inside an iframe), and a bearer secret
alone (a leaked key would impersonate any member with no short-lived proof).

### D5. The embedded session is a Nessie session of a new surface, not a new auth system

It is minted by the same session service, has an `AuthSession` row and the
same claims, and is accepted only on an explicit route allowlist — the way a
`nag1_` credential is accepted only on `/mcp`.

*Rejected:* a parallel token format with its own middleware. There must be one
canonical session source.

### D6. An offer is a versioned agent package with an envelope

The definition format is the `nessie-agent.json` manifest the package-
portability plan already designed, plus an `offer` extension: surfaces,
required connections, routines, approval policy, locks and an opaque plan
reference. Revisions are immutable; a hire pins one.

*Rejected:* code blueprints (`GlobalAgentBlueprint`) — they change only by
redeploy, their rows are `systemManaged` and immutable, and they stamp one per
organisation. *Rejected:* `cloneAgentRecord` — same organisation only, and
shallow. *Rejected:* a second definition format beside the package manifest.

### D7. Four layers, resolved like scoped settings, with locks a person can see

Offer revision → partner listing → the partner's policy for one merchant → the
merchant's own choices. The most specific value wins and resolution stops at
the first layer marked locked, which comes back with the answer so a control
is greyed and says who decided — the `ScopedSetting` contract, applied to
agent definitions.

*Rejected:* free editing of the stamped agent (a rollout could never be
reasoned about) and a fully frozen agent (a merchant cannot even set the hour
its books close).

### D8. Hiring is consent to an exact access list, and the consent is the grant authority

The hire screen lists what the employee will read, what it will change and
when it will ask first, generated from the pinned revision. Agreement by an
owner or admin is recorded against that revision's hash and is the authority
under which protected tools are granted, through the existing explicit-grant
writer. A revision that widens access needs a new consent before it applies.

*Rejected:* grants written by the partner on the merchant's behalf with no
merchant decision, and a terms-of-service checkbox standing in for the list.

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

`/admin/embedded` is the home for Nessie's own staff and for a partner's
staff: the same screens, scoped by entitlement. It is built from the admin's
existing primitives and its navigation framework.

*Rejected:* a separate partner portal application.

### D12. Server-to-server is a versioned REST API with signed webhooks

`/api/partner/v1` covers merchants, members, sessions, listings, hires, tasks,
messages, events, credentials and usage; every write is idempotent; outbound
webhooks are signed, retried and replayable. A partner that wants its own
interface uses the API alone.

*Rejected:* webhook triggers as the integration surface (fire-and-forget, the
result lands in a Nessie channel nobody at the partner can read) and widening
the `/mcp` server, whose scopes deliberately exclude chat, runs and agents.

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
operation carries a class the reviewer confirmed, and an unclassified one is
explicit and asks first.

*Rejected:* inferring a class from a name or a verb alone — the categories
standard forbids prefix inference, and `POST /search` is a read.

### D15. One connection, per-merchant credentials the merchant never pastes

The partner provisions each merchant's credential through the API, or accepts
calls signed by Nessie that name the merchant and the member. A merchant
typing an API key into a card is the last resort.

*Rejected:* one partner-wide credential used for every merchant — a prompt
injection in one tenant would be one argument away from another tenant's data.

### D16. The Bridge is a loader, a frame and an in-page agent, with the token in the frame alone

The sidebar is an iframe on Nessie's origin: it holds the session and talks to
the API. The page agent is a script in the partner's page: it reads and acts
on the DOM and makes no network calls. They speak over a `MessageChannel`
after an origin-checked handshake.

*Rejected:* one script doing everything in the page (any script on the page
could read the session), an iframe alone (it cannot touch the page), a browser
extension as the primary route (nobody installs one to try a feature), and
proxying the partner's site through Nessie.

### D17. The page is a third transport of the browser grammar

The model sees node ids from an accessibility-shaped observation and the same
five actions the cloud browser and the executor accept. It never supplies a
selector, a coordinate or a script. The page transport has its own explicit
grant key, as the cloud and executor transports each have.

*Rejected:* giving the model `document.querySelector` or free JavaScript — the
closed grammar is what makes a page action reviewable.

### D18. A site is learned once per partner, as structure, and reviewed

The site map holds routes, landmarks, actions, forms and flows — never a
merchant's data. It is versioned at the partner, checked by a non-model
identifier filter, reviewed by a person before any merchant's agent relies on
it, and corrected by what running agents observe.

*Rejected:* storing selectors as the truth (they rot on the next deploy), a
map per merchant (the same product learned ten thousand times) and automatic
promotion of anything one tenant's agent saw.

### D19. On the page, the sidebar is the only place a decision is made

A write that needs agreement, and every destructive action, parks the run on
an approval card rendered in the frame. Nothing the page script draws can
approve anything.

*Rejected:* an in-page confirm dialog — the page is the untrusted side.

### D20. Billing stays in UOA; Nessie asks one question

A hire stores an opaque reference to a UOA-owned plan and nothing commercial.
Before a hire starts or a paid run is admitted Nessie asks UOA whether it is
funded; who pays is resolved inside UOA. Partner and merchant billing screens
render UOA-authored models.

*Rejected:* rating, markup, balances or invoices in Nessie, and a usage export
built from Nessie's local telemetry.

### D21. Work that needs the page waits for the page

When a task needs a page and nobody has it open, the run parks with a reason
the sidebar and the partner's webhook both state. A cloud browser driven from
the same site map is the unattended transport, later, and only where a
merchant grants it.

*Rejected:* failing the task, and a hidden browser acting with a member's
login.

### D22. An embedded tenant is bootstrapped lean

A merchant organisation gets no Personal Assistant, Librarian or global agents
until someone signs in to the full product. Opening the full product is an
explicit step that verifies a mailbox with UOA.

*Rejected:* running the full system-agent bootstrap for tens of thousands of
organisations whose members can reach none of it.

## The ten most important decisions

1. A merchant is its own UOA organisation; identification and metering need no new dimension (D2).
2. A member is a UOA user the partner vouches for; Nessie stores no identity (D3).
3. The partner's secret stays on its server; the browser holds a short-lived session accepted on an allowlist (D4, D5).
4. An offer is a versioned agent package; four layers resolve with visible locks (D6, D7).
5. Hiring is consent to an exact access list, and that consent is the grant authority (D8).
6. Unattended work acts as the person who hired, and stops loudly when they cannot stand behind it (D9).
7. An API becomes declarative tools after discovery and a human review; no generated code runs (D13, D14).
8. The session lives in Nessie's frame; the in-page script has DOM access and no network (D16).
9. The page speaks the existing closed grammar, and a site is learned once per partner as reviewed structure (D17, D18).
10. Billing stays in UOA; Nessie asks whether a hire is funded and stores no price (D20).

## Glossary

- **Partner** — the company whose product embeds Nessie. One UOA organisation
  for its staff, one `EmbedPartner` row.
- **Merchant** — a customer of the partner. One UOA organisation with one
  team, one `EmbedTenant` row naming the partner's own id for it.
- **Member** — a person at a merchant, vouched for by the partner. A UOA user.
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
- **Identity source** — the UOA record that names a partner as the voucher for
  a set of external subjects.

## Phases (detail in delivery.md)

| Phase | Outcome |
|---|---|
| 0 | The four owner decisions; the partner agreement; the UOA and Ledger requests accepted or replaced |
| 1 | One design partner, one offer checked into the repository, the sidebar as chat only, sessions, a hand-written connection in the final manifest format, the pilot identity and commercial paths |
| 2 | Offers as data: editor, revisions, listings, layers, rollout; the Console; partner-vouched identity |
| 3 | API connections: discovery, review, drift, per-merchant credentials; the full partner API, events in, webhooks out |
| 4 | The page transport and site maps |
| 5 | Billing as a product in UOA: payer link, hire unit, partner statement, merchant checkout in the sidebar |
| 6 | Unattended cloud browser from the site map, dashboards in the sidebar, public SDK packages, partner-authored offers |
