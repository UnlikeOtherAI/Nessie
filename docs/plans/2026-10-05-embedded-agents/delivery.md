# Delivery

Part of [Nessie Embedded](overview.md). What has to be true before work
starts, the order it is built in, how each phase is proven, which standards
it will owe, what could go wrong, and the questions that are still open.

## Before any code

| Prerequisite | Owner | Blocks |
|---|---|---|
| The partner agreement — the implementation deal — with the carve-out from the Terms, the consent wording, and what the partner may and may not say about the employee | Ondrej with counsel | Going live with anyone |
| The deal's tariff: what an embedded merchant pays for, with no seat charge | Ondrej; set up in UOA by a superuser | The first real merchant |
| Confirmation that `EmbedTenant` is enrolment and stays in Nessie | Ondrej | Phase 1 |
| A design partner | Ondrej | Phase 1 |

With merchants holding their own accounts, nothing is asked of UOA or
Ledger to launch. The three requests in
[billing-and-metering.md](billing-and-metering.md) are for the second
partner (R1), for long unattended work (R2, already asked for by another
plan) and for a nicety (R3).

## A first partner already in the building

The sibling repository `VoicePOS` is HugoPOS: a real multi-tenant point of
sale with an OpenAPI document of roughly 340 paths, scoped API keys, a React
admin, an embeddable widget and its own in-page navigator. It exercises both
connection kinds against one product — discovery against its API, the Bridge
against its admin — and its owners can add the script tag the same day.
Recommended as the design partner.

Two further fixtures cost nothing:

- `posimulator.com` simulates Shopify- and Square-shaped POS APIs with
  webhooks and realistic sales — a sandbox where discovery may test writes.
- `PianoPOSSimulator/Docs/piano/` holds a real Czech POS's REST
  specification and fifty-three introspected GraphQL queries — the fixture
  for the GraphQL ingester.

## Dependencies on other plans

| Plan | What this needs from it |
|---|---|
| `2026-09-17-agent-package-portability` | The manifest schema and the builder and parser (its phases 0–1). An offer revision is that manifest. That plan must also be amended: its invariants "one importer" and "an update never touches grants" need to admit a hire's stamping and rollout as a second, consent-backed caller |
| `2026-10-04-token-billing-correctness` | The job-scoped renewal capability for unattended paid work |
| `2026-09-02-browserbase-cloud-browsers`, `2026-10-01-personal-browser-grants-and-shared-profile` | The verb grammar and login stores, reused by the page transport and by the later cloud-browser work |
| `2026-10-02-memory-gating-and-learning` | The sharing rules the site-map filter follows |
| `2026-09-05-horizontal-scaling-statelessness` | Every new periodic job and the webhook and bridge request paths follow it |

## New code, by place

| Place | Holds |
|---|---|
| `packages/schemas` | The embedded session surface, the partner API contracts, the offer extension, the connection manifest, the site-map manifest, the `embedded` field on builtins |
| `packages/embed-protocol` (new) | The frame ↔ page message schemas, shared by the frame, the page agent and the worker |
| `packages/chat-surface` (new) | The feed, composer, streaming, cards and approval cards, extracted from `admin/src/components/features/channels/` |
| `packages/api-discovery` (new) | Ingesters, the endpoint catalogue, validation, the test harness |
| `packages/team-admin/src/embed/` | Linking, `resolveHireDefinition`, `stampHire`, rollout, consent |
| `packages/mcp-manage` | The `rest` protocol's projection; the managed, hidden catalogue entry; signed calls |
| `api/src/routes/partner/`, `api/src/routes/embed/` | The two route families; the frame document route |
| `api/src/lib/` | The secret-key credential kind; the `embedded` allowlist; the partitioned session slot in `refresh-cookie.ts` |
| `worker/src/run/` | `http` dispatch; the page transport's request path; the partner-event source and its confinement; the discovery and explorer tools |
| `embed/` (new application) | The sidebar frame, the loader, the page agent |
| `admin/src/…/embedded/` | The Console |
| `infrastructure/` | The `embed.nessie.works` origin as its own explicit site block; a fourth production image |

The fourth image changes the required-check list, which today names a
three-leg production-image matrix. That is a workflow change and updates
`AGENTS.md` in the same pull request.

Extracting the chat surface is a refactor of working screens. It is done
with before-and-after pictures of every state the admin's suites already
photograph, and lands before anything depends on it.

## Phases

Each phase ends in something a person can reach, per Rule zero. A phase's
contracts — schemas and migrations — are built and merged first, by one
agent, before any parallel work starts against them.

### Phase 0 — the deal and the contracts

Scope: the prerequisites above; the package manifest schema; the embedded
session surface, the partner API contracts and the connection manifest
schema; confirming how a run takes its project.

Exit: the agreement exists; the deal's tariff is assignable; the schemas are
merged.

### Phase 1 — one partner, one employee

Scope:

- `EmbedPartner`, keys, the secret-key credential kind and its route scope.
- The frame application; the loader with no page agent; sign-in inside the
  frame with the partitioned session slot; the `embedded` surface and its
  allowlist.
- `EmbedTenant`: declaring, linking both ways, the link screen, unlinking.
- The chat-surface package.
- One offer, its manifest checked into the repository, stamped by
  `stampHire`; the hire screen and consent; the hire's project and its cap.
- The connection manifest format and `http` dispatch, with the design
  partner's connection **written by hand** in that format, and **one
  credential mode** — partner-provisioned, through `PUT …/credential`. The
  format comes before the agent that writes it.
- Schedules as the consenting member; approvals in the sidebar, with the
  placement arm and the routine-length expiry.
- A minimal Console: Install, Merchants, Partners.

Exit: an owner at the design partner signs in to Nessie in the sidebar,
links their business, hires the Bookkeeper, hands it a receipt, approves an
expense, and finds a report the next morning; the partner sees the link and
the hire in Merchants; the merchant's own account shows the spend.

### Phase 2 — offers as data

Scope: offers, revisions, listings, the four layers and locks, the
programme's model ladder, rollout; the offer editor with its access
preview, cases and test bench; Catalogue; the `embedded` field on every
builtin; the Work tab on the hire's project.

Exit: a second offer and a new revision of the first are published without
a deploy; a rollout holds a hire for consent and applies after the owner
confirms.

### Phase 3 — the partner's system, both directions

Scope: discovery (ingesters, the discovery agent, review, drift, health);
signed calls; partner events and tasks as their own confined source;
webhooks out; the OpenAPI document of the partner API.

Exit: discovery produces a reviewed connection for the sandbox POS and for
the design partner's API that matches the hand-written one from phase 1; a
`day_closed` event wakes the Bookkeeper as the member who hired it, holding
only the tools its routine names; a changed specification raises one alert
and a draft revision.

### Phase 4 — the page

Scope: the page agent, the bridge protocol and request path; `page_*`
tools, admitted only in a member's own live conversation; asking first on
the page; the site map, the demonstration account and the explorer,
proposals, the filter with corroboration, review and health; the
fenced-field rules; coverage on the connection page.

Exit: on the design partner's admin, an employee records an expense through
the page with an approval card at Save; a renamed button makes the flow
suspect, raises one alert, and a reviewed revision restores it; the fixture
suite's origin assertions pass.

### Phase 5 — later

Unattended cloud browser from the site map; the hire's own mailbox with
attachments; dashboards in the sidebar; the browser extension for
third-party sites; public SDK packages; partner-authored offers with
review; batch jobs in the sidebar; a member-delegated integration for
partners who draw their own conversation; a partner paying for its
merchants.

## Working in waves

Within a phase the work splits the way recent programmes here have: a
contract wave by one agent; then parallel waves with exclusive file lists —
API, worker, frame and Console are four natural owners — never more than six
agents at once; then a verification wave. Sub-agents work in their own
worktrees and push every commit; each finished piece is its own pull
request, merged when its checks are green. Builds, dev servers and suites
run on the Windows machine, not on the Mac.

## Verification

Every suite is headless, local, and screenshotted, in the pattern of the
admin's existing ones.

| Suite | Kind | Proves |
|---|---|---|
| `test:e2e:embedded-console` | Fixture | Every Console screen at 1280 and 390 px in English, German and Czech; the payload each save posts; locks greyed with the deciding layer named; a member of a non-publishing organisation sees no Offers; a non-super-admin is refused Partners and Reviews at the route |
| `test:e2e:embedded-offer-editor` | Fixture | The access preview equals the hire route's access list for the same revision; a widening revision announces that hires will be held |
| `test:e2e:embedded-sidebar` | Fixture | Signed out, signed in, not a member, unlinked, linking both ways, hire and consent, chat, cards, approvals, Work, Team, Billing in every state; phone bottom sheet; a member who cannot hire sees who can |
| `test:e2e:bridge` | Fixture, two origins | Nothing credential-shaped crosses the port; a hello from an unregistered origin gets no port; password fields are absent; a covered element is not clicked; a keystroke pauses the run; a command for one member is not served by another's tab; an in-page fake approval approves nothing; a full navigation resumes |
| `test:e2e:embedded-real` | Real API, worker and admin | Sign-in in a third-party frame keeps its session across a reload; a declared owner links; a hire is stamped with exact grants; an `http` operation is dispatched to a local fake partner with a path input that tries to escape and is refused; a routine runs as the consenting member; a partner event wakes a confined run; a webhook is delivered signed |
| Package tests through Turbo, `DATABASE_URL` set | Unit and database | `resolveHireDefinition`; rollout outcomes; manifest validation; substitution encoding; the site-map filter and its corroboration threshold; allowlist refusals; link uniqueness |
| Discovery fixtures | Package | The Piano REST and GraphQL files, the HugoPOS OpenAPI document and a Postman collection each yield a valid manifest; the sandbox POS passes read tests |
| Isolation and injection | Real stack | The cases in the security chapter |
| Production proofs | Recorded, manual | A real sign-in and link through the design partner; a real provider call attributed to the merchant's organisation; a real charge on the merchant's account |

A test that claims to guard something is shown failing with the guard
removed before it is trusted.

## Standards this will owe

Written in the same change as the code they describe, not after.

| File | States |
|---|---|
| `docs/standards/embedded-agents.md` (new) | The link and its two-sided rule, the session surface and allowlist, offers, layers, consent as grant authority, unattended identity, what a partner can never do |
| `docs/standards/embedded-bridge.md` (new) | The three parts, the handshake, that the page holds no credential, the verb grammar on a page and where it is admitted, asking first |
| `docs/standards/api-connections.md` (new) | The manifest, classes, substitution rules, the rule for writes, credential modes, drift |
| `docs/standards/site-maps.md` (new) | Structure only, the filter and corroboration, review, health |
| `docs/standards/internal-events.md` | Partner events and tasks as a third kind |
| `docs/approval-gating-spec.md` | The hire placement arm and routine-length expiry |
| `docs/standards/mcp-connectors.md`, `app-store.md` | The `rest` protocol; managed, hidden, partner-scoped entries |
| `docs/standards/tool-categories.md` | The required `embedded` field |
| `docs/deployment-modes-and-auth-spec/multiple-accounts.md` | The partitioned session slot |
| `docs/standards/egress.md` | Webhook delivery and connection hosts |
| `AGENTS.md`, `CLAUDE.md` | One routing sentence each; the new suites; the fourth image |
| `docs/known-limitations.md` | What each phase leaves undone |

## Risks

| Risk | Likelihood | What it would cost | Mitigation |
|---|---|---|---|
| Signing in to a second product puts merchants off | Medium | Fewer hires | One sign-in per browser, in UOA's own window, with the partner's name on the reason; accounts set up for owners as part of the deal; measure the drop at that step from day one |
| A browser blocks the frame's partitioned storage | Low to medium | A sign-in per visit for those members | The sidebar says so and still works; the storage-access prompt as a fallback |
| The standard per-user tariff reaches an embedded merchant | Medium, until the deal's tariff exists | A café billed for five seats | The tariff is a prerequisite, not a phase |
| A partner's product is inaccessible to a script — unlabelled controls, canvas | Medium | Flows cannot be learned for those screens | Coverage shows it before a listing goes live; the partner adds labels; the API path |
| The page transport is slow enough to annoy | Medium | Members stop using it | `page_fill`; route-scoped map sections; measure time to complete each flow from phase 4's first day |
| The work an employee does costs more than merchants expect | Medium | Surprise, then churn | A cap proposed at hire; a month of pilot usage before prices are set |
| A model follows an injected instruction | Certain, eventually | A card a person declines | The controls assume it; the corpus measures it |
| Tier 1 is not "days" in practice | Medium | The programme's premise | Time the design partner's own engineer; publish the review's turnaround |
| The instructions of an offer are extracted | High | Some know-how | It is not the moat; the reviewed connection, the map and the upkeep are |
| A partner wants to pay for its merchants on day one | Medium | A deal that waits on UOA work | The by-hand contract path, stated as temporary; the later design is specified |

## Open questions

Each has a recommendation; none is settled by this document.

1. **Did "they get an account" mean each merchant, or the partner?** This
   plan assumes each merchant. If one account for the partner was meant,
   the identity and billing chapters change as D2's rejected alternative
   describes. *Ondrej.*
2. **What the deal's tariff charges for.** Recommended: hires and their
   work, no seats. *Ondrej.*
3. **Is `EmbedTenant` enrolment or organisation structure?** Recommended:
   enrolment, kept in Nessie. *Ondrej.*
4. **Who authors offers at first.** Recommended: an organisation Nessie
   operates, until later. *Ondrej.*
5. **Publishing `@nessie/embed` and `@nessie/partner`.** Every package is
   private today. Recommended: publish the two. *Ondrej.*
6. **The embed origin.** Recommended: `embed.nessie.works`, a separate
   origin serving nothing else, with its own explicit edge block. *Ondrej.*
7. **Support access to a merchant.** Recommended: a merchant-given,
   time-boxed, audited grant; not in the first phases. *Ondrej.*
8. **Demonstration capture.** Recording a person doing a task was retired on
   2026-09-27. It would make teaching a site faster. Recommended: do not
   revive it for phase 4; revisit with evidence from Explore. *Ondrej.*
9. **Unattended authenticated browsers.** Refused today. The later
   cloud-browser work needs it for a hire, under its own consent. *Ondrej.*
10. **How a run takes its project.** The per-hire cap and usage rely on
    every run of a hire carrying the hire's project. To be confirmed in
    phase 0. *Engineering.*
11. **In-session operations.** Calling a product's own JSON endpoints from
    the page under the member's session. Recommended: not built; a partner
    accepts signed calls on those endpoints instead. *Ondrej, per partner.*
12. **A merchant who is a consumer.** Everything here assumes a business. A
    person hiring an agent for their own finances raises consumer-protection
    questions this plan does not answer. *Ondrej with counsel.*
13. **What the partner earns.** UOA has no split settlement. Recommended:
    contractual and off-platform. *Ondrej.*
14. **Corroboration threshold.** How many merchants must show the same
    label before it may be proposed for the shared map. Recommended: start
    high and lower with evidence. *Engineering, with Ondrej.*

## What this plan does not cover

- The first offers' content — the Bookkeeper's instructions, procedures and
  cases. That is domain work for the people who will author it.
- Prices.
- An embedded customer-service employee that talks to the merchant's own
  customers. Clients has its own channels and rules.
- A general marketplace or library (`docs/marketplace.md`).
- Voice.
- Federation between Nessie instances.
