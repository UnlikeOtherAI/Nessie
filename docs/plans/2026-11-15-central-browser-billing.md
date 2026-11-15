# Central Browserbase service and prepaid browser use

Status: implementation in progress; no paid-service activation is claimed.

## Requested outcome

One Browserbase account supplies Nessie's cloud browsers. Only a current human
instance superuser may configure it. A person, team administrator or organisation
administrator cannot supply or replace its API key, including through an agent
card, tool or direct API request.

Browser usage must be rebilled through UOA at the verified provider cost plus a
10% markup (1,000 basis points). UOA remains the sole tariff, credit, payment and
customer-statement authority. Nessie retains operational provider references and
immutable attribution, not a customer balance or independently calculated charge.

## Ownership and entry points

- Configuration home: Admin → Super users → Cloud browsers. The existing
  instance-superuser boundary protects both the page and every credential API.
- People use the existing conversation Browser entry and agent browser access
  controls. Personal and team saved sign-ins retain their existing disclosure
  boundaries; sharing the provider account grants no access to another browser.
- Billing home: the existing UOA-backed Usage + Billing surface. Insufficient
  funds uses the existing billing-recovery doorway and never automatically
  repeats the person's original action after a top-up.
- Provider credentials disappear from personal and organisation account setup.
  Agents describe service availability; they never ask a member for a key.

## Commercial decision

Confirmed by Ondrej: charge browser minutes at the provider usage rate plus 10%;
Nessie absorbs the fixed monthly Browserbase subscription. No fixed fee is added
to customer bills. The margin covers variable browser usage, not a guarantee
that low-volume revenue pays for the monthly subscription.

## Financial invariants

1. UOA must authorise and reserve the full provider-enforced maximum duration
   before any paid browser creation. A positive displayed balance is not an
   authorisation. Concurrent AI, SMS, voice and browser holds share the same
   locked credit pool and applicable budget admission.
2. Each physical provider browser has one immutable dispatch identity and payer:
   original UOA subject, organisation, selected team and relevant run/project
   provenance. Joining an existing browser must not create a second charge.
   Unattended work uses its captured billing authoriser, never an invented user.
3. Provider creation is at most once per claimed dispatch. An ambiguous create
   is retained for reconciliation; timeout never authorises a second creation
   or a refund. Provider metadata must identify the original dispatch so a
   lost creation response can be recovered without guessing.
4. Browserbase's own timeout bounds spend through Nessie process loss. Local
   timers are supplementary. Unsupported ancillary paid features stay off;
   any enabled feature needs its own bounded cost and settlement evidence.
5. Settlement uses the exact provider session's final usage and frozen tariff.
   Local open/close timestamps are not a provider invoice. Provider rounding,
   minimums, plan price and included allowances must be verified before rating.
   Unknown usage remains unresolved; it is never silently recorded as zero.
6. Settlement, debit and release of the unused hold commit atomically. Retries
   replay the same result. Conflicting receipts remain visible for reconciliation
   and cannot debit twice. A later membership change cannot redirect the payer
   or erase a charge already incurred.
7. Browser pricing is explicit and prepaid. Nessie's unrelated general tariff
   must not silently make browser dispatch free or uncollected. Fixed account
   fees are Nessie overhead by the confirmed commercial decision above. Customer
   usage uses the verified plan usage rate and the provider minimum and rounding.

## Credential cutover

New browser allocations resolve only the platform connection. Existing scoped
credentials remain available solely for stopping existing remote browsers and
retiring their saved contexts. Never relabel an old context as belonging to a
new provider account, erase keys needed to stop billable work, or move personal
cookies into a shared context. Migration and recovery must preserve outstanding
provider liabilities. Rotation cannot strand an active or unresolved browser.

## Required proof

- Permission matrix: member, team admin and organisation admin refused; human
  instance superuser accepted; agent impersonation refused. Include old API and
  card paths, not only whether a button is hidden.
- Isolation: distinct people, teams and organisations retain independent saved
  state, tab access, attribution and customer-visible usage.
- Financial races: insufficient funds, concurrent holds, repeat create/settle,
  lost reserve/create/close responses, process death, provider timeout, revoked
  membership, shared-browser joins and crossing a billing period.
- Exact cost examples at provider minimum/rounding boundaries and the 10%
  markup, including account terms and excluded ancillary features.
- Browser proof through Kelpie on the user's Mac: desktop and phone setup,
  ordinary usage, funding refusal/recovery and resulting UOA charge. Capture
  representative matching Before/After screenshots outside the repository.
- Five independent Sol adversarial reviews after implementation: commercial
  correctness; security/isolation; lifecycle/recovery; UI/setup; brief fulfilment
  and end-to-end coverage. Address findings before final delivery.

## Initial observations on Minis, 15 November 2026

The existing Browserbase connection cascade accepts organisation, team and user
keys. `CloudBrowser` represents a physical paid browser, while several
`CloudBrowserSession` rows can share it. Local usage aggregation is operational
and is not connected to customer settlement. UOA already owns shared prepaid
wallet admission, immutable paid liabilities and customer statement projection.
Its live product billing screen listed Nessie's default as **At cost (no
payment)** during this investigation. No tariff was changed by that inspection.

Public Browserbase pricing lists different Developer and Startup hourly overage
rates and included hours. These are not evidence of the installed account's
plan or negotiated rate. Source: <https://www.browserbase.com/pricing>.
