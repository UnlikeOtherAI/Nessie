# Billing adversarial review — 5 November 2026

Historical review of an unmerged candidate. See the [current recovery audit](../plans/2026-11-15-billing-recovery.md)
for revised requirements and current verification.

Four defects were reproduced and fixed during this review. One agent performed
six passes over the existing billing change. This is a review of the candidate,
not approval to enable live payments or a hosted payment-readiness sign-off.

## Findings and corrections

| Finding | Consequence | Correction and evidence |
| --- | --- | --- |
| Seat collection checked the amount and currency but not the agreed Stripe Price ID. | A replacement Price with the same amount could be accepted as the contracted Price. | Resolve the account's tariff binding and require its exact Price ID. The new unit test failed before the fix and passes afterwards. |
| The collection worker required an active subscription for reductions too. | A declined renewal prevented a departed member from reducing the next renewal quantity. | Permit reductions during `past_due` and `unpaid`, with proration disabled. Additions still require an active subscription. Both unit states pass; a real declined sandbox renewal also permitted removal without a credit or extra invoice. |
| Pending-seat access depended on a currently valid billing integration key. | Revoking the key could expose an unpaid membership to Nessie. | A new forward migration uses the historical integration binding to identify the product. It grants no identity authority. PostgreSQL tests using the actual `uoa_app` role reproduce the revoked-key failure and verify expiry, revocation, deactivation and rotation after the fix. |
| The payment retry cutoff also applied to an unapplied reduction. | A removal delayed for a day remained stuck despite creating no charge or credit. | Retry the same bound quantity reduction with proration disabled. The queue retains its operation identity. Additions retain the cutoff. A failing unit case and a PostgreSQL provider-outage scenario pass after the fix. |

The implementation changes stay in UOA's existing seat collector and access
function. There is no additional billing service, local identity store,
customer-facing configuration or new pricing policy.

## Six review passes

1. **Seat collection and recovery.** Checked the provider account, customer,
   subscription item, tariff, currency, amount, quantity, invoice and operation
   identity. Found the Price-binding and overdue-removal defects above.
2. **Identity and access.** Exercised unpaid membership with the production
   tenant database role, foreign subjects and another product domain. Found
   the revoked-key bypass. Verified the additive migration and retained table
   restrictions.
3. **Credits and invoices.** Reviewed the exact purchase and PaymentIntent
   binding, version-specific event recovery, duplicate delivery, invoice
   sources, small-charge carry, currency and reservation boundaries. No
   additional defect was established in this pass.
4. **Commercial configuration.** Reviewed regional catalog provisioning,
   account/mode checks, immutable tariff versions and independent seat/usage
   exceptions. Existing PostgreSQL cases cover six combinations at both
   scopes. The unresolved overlapping organisation/team price decision
   remains a release limitation.
5. **Customer entry points.** Reviewed creation, card registration, invitation
   refusal, billing recovery and dismissal state. Added a headless desktop and
   mobile scenario that dismisses setup, creates a second organisation and
   requires that organisation's own card prompt and authorised checkout.
   Final browser result is recorded below.
6. **Final failure and regression pass.** Found the delayed-removal cutoff,
   added its outage/recovery evaluation and reran the billing unit suite,
   focused PostgreSQL journeys, typecheck and scoped lint. The real-provider
   evaluation now also waits for its injected outage to be claimed and retains
   failed fixtures for inspection.

## Verification record

- UOA `fe5379d3`: **822 unit tests in 139 files passed**, zero skipped, on
  Minis. Maxis was saturated during the review; its D: disk later measured
  98% busy. The permitted local fallback was used.
- UOA `ef0ee7b0`: **33 focused checks passed**, including twelve seat/usage
  combinations and the PostgreSQL membership lifecycle.
- UOA `fe5379d3`: **13 focused checks passed** after the delayed-removal fix.
  They include twelve recovery unit cases and the PostgreSQL lifecycle with
  expiry, deactivation, rotation, a provider outage, recovery, removal, rejoin
  and concurrent acceptances. These overlap the unit total above.
- UOA `ef0ee7b0`: the real named-sandbox journey passed against Stripe
  `acct_1Sn2VoGer0cNi5R2` and isolated PostgreSQL 17. The founder paid EUR 2.99;
  accepting the invitation twice collected EUR 1.64 once. A declined renewal
  produced `past_due`. Removal revoked access and reduced quantity to one
  without a credit or replacement invoice. Two paid cash invoices reconciled.
- UOA `caf64b1a`: the extended real-provider journey passed with a declined
  renewal and a simulated 24-hour scheduler delay. The original removal row
  recovered through the worker and the real Stripe API. Quantity fell to one;
  no refund, credit or new invoice appeared. The first extended run caught a
  test timing assumption before the outage claim. Its failure is retained
  separately from the passing run. Final API typecheck and scoped lint passed.
- Nessie: all four headless browser journeys passed on Minis at 1280×900 and
  390×844. They used `7d1e5e2fe0` plus the fixture navigation change committed
  as `0b131ab081d5`. Both successful and refused region updates reached card
  registration. A failed Checkout remained recoverable. After dismissing the
  prompt, creating another organisation opened its own prompt and authorised
  its own Checkout. Desktop and mobile captures were visually inspected.
  No production UI change was needed. Earlier startup failures came from a
  stale local schema build; rebuilding `@nessie/schemas` through Turbo resolved
  it. The phone fixture also needed to use its Channels doorway to reopen the
  team switcher. Failed attempts are retained.
- Hosted readiness at **08:53 UTC** still returned HTTP 401,
  `api_key_expired`, in execution
  `uoa-nessie-readiness-20261104-2231-w46mh`. The read-only audit also reports
  the old default tariff and incomplete hosted top-up offers. It is evidence
  that deployment and catalog setup remain outstanding, not a failed test of
  the candidate's named-sandbox configuration.
- The prior baseline's 803 billing unit tests, 325 PostgreSQL cases, 15 real
  credit purchases and Ledger funding checks remain separate evidence, recorded
  in the [billing implementation audit](../plans/2026-11-04-automatic-seat-billing.md).
  They have not been relabelled as runs of this revision.

Durable evidence lives under
`C:/Users/ondre/Documents/Codex/2026-11-04/nessie-billing-audit/`.
The `backend-evidence/uoa-review-*` logs retain both reproductions and passes.
The `onboarding-adversarial-20261105*` directories retain browser attempts.
Reusable commands and scope are in the [billing evaluation guide](../testing/billing-evaluation.md).

## Release limitations

The hosted UOA service still needs a working test credential for its original
Stripe account, `acct_1Sn2VfGY1l8e0vu2`. The 08:53 UTC hosted readiness run
returned `api_key_expired`. The authenticated named sandbox is a different account.
Moving existing customer bindings between them would invalidate the evidence.

The owner must also choose the price for a person who falls under overlapping
organisation and team agreements. Current contracts pin their agreed tariff
and refuse overlapping active contracts. These tests do not establish mixed
pricing inside one active organisation contract.

Candidate monthly prices are EUR 2.99, GBP 2.99 and USD 3.99 per seat, including
the creator. Their tax behaviour remains unspecified. Nessie's public EUR 3
copy needs to match the approved commercial terms. Live configuration remains
unchanged pending the owner's review.

Hosted sign-in, invitation delivery, payment collection, public webhook
delivery and deployed database projections still need one complete customer
journey after the credential and pricing decisions are resolved. The branches
are pushed and retained. PR, merge and hosted deployment remain held for that
verification.
