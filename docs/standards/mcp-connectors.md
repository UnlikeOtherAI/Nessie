# MCP connector management and external-agent products

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md)
so it is read when the work touches this area rather than loaded into every
session. `AGENTS.md` carries the one-line invariant and points here; **this
file is the rule**.

Native public connector publication uses the complete fixed manifest and genuine
original BOOT/tick producer; ordinary serving upserts and historical-byte
adoption are refused. Deployment approval, restart and proof tiers follow
[native public connectors](../plans/2026-09-30-team-isolation/native-public-connectors.md).

- MCP connector management logic (catalog, instances, probe, projection,
  credentials, secret store, library, discovery, OAuth) lives in
  `@nessie/mcp-manage` and is shared by the API routes and the worker's
  personal-assistant `connector_*` tools — do not fork it into either side.
  Scope rules: organisation owners and admins have identical product
  management permissions inside the original real Team. Personal catalogue
  entries, installs and credentials remain accessible only to their original
  owner; members manage their own user scope; user-scope tools auto-activate and surface only
  in runs the installing user requested — there any agent they talk to (their
  PA or a shared agent) may use them without a per-agent grant, unless a tool is
  explicitly denied; nobody else's run reaches them
  (`isMcpRegistryRowExposed` in `@nessie/mcp-manage`, which the worker and
  Check access both call). OAuth is dynamic by default (RFC 9728/8414
  discovery, RFC 7591 client registration, PKCE, pg-backed state, auto-refresh);
  static client configs remain supported. Owners/admins lock any app they can
  see against their own organisation's member self-service — their own
  organisation's entries through the entry's flag, an instance-wide one through
  a row of their own (`McpCatalogOrganizationLock`) — and only the instance
  administrator locks an instance-wide entry for every organisation (its flag).
  An app is locked for an organisation when either holds, and one helper says
  so for every gate and read (`mcp-catalog-effective-lock.ts`; install-time
  gate, endpoint-match aware; [the App Store](app-store.md)). Public connector APIs never accept or return caller-chosen
  `credentialRef` values: plaintext is submitted once to the encrypted store,
  and only server-minted `secret_*` refs are persisted. Exact environment refs
  are reserved for first-party provisioning. Non-explicit shared installs (raw
  instance creation) are on within their authorized scope unless the agent's
  policy explicitly denies a registry row. App Store and managed DeepWater
  installs mark projected rows `requiresExplicitGrant`; those require a current
  per-agent descriptor grant, and an explicit policy denial still wins. A
  descriptor change invalidates its old grant. The shared
  `mcpToolPolicyDefault` interpretation feeds both agent catalogues; their
  default label describes sparse policy, not a claim that a particular
  requester has a credential or is in scope. The worker and Check access use
  `isMcpRegistryRowExposed` for effective reachability. Agent context offers a
  bounded `tool_catalog` brief and opens paginated guides before loading
  selected exact schemas — or loads known operation ids, or a whole operation
  group that fits the schema budget, directly
  ([personal-assistant tools](personal-assistant-tools.md) → "Integration
  setup on demand"). Team, project and channel scopes are resolved from
  the live requester's membership, not the ambient PA system channel. Team
  reach is UOA's live `/org/me` answer — the one the run's disclosure viewer
  reads (`loadMcpRunScopeContext` → `resolveLiveEntitlements`), at toolset
  build and again before every dispatch — never local `TeamMember` rows, which
  wait for the person's next session rotation: read from them, a schedule
  running for someone UOA had removed from a team could still call its
  connector, and the reply was stamped `team:<id>` and withheld from that same
  person. A UOA refusal or outage reaches no connector at all; channels and
  projects are Nessie's own member rows. The selected app operation names its
  scope and credential overrides resolve for
  that selected scope. The requester’s actual team/project/channel membership
  governs use even for owners and admins; management rights do not imply
  credential use. Unattended runs without a live requester use only their
  bound channel/team/project plus organization/system installs under their
  agent grants. A result from another entitled product scope inside the same real Team
  adds its source scope to the run’s disclosure basis. Loading a schema never
  creates a grant.
  External-agent products (e.g. DeepSignal) run as a per-user DM channel with
  `Agent.executionMode = external_mcp` — turns proxy straight to the product's
  MCP endpoint with **no Nessie inference**. Load-bearing invariants: the
  system-managed, user-scoped instance resolves `DEEPSIGNAL_MCP_APP_KEY` only
  from an admitted immutable public `PLATFORM_DESCRIPTOR` with fixed-control
  provenance and the compiled `deepsignal` slug, with signing pinned to `https://api.deepsignal.live`,
  so a same-name catalog or changed origin cannot receive the key; the app key,
  the `ai.invoke` `X-UOA-Delegation`, and the fresh RS256 `X-Nessie-Context`
  are **independent** proofs carried on every call with no per-user OAuth or
  generic credential fallback; that key is distinct from every other
  secret-bearing environment credential and per-org webhook secret, verified at
  API/worker startup; pre-existing identity headers are rejected
  case-insensitively before fresh identity is attached; the signed session
  org/team must exactly match the selected team's UOA mapping (the account link
  proves only subject/status/epoch — its active org/team are non-authoritative
  last-seen metadata), DM keys include the UOA team, and legacy team-less
  channels fail closed; managed instances and their product-linked catalog
  entries reject every generic lifecycle, secret and catalog mutation.
  Generic OAuth remains available for ordinary connectors. Everything else —
  the shared `resolveInstanceMcpTransport`/`callInstanceTool` seam, the per-org
  HMAC webhook and its coalesced, budgeted rolling digest, the Signals page —
  is in [docs/external-tool-integration.md](../external-tool-integration.md)
  §2 + §5 and
  [docs/plans/2026-07-09-deepsignal-integration.md](../plans/2026-07-09-deepsignal-integration.md).

## Original Team and credential authority

Every management operation retains its independently verified original Team
and person. UOA-backed people and Team labels come from the live directory;
local membership and profile records are never an SSO serving fallback. Only
fixed, validated platform descriptors have an instance-wide audience. Private
catalogue entries and user installations have database owner predicates in
addition to exact Team RLS, including their credential-bearing descendants.

OAuth state is one-use, bounded to ten minutes, and captures the original
human session ID, scope generation, subject version, person, real Team and
instance. The public callback presents only the random state token to the fixed
AUTH broker, which independently verifies the captured source. JSON comparison
fields cannot create an admission. A historical state without that proof, a
replacement session, a changed endpoint/client, or a revoked original source
cannot exchange a code or publish a credential. Both static and dynamic flows
pin the client ID, token endpoint and encrypted client-secret reference at
start. An unattended job cannot start OAuth using a caller-projected person or
latest session; it needs an explicit fixed original-human broker contract.

The transport retains the original proof before DNS and provider effects and
after response bytes, including streamed MCP response chunks. A late provider
response cannot become a vault write, registration row or tool projection after
revocation. Probe and retirement errors stored on shared rows use fixed error
codes, never arbitrary provider error text. Dynamic client metadata is a closed
projection of declared OAuth registration fields; token material is omitted.

The shared `resolveInstanceMcpTransport` result carries its opaque original
credential use. Generic call sites retain that use through connection opening,
the provider call, response consumption and teardown. The external-conversation
driver retains its original executable context through identity signing and
final delivery. First-party environment keys require their actual immutable
descriptor and exact compiled key reference; an arbitrary environment ref or
a same-name Team catalogue is refused.

New opaque secrets initially belong to the original minting person. A Team
client secret is shared only through the fixed AUTH publication command after
the exact original Team client references it. A deliberately shared API key
requires a freshly verified owner/admin, a validated API-key catalogue contract
and the exact shared instance reference before its fixed publication command.
OAuth grants and personal-token overrides stay private. Reference prefixes are
resolver format conventions, never privacy or publication evidence.

Generic credential resolution derives its human, Team and organisation from
the original admission. Caller-projected agent, channel or project override
tuples are refused until the owning execution handler installs an immutable
context from the actual original task/run ancestry and live parent entitlement.
No service principal or management role is a waiver for personal credentials.

## Detail

Moved verbatim out of [`CLAUDE.md`](../../CLAUDE.md) → "MCP Integration".


The live API server (`api/`) exposes a **REST MCP connector-management surface** under `/api/mcp/*`. This is for managing third-party MCP connectors (register, list, approve, activate, delete) — it is not a JSON-RPC tool server.

The management core lives in the shared **`@nessie/mcp-manage`** package (catalog, instances, probe, tool projection, credentials, OAuth, encrypted secret store, SSRF wrapper) so the API routes and the worker's personal-assistant tools share one implementation — the sharing, scope, credential-ref, locking, and context-safe-toolset rules are in `AGENTS.md` (the MCP connector management bullet). On top of it:

- **Library + discovery**: `GET /api/mcp/library` (curated remotes + live registry search, HTTP/SSE only), `POST /api/mcp/discover`, `POST /api/mcp/library/import`; people add a custom app from `/admin/apps`.
- **Personal-assistant connector tools** (PA-only builtins): `connector_list`, `connector_library_search`, `connector_discover`, `connector_install`, `connector_authorize`, `connector_test`, `connector_uninstall` — conversational setup from a service name or URL. Credentials enter through the existing masked `card_post` secret block with a `connector_credential` destination, or Apps settings (`POST /api/mcp/instances/:id/secret`). The legacy `connector_set_secret` model tool is removed: keys must never pass through chat or model tool arguments. Both secure forms use `storeInstanceSecret`; the PA tests the instance after submission.
- **Dynamic OAuth** (MCP authorization spec): `{ method: "oauth2" }` with no static client triggers metadata discovery (RFC 9728/8414), Dynamic Client Registration (RFC 7591, one client per organisation × real Team × issuer in `mcp_oauth_clients`), authorization-code + PKCE S256 + RFC 8707 `resource`, pg-backed one-shot state (`mcp_oauth_states`), per-user token placement, and automatic refresh at probe/dispatch. Notion/Linear/Sentry/Atlassian/Asana are curated OAuth entries — users just sign in. Set `NESSIE_API_PUBLIC_URL` in prod so the worker can mint callback URLs.
- **Scoped sharing**: scope rules per above; shared-scope installs keep the `pending_review` tool gate (user-scope auto-activate). See [docs/external-tool-integration.md](../external-tool-integration.md) §2.
- **DeepCRM endpoint**: Clients uses a separately operated DeepCRM service. `NESSIE_DEEPCRM_MCP_URL` selects one trusted instance-level HTTPS `/mcp` endpoint (hosted default `https://api.deepcrm.live/mcp`) for catalog seed, team authority validation, human provider calls and agents' tool calls. It is not a per-request or per-team URL.
  Human provider calls have no per-person connection: `@nessie/runtime` `deepcrm-mcp-identity` sends `DEEPCRM_MCP_APP_KEY` as the bearer, a five-minute `ai.invoke` delegation UOA mints from the reader's current session for the authority's exact UOA team, and an `X-Nessie-Context` attesting `actor: "human"` (no agent, run or tool-call ids) bound to the delegation `jti`, the tool name and DeepCRM's canonical-JSON `args_sha256`. Saving DeepCRM as a team's CRM runs the first call as the saving admin, which provisions the DeepCRM tenant and applies the `standard_crm` template when the chosen object is one of its types. Without the app key, DeepCRM answers `UNAVAILABLE` and the page says it is not set up. The catalog entry is bearer-authenticated and product-managed (`deep-crm` in `MANAGED_PRODUCT_SLUGS`), so every generic instance, secret and lifecycle mutation refuses it (`MCP_INSTANCE_MANAGED_BY_INTEGRATION`); the complete native public-connector producer fixes its exact endpoint and `statelessMcp` bytes under private offline deployment approval and an original BOOT/tick. It never adopts a historical occupant or rewrites it by name; see [native publication](../plans/2026-09-30-team-isolation/native-public-connectors.md). No DeepCRM instance holds a per-person credential. Callback credential promotion and all probe capture/settlement paths serialize on the instance row. A probe captures the instance, catalog, and opaque credential reference in one short transaction, performs network I/O outside the lock, and writes either success or failure only if that binding still matches. OAuth callbacks additionally check the starting endpoint and credential reference before secret resolution, so a mixed snapshot cannot send an old token to the new endpoint. Dynamic client registration remains keyed by organisation, original real Team and issuer: a changed issuer gets a new client, while that same Team and issuer may reuse its client for a new resource. The existing MCP SSRF checks still reject local and private destinations; see [egress](egress.md) and [deployment configuration](../deployment/configuration.md).
  Agents use the same endpoint as tools: choosing DeepCRM as a team's CRM projects DeepCRM's own `tools/list` onto a managed team instance whose rows carry DeepCRM's `_meta` group and access class, granted per tool or per group through the one explicit-grant writer. Every agent call signs as the one person the run acts for (`agentToolCallHeaders`, the agent's run provenance, no `actor` claim), and an `input_required` answer becomes a `deepcrm.tool.continue` approval card whose worker continuation signer must still match the actual original executable source and private entitlement. A saved presser identity is attribution only and cannot replace the admitted person or original session; the rule in full is [DeepCRM](deepcrm.md).
- **Admin locking**: `/lock`, `/unlock` on a catalog entry take `{ scope?: 'instance' | 'organization' }` — `organization` is the caller's organisation's own lock (an own entry's flag, or a `McpCatalogOrganizationLock` row on an instance-wide entry, written or removed by its owners/admins), `instance` the flag on an instance-wide entry (the instance administrator only); absent, the widest the caller holds, and a scope the caller does not hold is refused, never narrowed (`catalogLockScopes`, `setCatalogEntryLocked`). An app is locked for an organisation when the flag is set or that organisation has a row; `catalogLockedForOrganizationWhere`, `catalogOpenForOrganizationWhere` and `loadCatalogLocks` (`mcp-catalog-effective-lock.ts`) are the only places that decide it — the install and endpoint re-registration gate (`findApplicableLock`), the store's list, app page and `GET /api/apps?locked=true`, the assistant's and the API's app-connection offers, `connector_library_search`, and the `/api/mcp/catalog` responses' `locked`/`lockScope` all read them, and one organisation's row never locks an app for another. The app page's Manage tab says which lock holds an app and offers the caller's own (`AppDetailRecord.locks`, `lockScopes`, `canLock`); Company connections lists every locked app. Install-time gate only — existing instances keep working.
- **External-agent products** (e.g. DeepSignal): a first-party product surfaced as a per-user DM channel whose bound agent has `executionMode = external_mcp` — turns proxy straight to the product's MCP endpoint with **no Nessie inference**, reply + cards rendered verbatim. The identity/key/tenancy invariants (the `DEEPSIGNAL_MCP_APP_KEY` `dsk_` bearer pinned to the canonical catalog and `https://api.deepsignal.live`, delegation + signed `X-Nessie-Context` on every call, startup key-distinctness checks, team-mapping rechecks, managed-instance protections) are in `AGENTS.md`. Surface facts: the global catalog is integration-owned, absent from the generic library, and immutable through generic catalog controls; the private DM key is `extagent:deepsignal:${orgId}:${userId}:${uoaTeamId}`, so switching teams creates a distinct thread and legacy team-less channels fail closed. History hydration: `POST /api/channels/:id/external-sync` (idempotent on `metadata.external.turnId`). Insight webhook: `POST /api/integrations/deepsignal/events` (per-org HMAC secret via `PUT /api/integrations/products/:slug/webhook-secret`, stored encrypted) — it verifies, resolves the payload's enabled team, and **enqueues `deepsignal.insight.fanout`** rather than fanning out inline, so the per-recipient work is not on the request path ([docs/standards/horizontal-scaling/overview.md](horizontal-scaling/overview.md) § 3); the delivery is **delivery-shaped, not one-card-per-event**: insights coalesce into a single rolling "You have N new signals" digest message per user, updated in place within `NESSIE_SIGNAL_DIGEST_WINDOW_MS` (default ~1h; per-insight ids retained for idempotency + counts-by-kind), and fresh proactive digests are budgeted per user per rolling window (`NESSIE_SIGNAL_BUDGET_MAX` default 6 / `NESSIE_SIGNAL_BUDGET_WINDOW_MS` default 24h — sane heuristics, not law); over budget an insight is still recorded on the digest but the channel interruption (realtime `message.new`) is suppressed. The **Signals** page (triaged Overview/Inbox): `GET /api/integrations/products/deepsignal/signals?include=active|all` + `POST …/signals/:insightId/act` (done|snooze|mute|reopen) over the user's user-scoped instance via the shared `resolveUserScopedProductTransport`/`callInstanceTool` seam, fail-closed to `{ status: 'needs_setup' }` when not linked. See [docs/plans/2026-07-09-deepsignal-integration.md](../plans/2026-07-09-deepsignal-integration.md), [docs/plans/2026-07-10-deep-integration-surface-registry.md](../plans/2026-07-10-deep-integration-surface-registry.md) + [docs/external-tool-integration.md](../external-tool-integration.md) §2.

- **DeepWater as an agent tool** — an owner-or-admin `team-enablement` toggle
  provisions a **team-scoped, tool-projecting** `McpServerInstance` from the
  `deep-water` catalog entry and projects the manifest's Ledger tools (the
  brief-first contract, manifest 0.3.0: the four `research_scope_*` tools plus
  `research_status` / `research_report` / `research_cancel` /
  `research_list`, pinned to Ledger's `tools/list`, never `research_start`;
  an owner's next enable upgrades a team still on the launcher contract in
  place) as active `mcp_research_*` tools, **always routed through Ledger**:
  `LEDGER_DEEPWATER_MCP_URL` (hosted
  `https://ledger.unlikeotherai.com/v1/mcp/deepwater`) with `LEDGER_PROXY_TOKEN`
  — Nessie's one deployment-wide, product-bound app API key, never a per-user
  credential or webhook secret. Enable fails loudly
  (`LEDGER_DEEPWATER_MCP_URL_UNSET`,
  `LEDGER_DEEPWATER_CATALOG_UNAVAILABLE`) rather than persisting a dead
  toggle. Everything else — default OFF with explicit per-agent
  `requiresExplicitGrant` grants, the manifest-derived bundle and
  `/api/integrations/products/deep-water/agent-access`, research readiness
  (team switch, brief-contract connector, Ledger configuration and the
  person's linked UOA identity — never the Personal Assistant's grants), the
  person's brief API and the worker that carries its actions out, the run
  binder that claims an agent's brief before its `research_scope_start`
  leaves, the one stable `tool_call_id` per logical call, the shared agent's
  private-conversation boundary, the no-cost/no-currency rule, identity
  headers, the managed-instance lifecycle
  (`MCP_INSTANCE_MANAGED_BY_INTEGRATION`, `LEDGER_DEEPWATER_ACTIVE_RUNS` and the
  run it names for an owner's Cancel), and the legacy launcher handoff that
  governs only launcher runs until phase E — is stated **in full** in
  [docs/standards/deepwater.md](deepwater.md); read it before
  touching any of this.
  `deep_water_run_update` is **not** PA-only: any granted agent may write back
  a launcher run's durable record (same team + thread); it refuses every
  research brief, whose status Ledger owns. Also:
  [docs/external-tool-integration.md](../external-tool-integration.md).

- **DeepWater results come back on their own; Ledger never pushes.** Nothing
  reaches Nessie from Ledger unasked. DeepWater pushes each research's
  progress, settled turns and outcome straight to Nessie's signed receiver;
  progress streams to the card, and a turn or an outcome triggers the read the
  worker's `deep-water-watch` sweep would make — that sweep reads every open
  brief and research through Ledger over the run's own team connector, as
  cost-free control-plane calls signed as the requester with their captured
  UOA identity (5 s while a planner turn or action is in flight, 30 s while
  research runs, then backing off; never faster than 60 s while DeepWater's
  events are arriving), and is the backstop when the push is off. A finished research is
  delivered exactly once to the conversation it came from, under its research
  card: its `report.md` and `sources.csv` stored as retained run output, the
  report imported into Documents, then a result reply that alerts the person
  who asked, or one run that wakes the agent that asked. A changed sign-in
  blocks the run until the requester acts again instead of being retried. The
  rules are in [docs/standards/deepwater.md](deepwater.md) → "Research briefs —
  the watch, delivery and wakes".

Customer tariffs, statements, credits, top-ups, subscriptions, adjustments,
and Stripe lifecycle stay in UOA; Nessie renders UOA-authored display models
only and stores no commercial state. `/admin/billing` is the customer Credits
and billing surface; Nessie's administrative local token/pricing/estimate/projection/
connector/file/budget telemetry is isolated on Usage and limits (`/admin/usage`)
and, under Advanced, Telemetry and Model pricing, and the two never render
together. The full contract — `UOA_BILLING_APP_KEY_NESSIE` + the
45-second actor assertion, the vendored
`@unlikeotherai/billing-statement-protocol` package with its SHA-256 lint
gate, frozen-action relaying, Statement V2, the billing-manager vs member
projections, and the login-time direct-access confirmation — is stated in
full in [docs/standards/customer-billing.md](customer-billing.md);
never restate or fork any of it locally.

Builtin `web_search` is also Ledger-only
(`${LEDGER_PUBLIC_URL}/v1/serper/search` with `LEDGER_PROXY_TOKEN` + signed
identity); direct `google.serper.dev` calls and `SERPER_API_KEY` fallbacks are
forbidden — full rule in `AGENTS.md`.

Outbound egress to any caller-, operator- or model-supplied address goes
through `@nessie/runtime` `safeFetch` (or `pinnedFetch` where the caller
handles redirects itself), never `assertSafeUrl` + plain `fetch` — full rule,
caller list, and the DNS-rebinding rationale in
[docs/standards/egress.md](egress.md); see also
[docs/security-audit-2026-06.md](../security-audit-2026-06.md). User-authored
MCP connectors are HTTP/SSE remote endpoints only (no stdio), and deep.agent
crawl scanning stays behind the MCP connector path — both rules in `AGENTS.md`.

> **Legacy JSON-RPC MCP server removed.** The old `GET /mcp` / `POST /mcp`
> JSON-RPC server lived only in the legacy `src/` tree, which is being
> deleted. There is no JSON-RPC `/mcp` endpoint on the live `api/` server.

See [docs/functionality.md](../functionality.md) for the authoritative API surface description. Section §7 describes the removed legacy MCP server for historical reference.

Instance create/delete (`mcp.instance.created`/`mcp.instance.deleted`) and
credential write/delete (`mcp.credential.written`/`mcp.credential.deleted`,
`api/src/routes/mcp/instances.ts` and `credentials.ts`) are all audited —
metadata records where a credential landed and who it was attached to (auth
method, placement, principal), never the credential or its vault ref.

Tool-grant reads are tenant-scoped through the grant's own relation, not the
tool row it points at: `attachGrantsToRegistryEntries`
(`api/src/routes/mcp/tools.ts`) matches a grant by `agent.organizationId` when
it names an agent, falling back to the tool's own `organizationId` only for a
role-scoped grant (`agentId: null`) — a grant naming another organisation's
agent is invisible even when the tool row itself is in scope.
