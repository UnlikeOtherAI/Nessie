# Billing and metering

Part of [Nessie Embedded](overview.md). "We need to be able to identify
those clients by IDs or somehow do billing." This chapter says what is
charged, to whom, how a merchant's usage is told apart from every other
merchant's, and which parts are not Nessie's to build.

## The rule this chapter works inside

"Customer billing stays in UOA. Tariffs, statements, credits, top-ups,
subscriptions and Stripe lifecycle are authoritative in UOA; Nessie renders
UOA-authored display models and stores no commercial state"
(`AGENTS.md`; `docs/standards/customer-billing.md`). Specifically, Nessie
must not hold a metering-reader key, expose a raw-usage panel, rate or
convert anything into credits or money, infer billing authority from a
local role, or accept a browser-supplied action body or return URL.

So this chapter designs three things only: what Nessie *asks* UOA, what
Nessie *relays*, and what UOA and Ledger would have to gain. The third is a
list of requests to those teams, not a design of their internals.

## What exists

| Fact | Where |
|---|---|
| The payer is a UOA team's credit account, or its organisation's; 1,000 credits = US$1 | UOA `BillingCreditAccount`; `customer-billing.md` |
| Tariffs are per product, immutable versions, assignable per organisation or team, by platform superusers only | UOA `BillingTariff`, `BillingTariffAssignment` |
| A tariff's monthly charge is flat or per seat; seats follow human membership | UOA; Nessie's published price is per user |
| Recurring add-ons: UOA-authored offers a billing manager subscribes to | Nessie relays `/api/billing/recurring-addons/*` |
| Credit budgets at organisation, team, project and run scope, with an enforcing mode; a product registers its own project and run scopes | UOA `/billing/v1/credit-budgets`, `/scopes` |
| Before any paid provider call, Ledger asks UOA to reserve against the payer and fails closed | UOA `/billing/v1/ledger/reservations` |
| Every paid call is stored with organisation, team and user, and its project for budgets | Ledger `LedgerEntry`, `ProviderDispatch.budgetProjectId` |
| UOA reads usage from Ledger one organisation at a time | UOA collector; `metering-portfolio-v1` |
| A manual contract per organisation: negotiated markup, a monthly price per service, one invoice a month | UOA `BillingOrganisationContract` |
| One organisation can take billing responsibility for all its own teams | UOA `BillingOrgResponsibility` |

What does not exist anywhere: a payer that spans organisations, a
consolidated invoice across organisations, a per-hire charge, a billable
event reported by a product, revenue share, or billing webhooks to products.

## Identifying the client

A merchant is a UOA organisation with one team
([tenancy-and-identity.md](tenancy-and-identity.md)). Every run a hired
agent makes is attributed by the code that attributes every run today
(`attributionFromActorContext`): the merchant's organisation, its team, the
person the run acts for, the agent, the run. Ledger stores exactly that.

The consequence is the reason for D2: **a merchant's usage is already a
separate ledger**. There is no partner dimension to add to Ledger, no
end-customer tag to invent, and no export to build from Nessie's local
telemetry. The partner's own id for a merchant lives on `EmbedTenant` and is
how the partner names it in the API and the Console; UOA's organisation id
is how money names it.

**Per hire.** Each hire is given its own Nessie project, and its runs carry
that project. Two existing mechanisms then apply per employee with no new
dimension: UOA's project-scoped credit budget is a monthly cap on that
employee, and the project the reservation carries is what lets UOA show
usage per hire. The same project's default board is the Work tab's task
list ([capability-matrix.md](capability-matrix.md) → `projects`).

## What is sold

An employee, at a monthly price, with an allowance of work.

| Part | What it is | Why |
|---|---|---|
| The hire fee | A fixed amount per active hire per month, by plan | It is what "hiring" means to a small business; it is predictable |
| The work allowance | Credits included with the hire each month | Work costs something real — tokens, searches, research — and an unlimited promise would be priced for the worst case |
| Beyond the allowance | Top-up or pay-as-you-go, always under a cap | A merchant must never find out about heavy use from an invoice |

No number appears in this plan; prices are UOA's, by plan and by partner.
The shape is chosen so that it maps onto what UOA has: credits, top-ups,
budgets and a recurring charge.

*Rejected:* a price per seat — Nessie's own published model, but a merchant
of five people with one bookkeeper is buying one employee, and members who
only read a report should cost nothing. *Rejected:* pure usage — nobody
hires an employee by the token.

**It stays the `nessie` product.** A separate billing product would have to
be added to hard-coded lists in both UOA and Ledger
(`CANONICAL_PORTFOLIO_PRODUCTS`, `BILLING_PRODUCTS`). An embedded merchant
is instead an organisation on an embedded tariff family of the `nessie`
product, with no seat basis.

## Who pays

### Partner pays

The partner is invoiced for all its merchants and charges them however it
likes — inside its own subscription, as an add-on on its own price list, or
not at all. The merchant sees no price in the sidebar, only "Included with
your <partner> plan" and how much of the month's allowance is used.

This is the first mode to build, for three reasons: the merchant has nothing
to buy, so hiring is one press; there is one commercial relationship and one
invoice; and no card is captured inside a frame on somebody else's product
on day one.

It needs what UOA does not have: a payer that is a different organisation
from the one that used the service (U3), a hire started by a merchant's
owner yet charged to the partner under a policy the partner set in advance
(U4), and a statement that lists merchants (U5).

### Merchant pays

The merchant pays Nessie directly. Hiring leads to UOA's hosted checkout,
opened from the sidebar frame through the shared external opener; the hire
is stamped when UOA says the purchase succeeded — never because the browser
came back from a payment page, which the billing standard already forbids
treating as proof. The merchant's billing managers are its owner and admins
as UOA computes them. The sidebar's Billing tab is the existing credits,
cycles and invoices projection.

A partner that expects a share of what its merchants pay is asking for
revenue share. UOA has no Stripe Connect and no split settlement; at first
that is a line in the partner agreement settled outside the platform.

### Both

A partner pays a base and the merchant buys more. UOA's organisation-level
responsibility is all-or-nothing today, so this is not in the first phases;
U3 is written so that it would allow it.

## Admission — the one question

Nessie asks UOA whether a hire is funded, and acts on the answer. It does
not know why the answer is what it is.

| When | What is asked | On refusal |
|---|---|---|
| At hire, before stamping | May this merchant start this plan? | `HIRE_NOT_FUNDED` with UOA's customer-facing reason; nothing is stamped |
| When UOA says something changed, and on a periodic sweep | Is each active hire still funded? | The hire goes to `needs_attention: funding_refused`; routines pause; the owner and the partner are told once |
| At every paid provider call | Nothing new — Ledger already reserves against the payer through UOA | The run stops with the typed `CREDITS_EXHAUSTED` reason and its recovery notice |
| When a run has a finite cap | Nothing new — the run is admitted `budget_held` and released when UOA reads the cap back | The run stays held; the person who can fix it sees it |

The entitlement answer is cached in memory, bounded and short-lived. The
cache is a convenience and never the authority: a refused reservation at
dispatch is the enforcement, and it exists already.

An unattended run needs a person whose authority stands behind the spend;
that is the consenting member's captured origin, and its limits are in
[tenancy-and-identity.md](tenancy-and-identity.md) → "Unattended work".

## Caps

| Cap | Mechanism | Who sets it |
|---|---|---|
| Per run | `Agent.defaultRunCreditCap`, frozen at admission | The offer sets a ceiling; every lower layer may lower it |
| Per employee per month | A UOA credit budget at the hire's project scope, enforcing | The payer's billing manager; the listing may set a default |
| Per merchant per month | A UOA credit budget at the merchant's organisation scope | The payer's billing manager — under partner-pays, the partner's (U3) |
| Private backstop | `Agent.runLimits` and the `NESSIE_RUN_BACKSTOP_*` envelope | The offer; never shown as a credit budget |

Every budget is created, read and enforced in UOA through the exact relays
that exist. The Console and the sidebar edit them through UOA's own models.

## What is metered, and what is not

| Work | Metered today | Note |
|---|---|---|
| Model inference | Yes, through Ledger | The whole cost of most finance work |
| Web search, research, OCR pages, images | Yes, through Ledger | Per unit |
| The page transport | Nothing to meter | It runs in the member's browser; its only cost is the tokens of the run driving it |
| API operations against the partner's system | Nothing to meter | The partner's API is the partner's cost |
| A cloud browser | No | A customer brings its own Browserbase key today; a Nessie-provided browser needs L1 |
| Storage | Locally only | `StorageUsageEvent`; nothing reports it to UOA |

The page transport's economics are worth stating: working a product with no
API costs Nessie nothing but inference, because the browser is the
member's.

## What each party sees

| Screen | Reader | Content | Source |
|---|---|---|---|
| Sidebar → Billing, partner-pays | Any member | The employees, "included with your plan", allowance used this month in credits | UOA's member projection for a beneficiary (U3) |
| Sidebar → Billing, merchant-pays | Members; billing managers get more | Remaining credits, charges, activity, top-up, invoices | The existing credits, cycles and invoices models |
| The hire screen's price line | The person hiring | A display-ready price, or nothing under partner-pays | UOA's offer model for the plan |
| Console → Billing | The partner's billing managers | What the partner owes, by merchant and by hire, with downloads | UOA's partner statement (U5) |
| `GET /api/partner/v1/billing/statement` | The partner's backend, with a billing manager's assertion | The same model | The same |

None of these shows a token count, a provider cost or a markup, and none
contains a figure Nessie computed. Operational telemetry stays where it is,
for the instance super-admin.

## What Nessie stores

| Stored | Not stored |
|---|---|
| `EmbedListing.planRef` — an opaque reference to a UOA-owned plan | A price, a currency, a tariff |
| `EmbedHire` — which listing, which revision, state, consent | A subscription, an invoice, a balance, a payment state |
| `RunBillingOrigin` — the existing content-free admission evidence | Anything derived from usage |

A hire's state `needs_attention: funding_refused` records that UOA said no.
It is an operational state with a remedy, not a copy of a financial one.

## Requests to UOA

Each is a need, why what exists does not meet it, and the smallest shape
that would. The UOA side decides how.

| # | Need | Why what exists is not enough | Smallest shape | Needed by |
|---|---|---|---|---|
| U1 | A person the partner vouches for | Every UOA user is born from a verified mailbox or a social login; token exchange cannot introduce a person | Resolve `(identity source, external subject)` to a flagged user with a domain role and a `tv`; never matched by email; source can be suspended. Detail in the identity chapter | Phase 2 (phase 1 uses the pilot path) |
| U2 | An embedded merchant is not a set of Nessie seats | Service-access confirmation and the per-user tariff assume a person at `app.nessie.works`; tariff assignment is superuser-only | A confirmation that names the embedded surface; an embedded tariff family with no seat basis; assignment of it to an organisation the product has just created | Phase 2 |
| U3 | One organisation pays for others | Payer scopes are one organisation or one team; organisation responsibility covers only that organisation's own teams | A payer link from a payer organisation to a beneficiary organisation, per service, effective-dated. Reservations and credit resolution for the beneficiary charge the payer. The payer's billing managers may set budgets on the beneficiary. The beneficiary's members see usage and "paid by", never money | Phase 5 |
| U4 | A hire is a commercial unit | Recurring add-ons are the nearest construct, but a subscription needs a human billing manager of the paying scope, and nothing says a plan carries an included allowance or a quantity | A per-hire recurring plan with included credits; started and stopped by a product-relayed action; under a payer link, authorised by a standing policy the payer set (allowed plans, a limit per beneficiary) instead of a human at the payer; an entitlement the product can read | Phase 5 |
| U5 | A statement that lists merchants | Statements, cycles and invoices are one organisation or one team | A partner statement in `@unlikeotherai/billing-statement-protocol`: lines per beneficiary and per hire, totals, downloads; consumed exactly as the other protocols are — vendored, hash-gated, schema-validated | Phase 5 |
| U6 | Unattended paid work that outlives a delegation | "Identity is attribution, not a renewable financial authorization" | The job-scoped renewal capability `docs/plans/2026-10-04-token-billing-correctness.md` already asks for | Phase 3 |
| U7 | Many organisations, quickly | Organisation creation is rate limited per domain per hour | A higher limit for a product with a programme, or a bulk path | Phase 3 |
| U8 | Knowing when funding changed | Products pull; nothing is pushed | An event or a feed a product can follow, so `entitlement.changed` is not a polling loop. Optional — a sweep works | Phase 5 |

## Requests to Ledger

| # | Need | Smallest shape | Needed by |
|---|---|---|---|
| L1 | Browser time as a metered unit | A browser connector metered like search, or an append-only, signed, idempotent route for a product to report catalogue units, with matching per-unit rating in UOA | Phase 6 |
| L2 | Usage per hire in what UOA reads | A grouping by the project a dispatch already records, in the metering reads | Phase 5; optional if UOA derives it from reservations |

Nothing is asked of Ledger for identity, attribution or the first five
phases: a merchant is an organisation and the product is `nessie`.

## The pilot, with nothing new in UOA

A design partner with tens of merchants can be billed with what exists:

- Each merchant organisation is given, by a UOA superuser, an organisation
  contract whose buyer is the partner: a monthly price for the service — the
  hire fee — and a negotiated usage markup. UOA issues one invoice per
  merchant organisation per month, addressed to the partner.
- Merchant organisations have no team-level tariff assignments, which a
  contract's activation requires.
- A merchant's monthly cap is an organisation-scope credit budget.

It is manual and it does not scale, and it is honest: every figure is
UOA's. It is replaced by U3–U5, not kept beside them.

## Before any of it

- **The agreement.** Nessie's draft Terms forbid reselling or rebranding and
  using the service as the backend of another product; the licence bars
  hosting a competing service. A partner agreement is the carve-out, and it
  is where revenue share, the "working on this page" obligation for
  headless partners, data protection roles and the consent wording live.
- **Tax and the merchant of record.** Who sells to the merchant — Nessie,
  through UOA and Stripe, or the partner — decides whose invoice, whose VAT
  and whose refund it is. Under partner-pays the partner sells to the
  merchant and Nessie sells to the partner. Under merchant-pays Nessie sells
  to the merchant. This is a decision for Ondrej and an accountant, recorded
  in [delivery.md](delivery.md).

## Failure, stated

| Situation | The member sees | The partner hears |
|---|---|---|
| The month's allowance is used and nothing allows more | The employee says it has reached this month's limit and who can raise it | `hire.needs_attention` |
| A run's cap is reached | The run winds down and reports what is done and what is left | `task.needs_input` |
| UOA cannot be reached at hire | "Can't confirm this right now" with Retry; nothing is stamped | — |
| A payment is pending | The hire waits in `pending_payment`; no success is claimed | — |
| The partner stops paying | Every hire of that partner pauses with `partner_suspended` | The partner already knows |

## Verification

Relay routes get focused API tests in the pattern of
`test:billing-statement`, with synthetic UOA responses and the exact-action
checks the standard requires. The sidebar's Billing tab joins the
billing-recovery browser evaluation. None of it is evidence of a real
charge; the first real one is a recorded manual proof with a test partner,
the way production proofs are recorded for DeepCRM.
