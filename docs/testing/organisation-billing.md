# Organisation billing verification

The focused API gate also checks model-price and SMS purpose-key isolation.
Missing-key fixtures explicitly remove their required keys, independently of
the shared positive billing configuration, and assert that no request is sent.

Run `test:billing-organisation` through Turbo on `@nessie/api` with `DATABASE_URL` exported, plus the affected API/team-admin billing gates. Run local headless `@nessie/admin test:e2e:billing-organisation`, `test:e2e:billing-cycles` and `test:e2e:billing-invoices` under the production CSP at desktop/phone widths. Synthetic boundaries prove rendering, authority/error handling and original-action forwarding, not a Stripe payment. Details and integration limits: [organisation billing](../standards/organisation-billing.md).

Cycle detail checks include schema-valid fractional credits, negative fractional
balances and integers above float precision. The ordinary admin unit gate covers
their exact locale formatting and automatic top-up thresholds.
Invoice checks retain confirmed rows/detail while add-on source recovery holds
the complete list, then explicitly refresh only that read after recovery.

Organisation attention also uses `test:alerts` on `@nessie/api` and `@nessie/db` with the isolated PostgreSQL URL exported. It covers cross-instance generation ordering, cross-team deduplication, exact mode/revision visibility, retained legacy notices and last-team removal. The organisation browser journey exercises foreground refresh inside open payment dialogs, stale refusal followed by deliberate review, Portal handoff and cancellation failure without an unhandled promise rejection.

The same journey covers empty-team portal → exact-organisation UOA chooser
launch for owners, admins and members, without restoring a removed team or
requesting financial data. The provider boundary is synthetic; this proves the
Nessie doorway, not UOA team creation. It also verifies saved automatic top-up
can be disabled with empty offers/options and collection disabled.

The same command with `--overview-doorways-only` exercises Admin Overview's
canonical attention and unavailable states, the billing doorway, and refusal
without financial reads. It captures only the visibly changed warning states.
`--headlines-only` captures the first-use and settled overview states with
consistent source currency and current-period fixtures; it skips other journeys.
`--payment-recovery-only` runs the original-context refusals and independent
automatic top-up controls, including the active arrangement's update action.
`--screens-only` covers the materially different billing-home states without
repeating the separate recovery journeys. English fixtures use the current UOA
funding/add-on catalogue copy and name the selected team's entitlement target;
they remain controlled responses, not production financial evidence.
`--region-recovery-only` checks that choosing the billing region immediately
refreshes the organisation overview and same-scope add-on offers, without reload.
`--team-reader-only` opens Team usage from the actual Admin menu at desktop and
phone widths. It checks confirmed records, pending data without invented numbers,
unavailable-read retry, foreground revocation, and refusal when the selected team
is not administered. No organisation financial requests or mutations may occur.
The focused API task includes strict schema 2 negotiation, exact selected-team
actor and lifecycle key, foreign subject/product/month refusals, injected money
field rejection, and revocation between upstream read and publication.

The [review record](organisation-billing-review.md#signed-consumer-boundary)
also identifies the signed Nessie/UOA integration revisions and its seeded
session/transport boundaries. It includes actual server-expired original
context refusal, deliberate saved-consent Disable, original-source history
recovery, and the post-region refresh. Those local financial fixtures are
separate from production continuity or provider-payment evidence.

Run `@nessie/admin test:e2e:billing-recovery` and the existing SMS recovery
journey locally for exact purchase returns, partial-projection failures, saved
conversation replies, and the member Ask action with zero financial reads.
Their HTTP/provider boundaries remain synthetic. The responsive recovery checks
cover customer billing; credit budgets, which never stop paid work, have their
separate `test:e2e:credit-budgets` gate.

`@nessie/admin test:e2e:site-agent-recovery --billing-only` exercises the actual
protected embedded chat at desktop/phone widths with controlled HTTP, including
independent organisation funding failure, a reconciliation hold without Retry,
and member Ask with zero financial reads. It builds only the explicit local
frame/host fixtures and skips the unrelated external-host journey.

