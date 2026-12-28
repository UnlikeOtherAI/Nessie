# Customer billing stays in UOA

**Scope:** UOA billing boundary, credit budgets, payment admission, SMS/chat recovery, App Store gating, billing region/FX, cloud browser minutes.
**Gate:** `pnpm exec turbo run test:billing-statement --filter=@nessie/api --only` (`DATABASE_URL`); `test:e2e:sms-credit-recovery`; `test:e2e:billing-recovery`; `pnpm --filter @nessie/admin test:e2e:app-store-purchases`; `pnpm --filter @nessie/admin test:e2e:billing-region-creation`; `test:e2e:billing-region`; `test:e2e:billing-region-credits`.

## Invariants

- **Single boundary:** `@nessie/team-admin/uoa-billing` (actor-signed client, `resolveBillingTeam`, refusals, SMS billing); re-exported as `uoa-billing-client.ts`, `uoa-billing-errors.ts`, `uoa-sms-billing.ts`. Outreach worker uses only `personSmsPrepaidAuthority` (batch text, captured `tv` epoch for online revocation check; same `.env` secrets as API, nothing else).
- **UOA commercial authority:** Tariffs, bills, credits, top-ups, subscriptions, adjustments, Stripe, and raw Ledger reporting live in UOA ([organisation-billing.md](organisation-billing.md)). Nessie stores zero balance/Stripe/consent/subscription/invoice/tariff/statement/cancel state; renders UOA currency-separated totals without rating/summation; excludes provider cost/markup/tokens/modality from bills/downloads. Protocols fail closed if deployed ahead of UOA.
- **Roles & CSP:** Ordinary members see no finances. Org owners/admins share one org overview; team-only admins get a distinct selected-team read-only usage projection. Server validates schemas/bindings; browser never uses runtime `eval` (CSP). Refresh preserves context, never authorizes old clicks.
- **Internal telemetry:** Token/pricing telemetry (`Advanced › Telemetry`, `Advanced › Model pricing`), legacy `/api/v1/billing-platform/ledger/budget*`, and raw metering require `User.superAdmin` (direct API included). AI models profile editor omits price basis; org-admin API rejects writes and omits legacy cost fields. External coding-agent USD turn cap never displays as Nessie credit budget. Integrated-product APIs return no local usage summaries.
- **Credit budgets never stop work:** Only zero paid credits stops (funding admission). UOA enforces `enforce`/`degrade` and rejects `warn`, so product-bound GET/PUT/DELETE relays write `off` (Inherit) / `unlimited` only, refuse stopping rules, omit Add budget (fresh billing-manager auth per write, exact org/team/project/run scope, no token/USD→credit conversion).
- Legacy stopping budgets warn; replace (save-on-select with last-read version; conflict reloads) or delete after confirm. Members read-only. Reached caps raise no alert until UOA accepts `warn` + sends crossings + converts `enforce`/`degrade`. Storage quotas stay product-owned (`storageLimitBytes` only, saved on blur).
- **Run financial origin & scope:** Standing Clients keep `actorType=agent` (no effective user) + `actionContext.billingOrigin` (issuer, UOA sub + epoch; paid attribution only; admission rechecks issuer/manager/mail monitor; Ledger validates delegation). Queue admissions capture immutable content-free origin row atomically (survives deletion; never rewritten/invented).
- `run.execute` takes project from thread/channel (never ambient/home; project-free Clients = `null`). Selected team = canonical owning team (hidden home team grants none). Dispatch refuses mismatch; Restart admits fresh linked run. Preclaim abandoned recovery replays only unstarted pending runs matching origin + scope (keeps original cap/origin).
- **Registration vs delegation:** Project budget write registers immutable `Project.createdAt` with UOA first. Paid Ledger headers register physical run + root birth/owner tuples under original UOA subject (refusal blocks call; legacy null roots get no invented evidence). Distinct from per-call UOA delegation.
- **Advice caps & continuations:** Message/computer run cap freezes at admission ([tech-and-run-budgets.md](tech-and-run-budgets.md)): `pending` immediately, no UOA policy job, no billing auth; drains alone behind active run. Continue keeps original actor/root budget. Legacy `budget_held` releases to `pending` with no UOA call (no held list/reauth). Tool-group campaigns use persisted UUID/birth + finite `CREDIT` instruction ([tool-group-campaign-funding.md](../testing/tool-group-campaign-funding.md)).
- **Direct SSO confirm:** Direct SSO exchange calls UOA `/billing/v1/service-access/confirm` (user/org/team bound); requires `204` + `no-store` before session issuance. Indirect paths never create direct-access evidence.
- **Model-tier yield estimate (sole exception):** `estimateModelTierYield` (`@nessie/schemas`) computes on read from Ledger USD prices (cached ≤1m) + operator credits/USD (`/api/v1/inference/model-tiers/installation`, `User.superAdmin`, `Advanced › Default model levels`). 2 sig figs, labelled estimate, unpersisted; `EffectiveModelTiers` exposes two integers + reference only; ignores org pricing ([simple model choices](inference-model-availability.md#simple-model-choices)). Replace duplicated `1,000/$1 × markup` once UOA supplies a rate.
- **Credit & SMS recovery:** Generic HTTP 402 ≠ credit exhaustion; local usage never refuses Designer (manual Configure stays). Role check uses live UOA caps: manager → Credits and billing / Add credits; member → **Ask for credits** (no inaccessible link). Chat writes `CREDITS_EXHAUSTED` in `orchestrationNotice` (no auto-resubmit).
- SMS persists `BILLING_SMS_INSUFFICIENT_CREDITS` (draft + attempt key saved pre-dispatch; `useDraft` in-memory fallback; billing return never auto-sends). **Ask for credits** POSTs `BillingFundingRequest` directly to UOA (no wallet read; refusal creates no local row; delivered → "Your billing manager has been told."; failure stays retryable).
- **Hosted actions & checkout return:** Shared external opener inside mutation (shell errors stay in dialog). Opening/returning/refreshing ≠ payment proof. Return triggers 5 bounded refreshes + explicit retry (reloads capability first; team retire cancels). Continuation reopens same checkout on click only for `open`/`requires_action`/`failed` (never `processing`, no new purchase). Recovery return stores registered internal path `30m` (API/person/org/team namespace; no payment/draft data; never restarts work); return state module keeps opaque purchase ref, navigation validates paths.
- **Copy, cycles & layout:** Say credits/payments/cards/billing managers (no internal acronyms). Own AI subscriptions cover models only (metered tools may charge). Public invite CTA matches beta badge. Shared `PageBody` + `Card`; statements show charges + people only.
- `Notice` tone: success requires exact purchase `succeeded` (warning = unresolved/intervention; info = processing; balance refresh ≠ success). Voided manual invoice = separate Voided cycle with zero current aggregates (original legal invoice stays historical). Separate cycle route module beside invoice/credit-budget routes. JSON reads negotiate locale (cache/pagination scoped; issued bytes untranslated). Separate endpoint-bound actor signer service. `test:e2e:billing-recovery` checks `cs`/`de` at `320`/`390`/`768`/`1280` px (touch targets + overflow).

## Error & status contract

On web and Android, **Check again** replaces the previous receipt and its
continuation. If the purchase-status read fails, only the retry message remains.
If UOA confirms the payment but the overview fails, keep that confirmation with
the separate billing-details warning. An error opening the old checkout must
never accompany the new receipt. iOS has no purchase continuation.

Use `checkReceiptRecovery` in `admin/e2e/billing-recovery/receipt-recovery.mjs`
with the intercepted fixture and mock opener. Check open → read failure →
requires action → failed opener → confirmed with unavailable balance. Expect
one synthetic purchase and four status reads for its original reference.
On Android, also check that returning from a second synthetic purchase with a
failed read cannot display the first purchase's confirmation.

| Code | HTTP | Behavior |
| --- | --- | --- |
| `SERVICE_ACCESS_UNAVAILABLE` | 503 | Direct SSO access check down; no session; retryable |
| `SERVICE_ACCESS_DENIED` | 403 | Direct SSO access refused; no session; contact admin |
| `CREDITS_EXHAUSTED` | — | Ledger-classified exhaustion (Designer / chat `orchestrationNotice`) |
| `BILLING_SMS_INSUFFICIENT_CREDITS` | — | Confirmed SMS shortage (persisted on message/draft) |
| `PREPAID_UNAVAILABLE` | — | Historical SMS unconfirmed; support contact, no shortage claim |
| `BILLING_REGION_IMMUTABLE` | — | Different region after set (same region = no-op) |
| `BILLING_ORG_MANAGER_REQUIRED` | — | Non-owner/admin region attempt (`uoaBillingRefusal`) |
| `BILLING_REGION_REQUIRED` | — | SMS price/purchase awaits region (`BillingRegionChoice`) |
| `BILLING_CREDIT_FX_RATE_UNAVAILABLE` | 503 | Missing FX rate on checkout; inline error (no global toast) |

## Registration and invitations

- Post-region org creation opens Credits and billing (statement supplies monthly unit price + hosted card registration; automatic paid seats include owner; prepaid only offers setup credit purchase; retry inline if unavailable).
- Pending invite = free; accepted auto-paid member = prorated seat; removal lowers renewal qty (no refund). Draft kept on refusal + Billing doorway ([billing-evaluation.md](../testing/billing-evaluation.md)).

## App Store apps sell nothing

- Gate: iOS omits purchase controls in its SwiftUI screens (`Admin/Org/OrgBilling.swift`, `Admin/Advanced/AdvancedCloudBrowsers.swift`). Web admin uses `isAppStoreApp()` (`admin/src/lib/app-store-app.ts`): the Mac App Store build's `window.__nessieAppStore` (`app-store` Cargo feature, `tauri:build:appstore`). Web, Developer ID Mac, Android keep purchases.
- Gate every new purchase control. App Store keeps balance, usage, plan, statements, invoices, cancel, already-owned add-ons; hides Buy credits, auto top-up, Change plan, payment portal, new add-ons, Continue payment. Chat/hold/reminder tell managers payments run on web (members keep Ask for credits; [payment-admission.md](payment-admission.md#recovery-and-privacy)).

## Billing region

- Immutable org choice: UK (`GBP`), US (`USD`), Europe (`EUR`); UOA-owned, Nessie stores nothing; AI stays `USD`.
- `api/src/services/uoa-billing-region.ts` (customer-lifecycle app key + actor assertion, `billingRegionViewV1JsonSchema`, `uoaBillingRefusal`): `GET /api/v1/billing-platform/billing/region` relays `billing_region` from `POST /billing/v1/organisation-billing`; `POST` relays to `BILLING_ORG_REGION_PATH`.
- `BillingRegionChoice`: one-press set (no Save/confirm; warns irreversible; detected primary); set → the choice goes, and Credits and billing names "Billing region: Europe · EUR" above the overview. `billingRegionState` (`admin/src/facades/billing/region.ts`) waits for capability scope + region query; renders nothing if absent.
- `CreateTeamDialog` (`creation` context): `useCreateOrganization` POSTs region with switched bearer post-org-create, opens Credits and billing (refused set passes `billing_region=unset` intent + alert).
- Prefill (`detectBillingRegion`, `admin/src/facades/billing/region-detection.ts`): 1) `suggested_region` when `suggested_from === 'billing_country'` (`x-uoa-billing-region-protocol: 1.1.0`, `REGION_PROTOCOL_PATHS` in `packages/team-admin/src/uoa-billing/client.ts`); 2) `detectedCountry` on `/api/auth/me` (bundled GeoLite2 `visitorCountry`, `api/src/services/visitor-country.ts`, `request.ip`, no `CF-IPCountry`, unstored); 3) IANA zone table or `navigator.language` for `UTC`/`Etc/…`. Map (`suggestedBillingRegion`): `GB`→UK; EU+`IS`/`LI`/`NO`+`CH`→Europe; else US.
- Credits protocol `2.3.0` (pkg `5.8.0`; reloads `2.2.0`; 1,000/$1 USD unit): `x-uoa-billing-credits-protocol: 2.3.0` on `CREDITS_PROTOCOL_PATHS` (read, top-up checkout, reload setup/update; UOA reads header on read only). Helpers (`admin/src/facades/billing/credit-offers.ts`): `creditOfferTerms`, `aboutCredits` (3 sig figs), `creditOfferRate` (USD/unit × credits/USD — sole math), `reloadOptionSentence` (`threshold_value`; "Charged this month" when enabled). Model estimate stays in credits.

## Cloud browser minutes

- Provider minute rate + 10% (Nessie absorbs fixed subscription); original payer/session/receipt bound across retries ([central-browser-billing.md](central-browser-billing.md)).

**Related:** [paid-operation-manual.md](../testing/paid-operation-manual.md).
