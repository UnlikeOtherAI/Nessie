# Public web identity and source boundaries

This candidate changes existing Website Chat, Site Agent, newsletter and dashboard service paths. It does not redesign their screens.

## Contracts

Website Chat persists a visitor bearer independently of conversation state. The first start stores its clientStartId and request before network dispatch. A replay under the same proof returns the accepted conversation before the open-conversation cap; a changed payload refuses. Knowing an existing visitorId cannot rotate its bearer. Old clients without proof receive an isolated identity. Start responses include visitorId so the widget retains that identity.

Site Agent host authorization holds an identity namespace. Same issuer and tenant preserve it during key rotation; reassignment creates another namespace. Conversations without provenance retain a null namespace and are not attributed to the current tenant. Frame cancellation, closure and timeout after possible execution dispatch return outcome_unknown, never an automatic replay.

History pagination fixtures must carry the configured identity namespace, just
like accepted conversations. Tenant-rebind tests use valid opaque tenant IDs;
an invalid assertion only proves token validation, not history isolation.

NewsletterSignupAttempt is an immutable list, field mapping and wording/source snapshot. Values remain frozen on the signup while its attempt is pending and retain the existing erasure on completion. Tokens name the attempt UUID. Confirmation and consent jobs require the current attempt. Expired attempts restart with another UUID; live reminders retain their evidence. There is no inferred legacy backfill.

The public signup regression checks the attempt ID in the queued consent job.
Its expired-link case advances the fixture's address rate-limit window before
resubmitting and asserts a successful response, a new attempt bound to the
current form list, and refusal of the original link. Rate-limited submissions
must leave the original attempt unchanged.

HTTP source data access is independent from dashboard results. The creator and explicit source grants may use the source; edit grants may manage it. Dashboard grants do not qualify. PUT /api/dashboard-sources/:id/grants accepts a stable userId and level view, edit or null (revocation). This is deliberately an API-only configuration operation; it adds no UI. Existing public exports expose setDashboardSourceGrant. Recipients must pass live selected-team admission at use time. Saved result reads retain dashboard access and recheck original HTTP source authority. Static-source provenance and the generic attachment predicate remain outside this HTTP-source patch.

## Legacy newsletter rollout hold

Before rollout, record deployment-specific counts from a read-only query without
exposing addresses. Keep pending rows intact while their disposition is held:

```sql
SELECT state, count(*) FROM newsletter_signups
WHERE current_attempt_id IS NULL GROUP BY state ORDER BY state;
SELECT organization_id, team_id, form_id, state, count(*)
FROM newsletter_signups WHERE current_attempt_id IS NULL
  AND state IN ('pending', 'confirmed', 'blocked', 'expired')
GROUP BY organization_id, team_id, form_id, state;
```

Before the additive migration, all existing rows are legacy; run the same GROUP BY queries without the current_attempt_id predicate. Retain all rows. Apply the three additive migrations on an isolated database, check counts, and test new attempts without changing old ones. Rollout and legacy reconfirmation remain held for user discussion. Options to discuss are a fresh submission through the existing hosted/embed form with explicit new evidence, or a reviewed invitation to that same form. Neither option is implemented, and no mail is sent by this migration. A history rebind prompt is also not added.

## Verification candidate

Prepared on Minis from d01bc242a41f86e06bbf22d938f8295fdfe20f44. Package dependencies are absent on Minis. Syntax/root checks are separate from compilation and runtime verification.

On Maxis, generate Prisma against an isolated migrated database and run scoped Turbo lint, typecheck, build and tests for API, worker, team-admin, dashboard, schemas, website-chat and site-agent-browser. Include source-permissions-db.test.ts, source-fetch.test.ts, frame-outcome.test.ts, site-agent-host-history-db.test.ts, website-chat-messages-db.test.ts, newsletter-signup-public-db.test.ts, newsletter-consent-write.test.ts and newsletter-signup-confirmation.test.ts. Export DATABASE_URL; a skipped database test is not a pass. Rebuild the worker after compilation for the embedded API.

Manually use Website Chat from its host page: first-response loss, Retry, reload, second tab, end/new chat and a known-id impostor. Use hosted and embedded signup through a local email sink, edit the form between submit/confirm/settle, and replay an old attempt. Exercise host chat across same-tenant rotation and tenant reassignment. Probe a delayed HTTP body and recover with a healthy response; render a shared dashboard as a viewer and verify direct source/probe/credential operations refuse. Exercise the source-grant API independently. Cancel/close a frame after a dispatched action and confirm no replay. These flows remain unclaimed until run.

Website Chat has clickable Send, Retry and New line controls. New line inserts at the caret or replaces the selection, retains focus and respects the 2,000-character limit. The existing Shift+Enter shortcut remains. Run `pnpm --filter @nessie/website-chat check:csp` on Maxis with `CHROMIUM_PATH` set: the local-only browser check exercises the installed widget at desktop and phone widths, including the line-break control and character limit. It captures no screenshots. Rendered evidence for the changed composer remains part of the single PR's 20-image limit.

The widget imports runtime validation through `@nessie/schemas/website-chat`.
The shared schema barrel initializes unrelated validators, including a dynamic
code capability probe that browsers report as a CSP violation. Keep the
standalone bundle on the narrow export; the strict-CSP journey must report
zero violations without allowing `unsafe-eval`.

HTTP source admission is request-local: dashboard delta preflight prepares original-author receipts before its transaction, then consumes them again inside it. A changed source or a transaction without prepared admission fails closed. Maxis must cover this preflight/consume path with UOA-backed delta and shared-result fixtures.
