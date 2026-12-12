# Billing and metering

Part of [Nessie Embedded](overview.md). "We need to be able to identify
those clients by IDs or somehow do billing." With each merchant holding its
own Nessie account (decided 2026-10-05), this chapter is mostly a statement
of what already works, what the deal must settle, and what would be needed
if a partner wanted to pay instead.

## The rule this chapter works inside

"Customer billing stays in UOA. Tariffs, statements, credits, top-ups,
subscriptions and Stripe lifecycle are authoritative in UOA; Nessie renders
UOA-authored display models and stores no commercial state"
(`AGENTS.md`; `docs/standards/customer-billing.md`). Specifically, Nessie
must not hold a metering-reader key, expose a raw-usage panel, rate or
convert anything into credits or money, infer billing authority from a
local role, or accept a browser-supplied action body or return URL.

## What exists, and is enough

| Fact | Where |
|---|---|
| An organisation is a billing customer: its team's credit account, or the organisation's; 1,000 credits = US$1 | UOA `BillingCreditAccount`; `customer-billing.md` |
| Tariffs are per product, immutable versions, assignable per organisation or team by platform superusers | UOA `BillingTariff`, `BillingTariffAssignment` |
| A tariff's monthly charge is flat or per seat; seats follow human membership | UOA; Nessie's published price is per user |
| A negotiated contract per organisation: its own markup, a monthly price per service, one invoice a month | UOA `BillingOrganisationContract` |
| Recurring add-ons: UOA-authored offers a billing manager subscribes to | Nessie relays `/api/billing/recurring-addons/*` |
| Credit budgets at organisation, team, project and run scope, with an enforcing mode; a product registers its own project and run scopes | UOA `/billing/v1/credit-budgets`, `/scopes` |
| Before any paid provider call, Ledger asks UOA to reserve against the payer and fails closed | UOA `/billing/v1/ledger/reservations` |
| Every paid call is stored with organisation, team and user, and its project for budgets | Ledger `LedgerEntry`, `ProviderDispatch.budgetProjectId` |
| Credits, statements, cycles, invoices, top-ups and their screens | `/admin/billing`, `/settings/usage`, `/api/billing/*` |

## Identifying the client

A merchant is an ordinary organisation
([tenancy-and-identity.md](tenancy-and-identity.md)). Every run a hired
agent makes is attributed by the code that attributes every run today
(`attributionFromActorContext`): the merchant's organisation, its team, the
person the run acts for, the agent, the run. Ledger stores exactly that, and
UOA bills that organisation.

So **a merchant's usage is already a separate ledger and a separate bill**.
There is no partner dimension to add to Ledger, no end-customer tag to
invent, and no export to build from Nessie's local telemetry. The partner's
own id for a merchant lives on `EmbedTenant` and is how the partner names
it; UOA's organisation id is how money names it.

**Per hire.** Each hire is given its own Nessie project, and its runs carry
that project. Two existing mechanisms then apply per employee with no new
dimension: UOA's project-scoped credit budget is a monthly cap on that
employee, and the project the reservation carries is what lets usage be
shown per hire. The same project's default board is the Work tab's task
list. That every run of a hire does carry the hire's project has to be
confirmed against how a run's context derives its project today; it is
listed in [delivery.md](delivery.md).

## What the deal must settle

The implementation deal with a partner gives its merchants Nessie accounts.
Three things in it are commercial decisions this plan cannot make.

**1. What an embedded merchant pays for.** Nessie's published model charges
per user, plus usage. Applied unchanged, a café whose five staff each open
the sidebar once would pay for five seats before any employee did any work.
The recommendation is a tariff for the deal that charges for what is being
sold:

| Part | What it is | How UOA holds it today |
|---|---|---|
| The hire fee | A fixed amount per active hire per month | A recurring add-on per plan, or the monthly price in a negotiated contract |
| The work | Credits consumed by what the employee does — inference, search, research | The credit account; top-ups; pay-as-you-go |
| A ceiling | A monthly cap per employee and per account | Enforcing credit budgets |

with no seat charge. Whether a recurring add-on can carry an included
allowance of credits, so that "a Bookkeeper, with this much work included"
is one line, is a question for the UOA side; if it cannot, the hire fee and
the credits are two lines and the product is the same.

No number appears in this plan. Prices are UOA's, by plan and by deal.

**2. How a merchant's organisation gets the deal's tariff.** Tariff
assignment is a platform superuser's act today. For the first partner that
is an operational step when each merchant links. At volume it needs UOA to
let the product ask for a named deal tariff on behalf of an organisation
that has just linked to that partner (request R1, below) — a small
contract, and the only billing request the launch may need.

**3. Who is the seller.** Under this model Nessie sells to the merchant: its
invoice, its VAT, its refund. What, if anything, the partner earns from its
merchants' spend is a line in the agreement, settled outside the platform —
UOA has no split settlement.

## Admission

Nothing new is asked of UOA at run time. Paid work is admitted as all paid
work is:

| When | What happens | On refusal |
|---|---|---|
| At hire | If the listing's plan is a paid add-on, the owner subscribes through UOA's hosted action, opened from the frame; the hire is stamped when UOA says the purchase succeeded | The hire waits in `awaiting_funding`; no success is claimed because a browser came back from a payment page |
| At every paid provider call | Ledger reserves against the merchant's account through UOA | The run stops with the typed `CREDITS_EXHAUSTED` reason and its recovery notice |
| When a run has a finite cap | The run is admitted `budget_held` and released when UOA reads the cap back | The run stays held; the person who can fix it sees it |
| When an add-on lapses | UOA's entitlement for the plan says so on the next read | The hire goes to `needs_attention: funding_refused`; routines pause; the owners are told once |

An unattended run needs a person whose authority stands behind the spend;
that is the consenting member's captured origin, and its limits are in
[tenancy-and-identity.md](tenancy-and-identity.md) → "Unattended work".

## Caps

| Cap | Mechanism | Who sets it |
|---|---|---|
| Per run | `Agent.defaultRunCreditCap`, frozen at admission | The offer sets a ceiling; every lower layer may lower it |
| Per employee per month | A UOA credit budget at the hire's project scope, enforcing | The merchant's billing manager; the listing proposes a default at hire |
| Per account per month | A UOA credit budget at the organisation or team scope | The merchant's billing manager |
| Private backstop | `Agent.runLimits` and the `NESSIE_RUN_BACKSTOP_*` envelope | The offer; never shown as a credit budget |

Every budget is created, read and enforced in UOA through the relays that
exist. The hire screen proposes a per-employee cap and the owner confirms
it, so that no merchant's first knowledge of heavy use is an invoice.

## What is metered, and what is not

| Work | Metered today | Note |
|---|---|---|
| Model inference | Yes, through Ledger | The whole cost of most finance work |
| Web search, research, OCR pages, images | Yes, through Ledger | Per unit |
| The page transport | Nothing to meter | It runs in the member's browser; its only cost is the tokens of the run driving it |
| API operations against the partner's system | Nothing to meter | The partner's API is the partner's cost |
| A cloud browser | No | A customer brings its own Browserbase key today; a Nessie-provided browser needs Ledger to meter it (later) |
| Storage | Locally only | `StorageUsageEvent`; nothing reports it to UOA |

Working a product with no API costs Nessie nothing but inference, because
the browser is the member's.

## What each party sees

| Screen | Reader | Content | Source |
|---|---|---|---|
| Sidebar → Billing | Members; billing managers get more | Remaining credits, charges, activity, top-up, the per-employee cap | The existing credits, cycles and invoices models, unchanged |
| The hire screen's price line | The person hiring | A display-ready price for the plan | UOA's offer model |
| The full product's Credits and billing | The same people | The same | The same |
| Console → Merchants | The partner | Linked or not, which listings are hired, state. No money | `EmbedTenant`, `EmbedHire` |

The partner has no billing screen for its merchants because it is not their
payer and is not entitled to their bills. The partner's own Nessie
organisation is billed like any other customer, in the ordinary admin.

None of these shows a token count, a provider cost or a markup, and none
contains a figure Nessie computed.

## What Nessie stores

| Stored | Not stored |
|---|---|
| `EmbedListing.planRef` — an opaque reference to a UOA-owned plan | A price, a currency, a tariff |
| `EmbedHire` — which listing, which revision, state, consent | A subscription, an invoice, a balance, a payment's state |
| `RunBillingOrigin` — the existing content-free admission evidence | Anything derived from usage |

`awaiting_funding` and `needs_attention: funding_refused` record that UOA
has not said yes. They are operational states with a remedy, not copies of
a financial one.

## Requests to UOA

| # | Need | Why what exists is not enough | Smallest shape | Needed by |
|---|---|---|---|---|
| R1 | A linked merchant's organisation lands on the deal's tariff | Assignment is superuser-only | A product may request a named, pre-approved deal tariff for an organisation at the moment it links to that deal's partner; UOA decides | The second partner; the first is done by hand |
| R2 | Unattended paid work that outlives a delegation | "Identity is attribution, not a renewable financial authorization" | The job-scoped renewal capability `docs/plans/2026-10-04-token-billing-correctness.md` already asks for | Phase 3 |
| R3 | A hire as one priced line | A recurring add-on may not carry an included credit allowance | A per-hire plan with included credits | Optional; two lines work |

Nothing is asked of Ledger: a merchant is an organisation and the product is
`nessie`.

## Later: a partner that pays for its merchants

Some partners will want to give the employee away inside their own
subscription. That is a different payer from the one that used the service,
and UOA has none: payer scopes are one organisation or one team,
organisation responsibility covers only that organisation's own teams,
statements and invoices are single-organisation, and a customer billing call
needs a signed-in billing manager.

What it would take, recorded so the option is not mistaken for a switch:

| Need | Smallest shape |
|---|---|
| A payer link | From a payer organisation to a beneficiary organisation, per service, effective-dated. Reservations and credit resolution for the beneficiary charge the payer. The beneficiary's members see usage and "paid by", never money |
| The partner's own references on UOA's lines | An opaque product-supplied reference for the beneficiary and for each hire, carried through reservations and onto statements — Nessie may not relabel UOA's lines |
| A statement that lists merchants | A partner statement in `@unlikeotherai/billing-statement-protocol`, consumed as the other protocols are |
| A standing authorisation | A merchant's owner starts a hire, yet the partner pays: UOA needs a policy the payer set in advance (which plans, how many per beneficiary) in place of a human at the payer |
| Caps across organisations | The payer's billing managers set budgets on beneficiaries |

Until then, a partner that insists on paying can be served by hand: each
merchant organisation on a negotiated contract, with the partner's legal
details entered as that organisation's invoice profile — a contract has no
separate buyer — or invoiced outside UOA altogether. That is workable for
tens of merchants and is not the product.

## Failure, stated

| Situation | The member sees | The partner hears |
|---|---|---|
| Credits run out | The employee says it has reached the account's limit; a billing manager is sent to Billing, anyone else to their own usage | `hire.needs_attention` |
| An employee's monthly cap is reached | The same, naming the cap and who can raise it | `hire.needs_attention` |
| A run's cap is reached | The run winds down and reports what is done and what is left | `task.needs_input`, for a task the partner asked for |
| UOA cannot be reached at hire | "Can't confirm this right now" with Retry; nothing is stamped | — |
| A payment is pending | The hire waits; no success is claimed | — |
| The add-on is cancelled | The hire is paused at the end of what was paid for, by UOA's rule | `hire.paused` |

## Verification

The sidebar's Billing tab is the existing billing surface in a narrower
frame; it joins the billing-recovery browser evaluation at 320 and 390 px.
The hire flow's hosted action gets a focused test with a synthetic UOA and
the exact-action checks the standard requires. None of it is evidence of a
real charge; the first real one is a recorded manual proof with the design
partner.
