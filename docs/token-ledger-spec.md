# Token Ledger and Cost Estimation Model

> Status: target-state design.

## 1) Objective

Track model usage for every organization across every provider, model, tool path, and agent run.

The ledger must:
- record all input and output token counts,
- support any AI provider and any model name,
- store provider-reported cached-token or cache-hit metrics when available,
- support custom admin-entered pricing overrides,
- produce monthly cost estimates at organization, team, project, channel, agent, user, and model levels.

This is an accounting and governance feature, not just a dashboard.

## 2) Core rules

- every model call that exposes usage metadata must emit a token-ledger event.
- token ledger is organization-scoped first, then sliceable by project/team/channel/agent/user.
- provider/model identity must be stored as raw values, not a fixed enum.
- if a provider exposes cached-token counts, prompt-cache hits, or similar reuse metrics, they must be captured as separate ledger fields.
- if a provider does not expose a metric, the field remains null rather than guessed.
- organization owners and admins may define override pricing for estimation.
- team owners may view team-scoped usage and cost rollups, but they do not define pricing profiles by default.
- canonical ledger preserves both:
  - provider-reported cost/usage fields when available,
  - Nessie-estimated cost using the active pricing profile.

## 3) Usage event model

```ts
type TokenLedgerEvent = {
  eventId: string;
  occurredAt: string; // ISO timestamp
  organizationId: string;
  projectId?: string;
  teamId?: string;
  channelId?: string;
  threadId?: string;
  sessionId?: string;
  taskId?: string;
  agentId?: string;
  actorId: string;
  requestId: string;
  correlationId?: string;
  provider: string;   // e.g. "openai", "anthropic", "minimax", "google", "custom"
  model: string;      // provider-native model name
  providerId?: string; // FK → inference_providers.id (nullable); resolved at write time, SetNull on delete
  modelId?: string;    // FK → inference_models.id (nullable); resolved at write time, SetNull on delete
  operationType:
    | 'chat'
    | 'completion'
    | 'embedding'
    | 'translation'
    | 'reasoning'
    | 'tool-translation'
    | 'other';
  usage: {
    inputTokens?: number;
    outputTokens?: number;
    cachedInputTokens?: number;
    cachedOutputTokens?: number;
    cacheReadTokens?: number;
    cacheWriteTokens?: number;
    totalTokens?: number;
  };
  providerReportedCost?: {
    amount: number;
    currency: string;
  };
  pricingSnapshot?: {
    profileId: string;
    source: 'provider-default' | 'org-override' | 'team-override' | 'manual';
    currency: string;
    inputPerMillion?: number;
    outputPerMillion?: number;
    cachedInputPerMillion?: number;
    cachedOutputPerMillion?: number;
    cacheReadPerMillion?: number;
    cacheWritePerMillion?: number;
  };
  estimatedCost?: {
    amount: number;
    currency: string;
  };
  metadata?: Record<string, unknown>;
};
```

Rules:

- top-level scope fields are denormalized index fields for reporting
- `provider`/`model` strings are the durable record (kept verbatim so a deleted or
  renamed catalog entry never corrupts an immutable ledger row). `providerId`/`modelId`
  are nullable FK columns resolved from those strings at write time, added for fast
  joins to the inference catalog; `onDelete: SetNull` drops the id but keeps the string.
  Rows whose provider/model are not in the catalog (e.g. the legacy env-key path) keep
  null ids.
- `actorId` and `requestId` are required — they must be copied from the canonical `AuthorizedActionContext`; `correlationId` is optional and copied when available
- `tool-translation` means translation work performed as part of a tool or tool-wrapper path rather than a direct user translation request

## 4) Pricing model

```ts
type ModelPricingProfile = {
  profileId: string;
  organizationId: string;
  provider: string;
  modelPattern: string; // exact model or wildcard pattern
  currency: string;
  source: 'provider-default' | 'org-override' | 'team-override' | 'manual';
  inputPerMillion?: number;
  outputPerMillion?: number;
  cachedInputPerMillion?: number;
  cachedOutputPerMillion?: number;
  cacheReadPerMillion?: number;
  cacheWritePerMillion?: number;
  effectiveFrom: string;
  effectiveTo?: string;
  createdBy: string;
};
```

Rules:
- pricing lookup should choose the most specific active profile:
  1. exact organization+team+provider+model override,
  2. organization+provider+model override,
  3. organization wildcard override,
  4. provider default pricing profile.
- overrides affect estimates only unless explicit provider-reported cost is unavailable.
- reports should show both:
  - provider-reported cost when available,
  - Nessie-estimated cost under the active pricing profile.

**As built.** One selector, `findActivePricingProfile` (`@nessie/runtime`
`ledger-pricing.ts`), answers for the usage writer, historical re-pricing and
the worker's cache-read weight: an owner's own price (exact model, then `*`)
over the model service's published price (exact, then `*`). No team-level
override exists yet.

The published prices are the provider defaults. Ledger's `/v1/models` lists a
`pricing` block for each direct service model, and `syncModelServicePricing`
(`api/src/services/model-service-pricing.ts`) writes every US-dollar per-token
rate there as a `provider-default` profile. The row is keyed as the ledger
records usage: the service id as `provider`, which the worker writes as
`providerConfig.providerKey`, and the model id. A model is skipped when its
exact price is the owner's, since one active row per pattern is a partial
unique index, and a row is replaced only when its rates change, compared at the
column's precision. Both writers take the same per-organisation advisory lock.
Owners cannot create or delete a `provider-default` row: an owner's price
replaces the published one for that model, and deleting it brings the published
one back on the next refresh.

The refresh runs as the owner reading usage, prices or the token summary, when
the organisation has no published prices yet or recent model-service usage has
no price at all. `POST /api/ledger/tokens/pricing/sync` is the explicit refresh.
Each refresh also values past usage that had no estimate. Re-pricing never
touches a personal plan's or an own computer's usage (`billing_source` other
than `ledger`), which is unpriced by design, not for want of a price. An
estimate is therefore not $0.00 just because nobody typed a rate, and every
admin figure is labelled estimated.

## 5) Monthly estimation and reporting

Required rollups:
- by organization,
- by team,
- by project,
- by channel,
- by user,
- by agent,
- by provider,
- by model,
- by operation type.

Required metrics:
- input tokens,
- output tokens,
- cached input tokens,
- cached output tokens,
- cache read/write tokens where available,
- total estimated cost,
- total provider-reported cost,
- delta between reported and estimated cost,
- billing period totals and month-to-date totals.

## 6) API and control-plane contracts

All endpoint paths include the `/api/` prefix per [hosted-app-architecture.md](./hosted-app-architecture.md) section 13.

- `POST /api/ledger/tokens/events`
  - ingest one or more token usage events
- `GET /api/ledger/tokens/summary`
  - filters: `organizationId`, `projectId`, `teamId`, `channelId`, `agentId`, `actorId`, `provider`, `model`, `from`, `to`, `groupBy`
  - counts model-service tokens no price covers (`totalUnpricedTokens`, and
    `unpricedTokens` per group) as the usage read does, so Telemetry shows a
    wholly unpriced group as "No price" rather than $0.00
- `GET /api/ledger/tokens/events`
  - raw event stream with deterministic pagination
- `GET /api/ledger/tokens/pricing`
  - list active pricing profiles
- `POST /api/ledger/tokens/pricing`
  - create or update a pricing override
- `DELETE /api/ledger/tokens/pricing/{profileId}`
- `GET /api/ledger/tokens/pricing/{profileId}/audit`
  - immutable history of changes to a pricing profile (who changed, previous/new values, effective dates)
- `GET /api/ledger/tokens/monthly-estimate`
  - monthly estimate and forecast by scope
- `GET /api/ledger/usage?by=team|agent|person&period=week|month|year`
  - named usage for Usage and limits; another person's private agents are one
    nameless row, and tokens with no known price are counted
- `POST /api/ledger/tokens/pricing/sync`
  - refresh the model service's published prices and value past usage
- `POST /api/ledger/tokens/recompute-costs`
  - value past usage that has no estimate at the current prices

Suggested MCP/control actions:
- `ledger.tokens.event.ingest`
- `ledger.tokens.summary.get`
- `ledger.tokens.events.list`
- `ledger.tokens.pricing.list`
- `ledger.tokens.pricing.upsert`
- `ledger.tokens.pricing.delete`
- `ledger.tokens.pricing.audit`
- `ledger.tokens.monthly_estimate.get`

## 7) Governance and permissions

- organization owners/admins can read org-wide token and cost reports.
- team owners can read team-scoped usage and cost reports.
- pricing overrides should require organization owner or admin permissions.

> **Current enforcement:** all reporting reads — `GET /api/ledger/tokens/summary`,
> `GET /api/ledger/tokens/monthly-estimate`, and `GET /api/ledger/tokens/pricing` —
> require organization-owner permission (`requireOwner`), matching the pricing
> mutation routes. Finer-grained team-owner-scoped read access is not yet
> implemented; until it is, non-owner members cannot read ledger reports.
> Month boundaries for monthly estimates are computed in UTC, consistent with the
> budget observation. The per-project/team/channel reporting scopes are backed by
> `(organization_id, <scope>, occurred_at DESC)` indexes on `token_ledger_events`.
- reports must respect project/team/channel visibility boundaries.
- pricing overrides must be auditable:
  - who changed it,
  - previous price,
  - new price,
  - effective time.

## 8) Runtime requirements

- ledger ingestion should be best-effort but durable:
  - usage events should not be silently dropped when downstream reporting is unavailable.
- missing usage metadata must be explicit in the event record.
- translation calls and other helper-model calls should also be tracked in the same ledger.
- looped or parallel agent runs should emit separate usage events and still roll up cleanly under one task/thread.

## 9) Audit integration

Every pricing override change must emit an audit event to the audit trail (see [audit-trail-spec.md](./audit-trail-spec.md)). Audited actions:

- `pricing.created` — new pricing profile created
- `pricing.updated` — pricing profile values changed (record previous and new values)
- `pricing.deleted` — pricing profile removed

The `GET /api/ledger/tokens/pricing/{profileId}/audit` endpoint queries the audit trail filtered by `resourceType=pricing` and `resourceId={profileId}`.

## 10) Customer usage metering

Operational evaluation reconciliation appends scoped audited evidence beside a
saved evaluation; it never overwrites `token_ledger_events` or treats an
existing row as settlement. Exact per-turn Ledger correlation and terminal
provider usage, authoritative complete-set flags and exact paid actual cost are
required; token counts alone leave settlement unknown. See
evaluation usage evidence
for the immutable sidecar contract and the six historical unknowns.

The local Nessie token/connector/file ledgers above are operational telemetry;
they are not the invoice authority or a customer billing source. Ledger's
versioned raw-metering reader is restricted to UOA's dedicated billing-service
principal. Nessie has no Ledger billing-reader credential, customer metering
route, or parallel raw-metering panel. It never consumes the deprecated Ledger
schema-v4 billing response.

Nessie's builtin web search follows the same metering boundary. Agent,
delegated sub-agent, and workflow `web_search` calls use the Nessie app key
against Ledger's `/v1/serper/search`; Ledger alone injects the Serper credential
and records the raw search unit/provider cost. Every call carries signed
user/org/team/agent/run/tool-call provenance. Workflow jobs first bind the
queued actor context to the durable workflow actor and installation scope.
There is no direct `google.serper.dev` or `SERPER_API_KEY` fallback. The
corresponding Nessie `ConnectorUsageEvent` remains useful operational telemetry
but is not an invoice input and must never be rated locally. UOA queries
Ledger's strict raw contract for the signed billing period, product,
organization, and team, then produces the canonical statement below. That
statement is Nessie's only customer service/team/user usage and billing view.
Three owner-only pages are the admin surface for Nessie's local usage.
Usage and limits (`/admin/usage`) has usage by team, agent and person, and the
budgets. Advanced › Telemetry (`/admin/advanced/telemetry`) has the token,
run-outcome, file and connection breakdowns and the monthly projection.
Advanced › Model pricing (`/admin/advanced/pricing`) has the published and
owner prices. On the web, a failed deletion keeps the rule in place and
shows a single alert in the confirmation dialog. Retry there or cancel
to dismiss the alert. The customer `/admin/billing` route is labelled Credits and
billing and contains only UOA-authored credit, add-on, statement, and action
view models. Local operational calculations are never rendered beside the
customer balance or statement.

### 10.1 SSO-owned commercial billing

UOA owns customer finance. The current home and contract are defined in
[organisation billing](standards/organisation-billing.md): one organisation
bill, confirmed credits, independent funding/subscription/history sections and
one organisation LIVE/Sandbox setting. Only current UOA organisation/team
managers receive financial projections. Selected-team admission remains exact;
it never filters the organisation's money. Members may send a nonfinancial
funding request without reading a wallet or statement.

Nessie uses the organisation overview and the registered customer-lifecycle
app key. The superseded team credits and statement GET routes are removed.
Add-on reads are bound to the displayed organisation/mode/epoch/revision and
recheck current authority before publication. All money actions preserve the
original displayed opaque context; cancellation preserves the persisted intent.
Neither reads nor action refreshes invent totals, pool historical funds or
upgrade an old click. The server validates UOA's strict public schemas; the
browser never compiles them with runtime eval.

Direct-access SSO confirmation and paid runtime attribution remain separate
from the customer billing page. Their authority, revocation, credit-budget,
SMS/Voice and custody requirements are in the
[customer billing standard](standards/customer-billing.md). Organisation billing
does not widen content access or runtime grants. A compatible UOA deployment and
recorded end-to-end verification are prerequisites to consumer activation.

### 10.2 Ledger refusal during inference

UOA and Ledger remain the sole authority for commercial credits at the point an
inference call is made. Nessie does not preflight a credit balance, cache or
persist one, translate local token telemetry into credits, or call UOA's
direct-service-access confirmation seam for an agent, workflow, delegated
sub-agent, connector, or any other indirect execution. The only direct-access
confirmation remains the post-SSO-login call described above.

Every connector carries a non-success provider response as a typed HTTP status
and, when supplied, a structured provider code. A connector also stamps whether
the request was routed through Ledger. Only a Ledger-routed `402` or
`budget_exceeded` is an authoritative exhausted-credit refusal, not a
retryable provider outage and never provider prose to show a person. A direct
provider's `402` remains a provider-account billing failure. An interactive
agent run follows ordinary failed-run terminalization and posts:

> Your team has no AI credits remaining. Ask a billing manager to add credits
> or update billing in Credits and billing (`/admin/billing`), then try again.

The model-judged channel engagement router normally fails open to no action
when its own model call fails. It rethrows only this typed credit refusal, so
the worker can post the same one in-thread “request was not run” notice even
though no agent run was created. Structural @mentions and personal-assistant
DMs remain on their existing run paths. The Design Assistant sends the same
safe message over SSE. Generic provider billing or quota failures retain their
separate provider-account guidance and do not claim that the team's UOA credits
are exhausted.

UOA pins Stripe Checkout returns to Nessie's root route with exactly one
`uoa_billing=checkout_complete` or `uoa_billing=checkout_cancelled` query
parameter. The root route preserves the complete query while redirecting those
two values to `/admin/billing`. The Credits and billing page shows a neutral return notice
and explicitly refetches canonical UOA projections. A credit Checkout redirect
may also carry one opaque purchase ID; Nessie stores only that ID in the
existing user/organization/team-scoped, expiring session return record, then
asks UOA for its exact signed purchase status. Only UOA's source state, title,
and message are shown, and bounded automatic reads continue only while the
source marks the purchase as awaiting confirmation. The reference remains
available for a later explicit check, including when the first answer is
`open`, `requires_action`, or `needs_review`; a later hosted action replaces or
clears it. A read failure offers an explicit retry; URL parameters and refreshed
balances never prove payment.
Other hosted actions clear any previous purchase ID and retain the general
projection refresh. Missing, duplicate, or unknown `uoa_billing` values
follow the ordinary `/channels` landing path and do not show a notice or trigger
a billing refetch.

## 11) Cross-links

- [functionality.md](./functionality.md)
- [organization-governance-spec.md](./organization-governance-spec.md)
- [language-and-translation-spec.md](./language-and-translation-spec.md)
- [audit-trail-spec.md](./audit-trail-spec.md)
- [shared-type-contracts-spec.md](./shared-type-contracts-spec.md)
- [policy-enforcement-spec.md](./policy-enforcement-spec.md)

Billing recovery copy uses the selected interface language end to end, including
source-authored offers and payment outcomes through presentation negotiation.
Customer labels describe the action (for example, the balance below which a
top-up starts); they do not expose identity-provider acronyms or internal service
names. System copy is localized, while names authored by customers remain data.

The vendored presentation package 1.5 retains the existing credits 1.4
reconciliation capability and optional `billing_status` unchanged. Its source
commit and file checksums are pinned in the existing vendor manifest; this adds
no local reconciliation policy and changes neither seats nor storage.
The statement shows subscription status and scheduled cancellation without
internal-provider annotations. Sign-in failures reuse `Notice` on the theme's
panel surface so its danger text has the intended contrasting background.

Statement period, access and built-in usage-unit labels use the same selected
language as the source projection. Purchase-status transport failures stop
automatic checks and offer an explicit retry of the same opaque purchase.
The billing browser evaluation uses Czech and German projections generated by
the source service, including statement details and a language change on return.
