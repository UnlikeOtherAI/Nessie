# Synthetic billing projections for Nessie browser fixtures

These JSON files contain actual serialized results from UOA source projection
functions, generated from synthetic inputs only. They include no customer or
production data and make no Stripe request.

Each locale directory (`cs/` and `de/`) contains:

- `credits-manager.json` — manager projection with available credit offers and
  one enabled automatic top-up setup choice.
- `credits-member.json` — member projection with an active team balance and
  anonymous team usage.
- `statement.json` — canonical v2 statement with customer charges and credit-only usage.
- `addons.json` — DeepWater recurring add-on projection, kept separate from
  the Nessie credits and statement product.
- `purchase-status.json` — all purchase-state presentation strings from the
  source payment-copy catalog.

The source was UOA commit `a598ecc8cc0dfb7d89ab71b52e443e578e63bde0`, including the customer-only
commercial contract and localized monetary displays.
The one-off fixture generation invoked `buildBillingCreditsProjection`, `getCanonicalBillingStatementV2`,
`getBillingRecurringAddons`, and `billingCreditPaymentCopy`. The fixture
patterns are based on:

- `API/tests/unit/billing-credit-projection.service.test.ts`
- `API/tests/unit/billing-statement-v2.service.test.ts`
- `API/tests/unit/billing-recurring-addons.service.test.ts`

All IDs, product URLs, amounts, balances, identities, and timestamps are
synthetic. The `Nessie` storefront and `DeepWater` add-on product names are
examples used only to exercise distinct services in the browser fixture.

The current recovery harness wraps the legacy manager offers and plan in the
strict organisation 6.3 overview shape. It never returns the old team credits or
statement GET routes. The historical member fixture is not a financial read
permission: member recovery calls only capability and the nonfinancial Ask POST.
Organisation section messages in `../../billing-organisation/presentation.mjs`
are pinned to the UOA catalog at `0627f01a1b075a2510592f99f1ea721c12b31653`.
These remain synthetic HTTP boundaries, not evidence of a deployed provider
transaction, current catalog availability or a team-wallet migration.
