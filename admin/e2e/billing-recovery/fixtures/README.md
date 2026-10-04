# Synthetic billing projections for Nessie browser fixtures

These JSON files contain actual serialized results from UOA source projection
functions, generated from synthetic inputs only. They include no customer or
production data and make no Stripe request.

Each locale directory (`cs/` and `de/`) contains:

- `credits-manager.json` — manager projection with available credit offers and
  one enabled automatic top-up setup choice.
- `credits-member.json` — member projection with an active team balance and
  anonymous team usage.
- `statement.json` — canonical v2 statement and connected-service portfolio.
- `addons.json` — DeepWater recurring add-on projection, kept separate from
  the Nessie credits and statement product.
- `purchase-status.json` — all purchase-state presentation strings from the
  source payment-copy catalog.

The source was UOA commit `8ce6c3a746525571985c7fb1929949dc1057fd33` (`fix(billing): refine Czech statement wording`), including localized statement usage and payment copy.
The temporary generator is `/private/tmp/generate-nessie-billing-fixtures-cs.ts`.
It invokes `buildBillingCreditsProjection`, `getCanonicalBillingStatementV2`,
`getBillingRecurringAddons`, and `billingCreditPaymentCopy`. The fixture
patterns are based on:

- `API/tests/unit/billing-credit-projection.service.test.ts`
- `API/tests/unit/billing-statement-v2.service.test.ts`
- `API/tests/unit/billing-recurring-addons.service.test.ts`

All IDs, product URLs, amounts, balances, identities, and timestamps are
synthetic. The `Nessie` storefront and `DeepWater` add-on product names are
examples used only to exercise distinct services in the browser fixture.
