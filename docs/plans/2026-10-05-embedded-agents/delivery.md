# Delivery

Part of [Nessie Embedded](overview.md). What has to be true before work
starts, the order it is built in, how each phase is proven, which standards
it will owe, what could go wrong, and the questions that are still open.

## Before any code

| Prerequisite | Owner | Blocks |
|---|---|---|
| The four decisions in the overview: partner-vouched identity, the partner → merchant edge, cross-organisation billing, the partner agreement | Ondrej | Everything after phase 1 |
| The partner agreement, the data processing agreement and the consent wording | Ondrej with counsel | Going live with anyone |
| Who is the merchant of record in each payer mode | Ondrej with an accountant | Phase 5 |
| A design partner | Ondrej | Phase 1 |
| The UOA requests U1–U8 and Ledger requests L1–L2 accepted, replaced or refused | The UOA and Ledger sides | The phase each is needed by |

## A first partner already in the building

The sibling repository `VoicePOS` is HugoPOS: a real multi-tenant point of
sale with an OpenAPI document of roughly 340 paths, scoped API keys, a React
admin, an embeddable widget and its own in-page navigator. It exercises both
connection kinds against one product — discovery against its API, the Bridge
against its admin — and its owners can add the script tag the same day.
Recommended as the design partner.

Two further fixtures cost nothing:

- `posimulator.com` simulates Shopify-, Square-, Lightspeed-, Toast- and
  SumUp-shaped POS APIs with webhooks and realistic sales — a sandbox where
  discovery may test writes.
- `PianoPOSSimulator/Docs/piano/` holds a real Czech POS's REST
  specification and fifty-three introspected GraphQL queries — the fixture
  for the GraphQL ingester.

## Dependencies on other plans

| Plan | What this needs from it |
|---|---|
| `2026-09-17-agent-package-portability` | The manifest schema and the builder and parser (its phases 0–1). An offer revision is that manifest |
| `2026-10-04-token-billing-correctness` | The job-scoped renewal capability for unattended paid work (U6) |
| `2026-09-02-browserbase-cloud-browsers`, `2026-10-01-personal-browser-grants-and-shared-profile` | The verb grammar and login stores, reused by the page transport and by phase 6 |
| `2026-10-02-memory-gating-and-learning` | The sharing rules the site-map filter follows |
| `2026-09-05-horizontal-scaling-statelessness` | Every new periodic job and the webhook and bridge request paths follow it |

## New code, by place

| Place | Holds |
|---|---|
| `packages/schemas` | The embedded session, the partner API contracts, the offer extension, the connection manifest, the site-map manifest |
| `packages/embed-protocol` (new) | The frame ↔ page message schemas, shared by the frame, the page agent and the worker |
| `packages/chat-surface` (new) | The feed, composer, streaming, cards and approval cards, extracted from `admin/src/components/features/channels/` |
| `packages/api-discovery` (new) | Ingesters, the endpoint catalogue, validation, the test harness |
| `packages/team-admin/src/embed/` | `resolveHireDefinition`, `stampHire`, rollout, consent |
| `packages/mcp-manage` | The `rest` protocol's projection; signed calls |
| `api/src/routes/partner/`, `api/src/routes/embed/` | The two route families; the frame document route |
| `worker/src/run/` | `http` dispatch; the page transport's request path; the discovery and explorer tools |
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

### Phase 0 — decisions and contracts

Scope: the prerequisites above; this plan amended with the answers; the
package manifest schema; the embedded session and partner API contracts.

Exit: the owner decisions are written into the overview; UOA has said which
requests it accepts and when.

### Phase 1 — one partner, one employee, the sidebar as chat

Scope:

- `EmbedPartner`, keys, the secret-key credential kind and its route scope.
- `EmbedTenant`; merchants created through the existing owner flow (the
  pilot path); the embedded session and its allowlist; lean bootstrap.
- The chat-surface package; the frame application; the loader with no page
  agent.
- One offer, its manifest checked into the repository, stamped by
  `stampHire`; the hire screen and consent.
- The connection manifest format and `http` dispatch, with the design
  partner's connection **written by hand** in that format. The format comes
  before the agent that writes it.
- Routines as the consenting member; approvals in the sidebar.
- The pilot commercial path.
- A minimal Console: Install and Merchants.

Exit: a real merchant at the design partner hires the Bookkeeper from the
sidebar, hands it a receipt, approves an expense, and finds a report the
next morning; the partner sees the hire in Merchants; UOA issues the month's
invoice.

### Phase 2 — offers as data

Scope: offers, revisions, listings, the four layers and locks, rollout; the
offer editor with its access preview, cases and test bench; Catalogue;
partner-vouched identity (U1, U2) replacing the pilot sign-in; the
`embedded` field on every builtin; the Work tab on the hire's project.

Exit: Nessie staff publish a second offer and a new revision of the first
without a deploy; a rollout holds a hire for consent and applies after the
owner confirms; a member opens the sidebar with no email step.

### Phase 3 — the partner's API, both directions

Scope: discovery (ingesters, the discovery agent, review, drift, health);
signed calls and partner-provisioned credentials; the rest of the partner
API; events in; webhooks out; the OpenAPI document; U6 and U7.

Exit: discovery produces a reviewed connection for the sandbox POS and for
the design partner's API that matches the hand-written one from phase 1; a
tier 2 partner page hires and converses using only the API; a changed
specification raises one alert and a draft revision.

### Phase 4 — the page

Scope: the page agent, the bridge protocol and request path; `page_*`
tools; asking first on the page; the site map, Explore, proposals, the
filter, review and health; the fenced-field rules; coverage on the
connection page.

Exit: on the design partner's admin, an employee records an expense through
the page with an approval card at Save; a renamed button makes the flow
suspect, raises one alert, and a reviewed revision restores it; the fixture
suite's origin assertions pass.

### Phase 5 — billing as a product

Scope: U3, U4, U5 and U8 on the UOA side; the Console's Billing; the
sidebar's Billing tab in both payer modes; checkout from the frame; caps per
employee and per merchant from the Console.

Exit: one partner is invoiced for a hundred merchants on one statement with
a line per hire; a merchant at another partner pays by card from the
sidebar and is not stamped until UOA says the purchase succeeded.

### Phase 6 — later

Unattended cloud browser from the site map (L1 and the standing-rule
decision); dashboards in the sidebar; the browser extension for third-party
sites; public SDK packages; partner-authored offers with review; batch jobs
in the sidebar; opening the full product from an embedded tenant; hybrid
payer mode.

## Working in waves

Within a phase the work splits the way recent programmes here have: a
contract wave by one agent; then parallel waves with exclusive file lists —
API, worker, frame and Console are four natural owners — never more than six
agents at once; then a verification wave. Sub-agents work in their own
worktrees and push every commit; one integration branch produces one pull
request per finished piece, merged when its checks are green. Builds, dev
servers and suites run on the Windows machine, not on the Mac.

## Verification

Every suite is headless, local, and screenshotted, in the pattern of the
admin's existing ones.

| Suite | Kind | Proves |
|---|---|---|
| `test:e2e:embedded-console` | Fixture | Every Console screen at 1280 and 390 px in English, German and Czech; the payload each save posts; locks greyed with the deciding layer named |
| `test:e2e:embedded-offer-editor` | Fixture | The access preview equals the hire route's access list for the same revision; a widening revision announces that hires will be held |
| `test:e2e:embedded-sidebar` | Fixture | Hire and consent, chat, cards, approvals, Work, Team, Billing in every state; phone bottom sheet; a member who cannot hire sees who can |
| `test:e2e:bridge` | Fixture, two origins | The page never holds the session; a hello from an unregistered origin gets no port; password fields are absent; a covered element is not clicked; a keystroke pauses the run; an in-page fake approval approves nothing; a full navigation resumes |
| `test:e2e:embedded-real` | Real API, worker and admin | A partner key mints a session; a merchant is provisioned; a hire is stamped with exact grants; an `http` operation is dispatched to a local fake partner; a routine runs as the consenting member; a webhook is delivered signed |
| Package tests through Turbo, `DATABASE_URL` set | Unit and database | `resolveHireDefinition`; rollout outcomes; manifest validation; the identifier filter; assertion verification; allowlist refusals |
| Discovery fixtures | Package | The Piano REST and GraphQL files, the HugoPOS OpenAPI document and a Postman collection each yield a valid manifest; the sandbox POS passes read tests |
| Isolation and injection | Real stack | The cases in the security chapter |
| Production proofs | Recorded, manual | A real session through the design partner; a real provider call attributed to the merchant's organisation; a real invoice |

A test that claims to guard something is shown failing with the guard
removed before it is trusted.

## Standards this will owe

Written in the same change as the code they describe, not after.

| File | States |
|---|---|
| `docs/standards/embedded-agents.md` (new) | Tenancy, the session and its allowlist, offers, layers, consent as grant authority, unattended identity |
| `docs/standards/embedded-bridge.md` (new) | The three parts, the handshake, what the page may never hold, the verb grammar on a page, asking first |
| `docs/standards/api-connections.md` (new) | The manifest, classes, the rule for writes, credential modes, drift |
| `docs/standards/site-maps.md` (new) | Structure only, the filter, review, health |
| `docs/standards/mcp-connectors.md`, `app-store.md` | The `rest` protocol on the one catalogue |
| `docs/standards/tool-categories.md` | The required `embedded` field |
| `docs/standards/team-model.md` | Embedded tenants; the lean bootstrap |
| `docs/standards/customer-billing.md` | The partner statement; payer links as UOA's |
| `docs/standards/egress.md` | Webhook delivery and connection hosts |
| `AGENTS.md`, `CLAUDE.md` | One routing sentence each; the new suites; the fourth image |
| `docs/known-limitations.md` | What each phase leaves undone |

## Risks

| Risk | Likelihood | What it would cost | Mitigation |
|---|---|---|---|
| UOA does not take partner-vouched identity | Medium | Every member verifies an email once per browser | The pilot path is a working product, only a worse one |
| Cross-organisation billing is slow to arrive | High | Manual contracts per merchant | The pilot commercial path; partner-pays first, which needs the least |
| A partner's product is inaccessible to a script — unlabelled controls, canvas | Medium | Flows cannot be learned for those screens | Coverage shows it before a listing goes live; the partner adds labels; the API path |
| The page transport is slow enough to annoy | Medium | Members stop using it | `page_fill`; route-scoped map sections; measure time to complete each flow from phase 4's first day |
| An allowance is priced below what the work costs | Medium | Margin | Caps per employee from day one; a month of pilot usage before prices are set |
| A model follows an injected instruction | Certain, eventually | A card a person declines | The controls assume it; the corpus measures it |
| Integration is not "a day" in practice | Medium | The programme's premise | The session tester; test mode with the secret key alone; time the design partner's own engineer |
| The instructions of an offer are extracted | High | Some know-how | It is not the moat; the reviewed connection, the map and the upkeep are |
| Tens of thousands of organisations stress paths built for hundreds | Medium | Operational | Lean bootstrap; a load test of provisioning and of the allowlisted routes before the second partner |

## Open questions

Each has a recommendation; none is settled by this document.

1. **Partner-vouched identity in UOA (U1).** Recommended: yes, as specified
   in the identity chapter, with the brief amended narrowly. *Ondrej.*
2. **Is `EmbedTenant` product enrolment or organisation structure?**
   Recommended: enrolment, kept in Nessie, with the payer link in UOA. If it
   is structure, it moves to UOA. *Ondrej.*
3. **First payer mode.** Recommended: partner pays. *Ondrej.*
4. **Who authors offers at first.** Recommended: Nessie staff only, until
   phase 6. *Ondrej.*
5. **Publishing `@nessie/embed` and `@nessie/partner`.** Every package is
   private today. Recommended: publish the two, under the same licence
   reasoning as the rest. *Ondrej.*
6. **The embed origin.** Recommended: `embed.nessie.works`, a separate
   origin serving nothing else, with its own explicit edge block. *Ondrej.*
7. **Support access to a merchant.** A partner's or Nessie's support person
   sometimes needs to see what a member sees. Recommended: a merchant-given,
   time-boxed, audited grant; not in the first phases. *Ondrej.*
8. **Demonstration capture.** Recording a person doing a task was retired on
   2026-09-27. It would make teaching a site faster. Recommended: do not
   revive it for phase 4; revisit with evidence from Explore. *Ondrej.*
9. **Unattended authenticated browsers.** Refused today. Phase 6 needs it
   for a hire, under its own consent. *Ondrej.*
10. **How a run takes its project.** The per-hire budget and usage rely on
    every run of a hire carrying the hire's project. To be confirmed against
    how a run's context derives its project today, in phase 0. *Engineering.*
11. **In-session operations.** Calling a product's own JSON endpoints from
    the page under the member's session. Recommended: not built; a partner
    accepts signed calls on those endpoints instead. *Ondrej, per partner.*
12. **A merchant who is a consumer.** Everything here assumes a business. A
    person hiring an agent for their own finances raises consumer-protection
    questions this plan does not answer. *Ondrej with counsel.*
13. **Revenue share.** UOA has no split settlement. Recommended: contractual
    and off-platform until a second merchant-pays partner asks. *Ondrej.*

## What this plan does not cover

- The first offers' content — the Bookkeeper's instructions, procedures and
  cases. That is domain work for the people who will author it.
- Prices.
- An embedded customer-service employee that talks to the merchant's own
  customers. Clients has its own channels and rules.
- A general marketplace or library (`docs/marketplace.md`).
- Voice.
- Federation between Nessie instances.
