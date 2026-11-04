# Automatic seat billing and signup payment verification

Status: verification and implementation in progress. This document is not a
payment-readiness sign-off. Live Stripe configuration must wait for the owner's
review of the completed sandbox setup and prices.

## Required customer behaviour

The owner confirmed these terms on 4 November 2026:

- Every human seat is paid, including the organisation creator. Registering the
  card starts the subscription and charges the creator's first month immediately.
- Renew monthly on the subscription anniversary, with calendar-month handling of
  short months. Do not align signup to the first day of the next UTC month.
- Invitations do not require purchased spare seats and do not themselves incur
  a charge. Acceptance adds a seat and immediately collects the proportional
  price for the rest of the current subscription period.
- Removing a member removes access and reduces the next renewal quantity. It
  does not refund money or create a credit for the remaining paid period. There
  is no pool of prepaid seats that a replacement person can consume.
- Signup must present the card-registration step and the actual seat price.
  Where payment prevents adding members, show an explicit explanation and an
  actionable payment doorway in the invitation flow.
- UOA operators can assign an organisation or team unlimited free seats, a
  custom seat price, or the standard seat price. Free seats do not imply free AI
  usage. Free AI usage is a separate, deliberate internal entitlement.
- Offer optional AI credit purchases of 5, 10, 20, 100 and 500 in the supported
  billing currency. Preserve the saved-card and explicit automatic-reload
  consent boundaries. Credit balances and consumption remain visible in Nessie.
- UOA remains the sole owner of commercial terms, membership, customers,
  subscriptions, credits and payment state. Nessie renders UOA's current
  display-ready terms and relays its authorised actions.

Seat prices and tax treatment must be read from the actual sandbox catalog and
reviewed with the owner; the spoken EUR 3 estimate is not proof of a configured
price. Do not migrate these settings into the live Stripe account before review.

## Baseline evidence

Code inspected: Nessie `1dfce02dafbf221bda99b118fd26db2a5fa8efa3` and UOA
`49425434153810ba82486e836dc7e979a77f4784`. Checks run from isolated worktrees;
the primary Nessie checkout contains unrelated work and is not modified.

| Requirement | Baseline observation | Evidence |
| --- | --- | --- |
| Monthly signup anniversary | Checkout explicitly anchors to the next UTC month and disables proration | UOA `API/src/services/billing-stripe-checkout.service.ts` |
| Charge the first automatic seat immediately | Per-seat Checkout omits the licensed monthly Price; existing monthly seat collection uses closed UTC-month quotes | UOA `billing-stripe-checkout.service.ts`, `billing-monthly-subscription-quote.service.ts` |
| Charge additions through period end, no reduction on removal | Automatic prorated quotes sum actual membership intervals, stopping at removal | UOA `billing-seat-month-quote.service.ts` |
| Clear invitation payment refusal | UOA emits `SEAT_CAPACITY_EXCEEDED`; Nessie's generic roster rejection path does not preserve a seat-specific recovery action | UOA `API/src/middleware/error-handler.ts`; Nessie `api/src/routes/member-management-errors.ts`, `admin/src/components/features/settings/MemberInvitationDialog.tsx` |
| Requested credit denominations | Provisioner defines 10, 25, 50, 100, 1000 in USD/EUR/GBP | UOA `billing-stripe-catalog-provisioning-spec.ts` |
| Seat and usage exceptions | Tariffs separately represent the monthly charge and usage mode; `free` zeros both and requires no collection | UOA `billing-tariff-input.service.ts`, `billing-entitlement.service.ts` |
| Reusable card after one-time credit purchase | One-time Checkout supplies payment metadata but no `setup_future_usage`; automatic reload has a separate consent/setup path | UOA `billing-credit-top-up.service.ts`, `billing-credit-auto-top-up-setup.service.ts` |

Hosted UOA revision observed on 4 November: `uoa-auth-00357-r6v`, receiving
100% of service traffic. Stripe collection is enabled and references
`uoa-auth-stripe-secret-key:latest`. A direct test-mode Stripe API request using
that configured secret returned HTTP 401, `api_key_expired`. No secret contents
are recorded here. A browser/dashboard login does not replace this server key.

The CLI's old default credential also expired. A CLI refresh was requested;
actual catalog amounts and successful payments remain unverified until a valid
sandbox connection is available. No live-mode mutation has been made.

## Implementation boundaries

Do not change just Checkout's anchor: the usage exporter, seat evidence,
invoice-close logic and historical quotes currently require UTC calendar
months. A new seat collection contract must preserve existing immutable tariff
versions and financial history, prevent duplicate legacy seat collection, and
reconcile retries and out-of-order webhooks through durable UOA-owned evidence.
Card/credit setup must be reachable from signup and invitations and recover
after cancelled Checkout, declined payment, authentication challenges, reload
and delayed webhook delivery.

## Acceptance evidence still required

- Read the complete sandbox catalog and record selected account, mode, actual
  Price identifiers, currency, unit price, recurrence and tax configuration.
- Create a fresh test organisation through the supported signup flow. Verify
  immediate creator charge, saved card and monthly anniversary.
- Accept an invitation mid-period, verify exactly one prorated charge, and
  replay the completion without a second charge.
- Remove the member; prove immediate loss of access, no refund/credit and the
  lower next renewal. Exercise a replacement member and a rejoin explicitly.
- Check simultaneous acceptances, failed payments, required authentication,
  cancelled Checkout and delayed/replayed webhooks.
- Verify free seats with paid credits, custom seat pricing, and explicitly
  free usage at both supported assignment scopes. Check organisation/team
  precedence and cross-team isolation.
- Purchase each requested credit denomination in the billing currency. Verify
  only confirmed payment adds the UOA balance and produces the correct invoice.
- Exercise the real Nessie signup, invitation, billing and usage doorways.
  Unit tests and direct Stripe requests alone do not prove these user flows.

No item above is complete merely because its underlying API or unit test exists.
