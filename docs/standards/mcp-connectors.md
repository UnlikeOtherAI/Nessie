# MCP connector management and external-agent products

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md)
so it is read when the work touches this area rather than loaded into every
session. `AGENTS.md` carries the one-line invariant and points here; **this
file is the rule**.

Platform catalogue content editing uses the existing Apps detail's Edit dialog,
not a second administration catalogue. Its API rechecks live platform-superuser
authority and only reaches public instance-global user-managed rows. Credential
and transport fields never enter the member-safe presenter or the curation form.
Explicit checks can capture public unauthenticated advertised metadata; ordinary
account discovery can invalidate global evidence but never copy personalized
metadata into it. Missing prompt templates or discovery coverage cannot earn a
checked badge. See [the App Store](app-store.md) and
[app curation verification](../testing/app-curation.md).
The explicit reviewer uses bounded complete metadata discovery through the
existing MCP connection and egress guards. It covers all tools, resources,
resource templates and prompt listing pages under one deadline and size budget.
Repeated cursors, duplicate identifiers, inconsistent counts or any missing
listing leave coverage incomplete. It never reads a resource's contents or
invokes a prompt. A canonical opaque configuration fingerprint binds evidence
to every configuration value without storing credential contents in snapshots.
Every candidate save rejects structurally detected credential material before
persisting evidence, including saves that do not request a model check.

- MCP connector management logic (catalog, instances, probe, projection,
  credentials, secret store, library, discovery, OAuth) lives in
  `@nessie/mcp-manage` and is shared by the API routes and the worker's
  personal-assistant `connector_*` tools — do not fork it into either side.
  Custom-app HTTP/SSE correction follows the same owner/admin catalogue gate,
  keeps the existing endpoint and headers server-side, and rechecks the
  resulting URL with the shared SSRF guard; see [the App Store](app-store.md).
  Scope rules: owners manage all install scopes, admins the shared scopes,
  members their own user scope; user-scope tools auto-activate and surface only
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
  group, directly, making room by releasing the least recently used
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
  agent grants. A cross-scope result
  adds its source scope to the run’s disclosure basis. A shared agent with
  private context may call a personal credential only when every private source
  was authored by that credential’s owner; current account, scope and tool
  authority are rechecked before dispatch. Shared credentials retain the
  private-context refusal, including tools labelled read-only.
  The credential resolver also pins the admitted instance scope on its own
  fresh read: a scope change between registry and credential reads is refused,
  so a shared default cannot inherit an earlier personal-destination label.
  Loading a schema never creates a grant. The focused worker gate is `test:app-recovery` through
  Turbo with `DATABASE_URL` exported; it includes personal destination changes,
  source-author refusals and the existing managed DeepWater private boundary.
  Run setup supplies the channel's owning team, including system homes. Live
  requester memberships are intersected with that team; project and channel
  memberships use the canonical owning-team predicates. Being a member of
  several teams never exposes a sibling team's connector in this run. A
  person's user-scoped connection still follows its requester as before.
  Unattended runs prove the bound room and ambient bound project belong to the
  run's owning team before admitting either scope; a mismatched room admits
  no team, project or channel connector. An ambient sibling project is never
  treated as configured authority.
  External-agent products (e.g. DeepSignal) run as a per-user DM channel with
  `Agent.executionMode = external_mcp` — turns proxy straight to the product's
  MCP endpoint with **no Nessie inference**. Load-bearing invariants: the
  system-managed, user-scoped instance resolves `DEEPSIGNAL_MCP_APP_KEY` only
  from the canonical public catalog linked from the `deepsignal`
  integrated-product row, with signing pinned to `https://api.deepsignal.live`,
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
  A self-hosted operator can explicitly leave DeepSignal disconnected on
  the API and worker with `NESSIE_DEEPSIGNAL_MCP_ENABLED=false` and no
  DeepSignal app key. In that case no identity service is created and
  DeepSignal chat and history calls fail before dispatch. The default
  startup checks remain in force for all enabled installations.
  Generic OAuth remains available for ordinary connectors. Everything else —
  the shared `resolveInstanceMcpTransport`/`callInstanceTool` seam, the per-org
  HMAC webhook and its coalesced, budgeted rolling digest, the Signals page —
  is in [docs/external-tool-integration.md](../external-tool-integration.md)
  §2 + §5 and
  [docs/plans/2026-07-09-deepsignal-integration.md](../plans/2026-07-09-deepsignal-integration.md).

## Detail

Moved verbatim out of the former `AGENTS.md` → "MCP Integration".


The live API server (`api/`) exposes a **REST MCP connector-management surface** under `/api/v1/integrations/mcp/*`. This is for managing third-party MCP connectors (register, list, approve, activate, delete) — it is not a JSON-RPC tool server.

The management core lives in the shared **`@nessie/mcp-manage`** package (catalog, instances, probe, tool projection, credentials, OAuth, encrypted secret store, SSRF wrapper) so the API routes and the worker's personal-assistant tools share one implementation — the sharing, scope, credential-ref, locking, and context-safe-toolset rules are in `AGENTS.md` (the MCP connector management bullet). On top of it:

- **Library + discovery**: `GET /api/v1/integrations/mcp/library` (curated remotes + live registry search, HTTP/SSE only), `POST /api/v1/integrations/mcp/discover`, `POST /api/v1/integrations/mcp/library/import`; people add a custom app from `/admin/apps`.
- **Personal-assistant connector tools** (PA-only builtins): `connector_list`, `connector_library_search`, `connector_discover`, `connector_install`, `connector_authorize`, `connector_test`, `connector_uninstall` — conversational setup from a service name or URL. Credentials enter through the existing masked `card_post` secret block with a `connector_credential` destination, or Apps settings (`POST /api/v1/integrations/mcp/instances/:id/secret`). The legacy `connector_set_secret` model tool is removed: keys must never pass through chat or model tool arguments. Both secure forms use `storeInstanceSecret`; the PA tests the instance after submission.
- **Dynamic OAuth** (MCP authorization spec): `{ method: "oauth2" }` with no static client triggers metadata discovery (RFC 9728/8414), Dynamic Client Registration (RFC 7591, one public client per org × issuer in `mcp_oauth_clients`), authorization-code + PKCE S256 + RFC 8707 `resource`, pg-backed one-shot state (`mcp_oauth_states`), per-user token placement, and automatic refresh at probe/dispatch. Notion/Linear/Sentry/Atlassian/Asana are curated OAuth entries — users just sign in. Set `NESSIE_API_PUBLIC_URL` in prod so the worker can mint callback URLs.
- **Scoped sharing**: scope rules per above; shared-scope installs keep the `pending_review` tool gate (user-scope auto-activate). See [docs/external-tool-integration.md](../external-tool-integration.md) §2.
- **DeepCRM endpoint**: Clients uses a separately operated DeepCRM service. `NESSIE_DEEPCRM_MCP_URL` selects one trusted instance-level HTTPS `/mcp` endpoint (hosted default `https://api.deepcrm.live/mcp`) for its manifest row (written by `sync:apps`), team authority validation, human provider calls and agents' tool calls. It is not a per-request or per-team URL.
  Human provider calls have no per-person connection: `@nessie/runtime` `deepcrm-mcp-identity` sends `DEEPCRM_MCP_APP_KEY` as the bearer, a five-minute `ai.invoke` delegation UOA mints from the reader's current session for the authority's exact UOA team, and an `X-Nessie-Context` attesting `actor: "human"` (no agent, run or tool-call ids) bound to the delegation `jti`, the tool name and DeepCRM's canonical-JSON `args_sha256`. Saving DeepCRM as a team's CRM runs the first call as the saving admin, which provisions the DeepCRM tenant and applies the `standard_crm` template when the chosen object is one of its types. Without the app key, DeepCRM answers `UNAVAILABLE` and the page says it is not set up. The catalog entry is bearer-authenticated and product-managed (`deep-crm` in `MANAGED_PRODUCT_SLUGS`), so every generic instance, secret and lifecycle mutation refuses it (`MCP_INSTANCE_MANAGED_BY_INTEGRATION`); the next `sync:apps` after the address changes rewrites its endpoint and `statelessMcp` flag and touches no instance, since no DeepCRM instance holds a per-person credential. Callback credential promotion and all probe capture/settlement paths serialize on the instance row. A probe captures the instance, catalog, and opaque credential reference in one short transaction, performs network I/O outside the lock, and writes either success or failure only if that binding still matches. OAuth callbacks additionally check the starting endpoint and credential reference before secret resolution, so a mixed snapshot cannot send an old token to the new endpoint. Dynamic client registration remains keyed by organization and issuer: a changed issuer gets a new client, while the same issuer may reuse its client for a new resource. The existing MCP SSRF checks still reject local and private destinations; see [egress](egress.md) and [deployment configuration](../deployment/configuration.md).
  Agents use the same endpoint as tools: choosing DeepCRM as a team's CRM projects DeepCRM's own `tools/list` onto a managed team instance whose rows carry DeepCRM's `_meta` group and access class, granted per tool or per group through the one explicit-grant writer. Every agent call signs as the one person the run acts for (`agentToolCallHeaders`, the agent's run provenance, no `actor` claim), and an `input_required` answer becomes a `deepcrm.tool.continue` approval card whose continuation is signed as the presser; the rule in full is [DeepCRM](deepcrm.md).
- **First-party connectors**: a catalogue app whose tools are Nessie's own code, dispatched in-process — Xero ([its contract](xero.md)), Odoo, Google Analytics and Stripe API ([their forms and provider calls](official-data-connectors.md)), and every API app, whose `api` provider serves a reviewed definition from Nessie's app manifest (`packages/nessie-apps`, [API apps](api-apps.md)). Its entry's `defaultTransportConfig` is `{ transport: 'first_party', provider }`, plus `definition` (the slug) and `app` (the parsed definition) for `api` (`McpFirstPartyTransportConfigSchema`, read only through `firstPartySourceOf`), and only Nessie's deploy-time manifest sync (`syncNessieApps`) writes it: `assertUserAuthoredMcpTransportSafe` refuses the arm on every person-authored catalogue entry or instance (`MCP_FIRST_PARTY_RESERVED`), and `createInstance` refuses any transport override on a first-party entry's connection, so its connector transport cannot be redirected and "first-party" (`firstPartyProviderOf`) is a fact about Nessie's code rather than a claim a connector makes. **Nothing is dialled:** every dialling path — `assertMcpTransportSafe` (`MCP_FIRST_PARTY_NOT_DIALLED`), `transportToConnectionSpec`, the worker's `runMcpTool` — refuses the arm, `applyAuthSecretToTransport` puts no credential in a header, and signed request identity is unavailable for it. Probe, capability discovery and dispatch branch on it instead: the tools are the provider's manifest, projected through `projectMcpToolDescriptors` (`projectFirstPartyTools`) with each tool's class (`read`, `draft`, or `write`, which always asks the person) on `metadata.firstParty` and an explicit-grant marker; `testInstance` resolves the credential exactly as any probe does and calls the provider's organisation read in-process; capability discovery reads the manifest; and the worker's toolset admits a first-party row as any connector's and runs its provider's handler in-process (`worker/src/run/mcp-first-party.ts`), so usage recording, the fresh-grant recheck before each call and the 401 recovery are unchanged. Xero’s chosen organisation lives on `McpServerInstance.transportConfig.tenant` (`writeFirstPartyTenant` / `readFirstPartyTenant`). Odoo seals its checked HTTPS destination and optional database with each API key; Google Analytics discovers properties using the connected Google account. Cloud-side stdio stays disabled exactly as before: the first-party arm runs no process and opens no connection.
- **Built-in apps**: a catalogue row that lists one of Nessie's own connectors (Gmail, Google Calendar, Google Meet, Outlook Mail; [the App Store standard](app-store.md)). Its `defaultTransportConfig` is `{ transport: 'builtin', integration }` (`McpBuiltinTransportConfigSchema`), where `integration` names the Integrations page that connects it. Like the first-party arm, only Nessie's manifest sync writes it: `assertUserAuthoredMcpTransportSafe` refuses it on every person-authored entry or instance (`MCP_BUILTIN_RESERVED`). Unlike it, there is nothing to run: every dialling path refuses it (`MCP_BUILTIN_NOT_DIALLED`, `transportToConnectionSpec`, the worker's `runMcpTool`), no credential is applied and no request identity is signed, `createInstance` refuses a built-in entry (`MCP_INSTANCE_BUILTIN_APP`, 409) and `connectApp` refuses it (`BUILTIN_APP`, 409), so no probe ever reaches one. `builtinIntegrationOf` reads the page from the entry.
- **Remotes at the customer's own address**: a vendor MCP server that lives at each customer's own address (a ServiceNow instance, a Dataverse environment, a Snowflake account, a Databricks workspace, a self-hosted n8n, Zoho CRM's generated server). The owned catalogue publishes the remote's `url` as an address template with `connectionFields` (`OwnedCatalogRemoteSchema`); the row keeps them as `defaultTransportConfig: { transport, addressTemplate, connectionFields }` (`McpRemoteAddressConfigSchema`, read through `connectionFieldSetOfTransport`) and has no `url`, so nothing can dial the template itself. The fields use the shared connection-field contract (`packages/schemas/src/connection-fields.ts`): every placeholder is a declared, required field and every field is used (`remoteAddressTemplateIssue`); a `subdomain` fills only the first host label before at least two literal labels; `host`, `server_url` and `mcp_url` fill only the whole host, origin or address; `company_id`, `server_name`, `database_name` and `schema_name` fill only one whole path segment and refuse `/`, `%`, `?`, `#`, spaces and a leading dot. `remote-address.ts` in `@nessie/mcp-manage` is the only place an address is made from values or a credential matched to one:
  - `createInstance` builds a templated row's connection transport from the person's values (`connectionFields`), checks the filled address with `assertMcpUrlSafe` and refuses a supplied `transportConfig`, so the generic instance route cannot point such a connection anywhere. Connect (`POST /api/v1/integrations/apps/:slug/connect` without `connectionId`) creates a new connection at the filled address even when another connection already exists at that scope (allowing multiple tenant/instance addresses in the same scope). When continuing an existing `connectionId`, or submitting credentials via `storeInstanceSecret` / `storeOwnOAuthClient`, the supplied values must fill the exact address that connection already holds, otherwise `CONNECTION_FIELDS_INVALID` with issue code `different`. Nothing in this flow changes an existing connection's address; to replace an address on an existing row, remove the old connection or connect another account alongside it.
  - Every credential is sealed with the values its person typed, whoever enters it and wherever it is placed: `storeInstanceSecret` requires values that fill the connection's address, and a dynamic OAuth start (`dynamicOAuthConnectionFields`) admits the attempt's values, or those the current credential was sealed with, against the same address, then binds them to the state record beside `transportUrl` so the callback seals the token with them. `credentialForRemoteAddress`, called by `buildAuthorizedTransport` and `resolveProbeTransport`, opens the sealed secret only when its values fill the transport's exact address; any other address refuses the call (`MCP_INSTANCE_TRANSPORT_CONFIG_INVALID`). One person's address is never used with another person's credential, including on a shared team connection.
  - Where the vendor's domain is fixed (`*.service-now.com`), the field fills one label inside it. Where it is not (Dataverse environment hosts, Snowflake account hosts, Databricks workspaces, a self-hosted n8n, a Zoho address), the field fills the whole host or address; the catalogue entry's anchored `pattern` may pin a vendor domain (`\.crm[0-9]*\.dynamics\.com$`), and a self-hosted service has none to pin. That is safe because the address still passes the SSRF guard when it is admitted and on every call, the person is connecting their own system, and the credential they enter is sealed with that address and sent nowhere else.
  - An OAuth remote may name its sign-in addresses (`auth.authorizationUrl`, `auth.tokenUrl` on the owned-catalogue remote, both or neither) for a vendor with no discovery metadata. With connection fields they are templates of the same fields, checked by `addressTemplateIssue` (ServiceNow's `https://{instance}.service-now.com/oauth_auth.do`); the row's `authConfig` becomes a static entry with `clientSource: 'operator_or_instance'`, filled per connection like an API app's.
  - Apps and the card are told to ask for these fields before connecting, whatever the sign-in (`AppSummaryRecord.fieldsBeforeConnect`, `AppSetupCardCandidate.fieldsBeforeConnect`), with the one `ConnectionFieldInputs` form; a key form after it shows the same values filled. `app_search` returns the row like any other.
- **A person's own sign-in client**: a vendor that registers no client for Nessie by itself (no RFC 7591 registration, no client metadata document, no operator client for that issuer) answers connect with `needs_client`, and the person enters the app they registered at the vendor: its client id and secret, under the app's connection fields. The chat card and the Apps connect dialog render the one `AppOwnClientForm` (`admin/src/components/features/apps/`), with the redirect URI to register (`redirectUri` on the `needs_client` answer); the card posts to `POST /api/v1/integrations/agent-app-connection-requests/:id/client` and the dialog to `POST /api/v1/integrations/app-connections/:id/client`, and both store through `storeOwnOAuthClient` (`packages/mcp-manage/src/own-oauth-client.ts`), which refuses any connection that is not the person's own (`CONNECT_FORBIDDEN`), seals the client with the values it was made for (for a remote at the customer's own address, values that fill exactly the connection's address, else `different`), and keeps the reference on the connection's own transport (`oauthClientRef`). Saving starts the sign-in. A static entry (catalogue sign-in addresses, `clientSource: 'operator_or_instance'`) uses it through `resolveStaticOAuthDestination`; a dynamic one passes it to the client strategy as the pre-registered client (`ownClientForSignIn`). Either way the client is used only with exactly the values it was sealed with, and a different instance's values ask for a client again.
- **A service account's sign-in** (`grant: 'client_credentials'` on an OAuth `authConfig` with a `tokenUrl`, from an owned-catalogue remote): no browser sign-in. Connect asks for the account through the same own-client form (`needs_client` with `serviceAccount: true`, no redirect URI), then `connectWithClientCredentials` (`packages/mcp-manage/src/client-credentials.ts`) requests the token server-side with HTTP Basic client authentication over the pinned fetch, stores it with the client, `grant` and `scope` on the person's own connection, and the connection is probed like any other. The vault (`mcp-oauth-secret-store.ts`) renews an expired service-account token with the same grant instead of a refresh token. `startOAuth` refuses such an entry, so no browser flow can start for it. A catalogue scope may name the remote's connection fields (`fillSignInScopes`), filled per connection under the address rules, so an Entra resource scope can be the person's own Dataverse environment; `resourceIndicator: false` keeps RFC 8707 `resource` away from servers that refuse it.
- **Admin locking**: `/lock`, `/unlock` on a catalog entry take `{ scope?: 'instance' | 'organization' }` — `organization` is the caller's organisation's own lock (an own entry's flag, or a `McpCatalogOrganizationLock` row on an instance-wide entry, written or removed by its owners/admins), `instance` the flag on an instance-wide entry (the instance administrator only); absent, the widest the caller holds, and a scope the caller does not hold is refused, never narrowed (`catalogLockScopes`, `setCatalogEntryLocked`). An app is locked for an organisation when the flag is set or that organisation has a row; `catalogLockedForOrganizationWhere`, `catalogOpenForOrganizationWhere` and `loadCatalogLocks` (`mcp-catalog-effective-lock.ts`) are the only places that decide it — the install and endpoint re-registration gate (`findApplicableLock`), the store's list, app page and `GET /api/v1/integrations/apps?locked=true`, the assistant's and the API's app-connection offers, `connector_library_search`, and the `/api/v1/integrations/mcp/catalog` responses' `locked`/`lockScope` all read them, and one organisation's row never locks an app for another. The app page's Manage tab says which lock holds an app and offers the caller's own (`AppDetailRecord.locks`, `lockScopes`, `canLock`); Company connections lists every locked app. Install-time gate only — existing instances keep working.
- **External-agent products** (e.g. DeepSignal): a first-party product surfaced as a per-user DM channel whose bound agent has `executionMode = external_mcp` — turns proxy straight to the product's MCP endpoint with **no Nessie inference**, reply + cards rendered verbatim. The identity/key/tenancy invariants (the `DEEPSIGNAL_MCP_APP_KEY` `dsk_` bearer pinned to the canonical catalog and `https://api.deepsignal.live`, delegation + signed `X-Nessie-Context` on every call, startup key-distinctness checks, team-mapping rechecks, managed-instance protections) are in `AGENTS.md`. Surface facts: the global catalog is integration-owned, absent from the generic library, and immutable through generic catalog controls; the private DM key is `extagent:deepsignal:${orgId}:${userId}:${uoaTeamId}`, so switching teams creates a distinct thread and legacy team-less channels fail closed. History hydration: `POST /api/v1/integrations/channels/:id/external-sync` (idempotent on `metadata.external.turnId`). Insight webhook: `POST /api/integrations/deepsignal/events` (per-org HMAC secret via `PUT /api/v1/integrations/products/:slug/webhook-secret`, stored encrypted) — it verifies, resolves the payload's enabled team, and **enqueues `deepsignal.insight.fanout`** rather than fanning out inline, so the per-recipient work is not on the request path ([docs/standards/horizontal-scaling/overview.md](horizontal-scaling/overview.md) § 3); the delivery is **delivery-shaped, not one-card-per-event**: insights coalesce into a single rolling "You have N new signals" digest message per user, updated in place within `NESSIE_SIGNAL_DIGEST_WINDOW_MS` (default ~1h; per-insight ids retained for idempotency + counts-by-kind), and fresh proactive digests are budgeted per user per rolling window (`NESSIE_SIGNAL_BUDGET_MAX` default 6 / `NESSIE_SIGNAL_BUDGET_WINDOW_MS` default 24h — sane heuristics, not law); over budget an insight is still recorded on the digest but the channel interruption (realtime `message.new`) is suppressed. The **Signals** page (triaged Overview/Inbox): `GET /api/v1/integrations/products/deepsignal/signals?include=active|all` + `POST …/signals/:insightId/act` (done|snooze|mute|reopen) over the user's user-scoped instance via the shared `resolveUserScopedProductTransport`/`callInstanceTool` seam, fail-closed to `{ status: 'needs_setup' }` when not linked. See [docs/plans/2026-07-09-deepsignal-integration.md](../plans/2026-07-09-deepsignal-integration.md), [docs/plans/2026-07-10-deep-integration-surface-registry.md](../plans/2026-07-10-deep-integration-surface-registry.md) + [docs/external-tool-integration.md](../external-tool-integration.md) §2.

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
  `/api/v1/integrations/products/deep-water/agent-access`, research readiness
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
MCP connectors are HTTP/SSE remote endpoints only (no stdio, and never the
first-party transport, which is Nessie's own; the stdio rule is in `AGENTS.md`).

deep.agent crawl web scanning is an MCP connector template: install a
Nessie-reachable SSE endpoint (`/mcp/sse`) with bearer auth, then approve and
grant the discovered tools. The crawl library implementation belongs behind
the deep.agent service boundary; do not embed Crawl4AI's Python package in the
API or worker, and never expose an unauthenticated crawler to the public
internet.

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

Finance guidance does not impose a separate connector tool ban. Existing
grants, credential scope and disclosure rules apply; see
[financial guidance](financial-guidance.md).

Fixed-endpoint OAuth entries may resolve a sealed instance client or an
operator issuer client when `clientSource` is `operator_or_instance`; a missing
client returns `needs_client` on the conversation card. Xero's organisation
selection and waiting-run continuation use the same connector lifecycle and
explicit tool-grant writers; see [Xero](xero.md). Connection-card changes publish
`app.connection.updated` after commit on the requesting person's WebSocket
lane, and its presenter rechecks current access before exposing any action.

## Selected-team management boundary

Low-level instance, OAuth and credential writes share `resolveMcpUserAccess`
with the Apps surface. Callers pass the selected team; a missing team grants no
team, project or channel reach. Organisation administrators manage resources
inside that team only. Their role never bypasses scope containment. Personal
connections stay with their owning person; organisation/system connector
configuration retains its organisation control-plane reach.

`canStartOAuthForInstance` takes the selected team as its fifth argument and
its actual admitted source actor as its seventh argument. The optional role
argument is not authority. `resolveMcpUserAccess` first reads the organisation
binding. Genuine local mode reads the current active local membership and
unbound principal. Bound mode consumes the same application's private human
receipt, exact original custody and selected-team scope, then derives the
current canonical role and team IDs. It never reads a bound `TeamMember` or
`OrganizationMember` mirror. A missing, replaced or withdrawn original grants
no reach; temporary authority failure remains retryable. PA connector tools
forward the carried actor from `resolveLiveActingMember` through this boundary.

`storeInstanceSecret` takes the complete resolved access and refuses an
unreachable instance before writing to the vault. Narrow credential placement
does not substitute for instance reach.

The Designer's existing protected-access grant and inspect verbs resolve the
original run person's live authority before any grant transaction. Bound
selected-team admission comes from UOA; genuine local mode additionally checks
current membership in the selected team. Their instance list receives that
exact team and normalized current role, with project/channel reach intersected
with product membership. Managing a team's connectors never lets the Designer
grant another person's private connection or an unjoined private room's tools.
The focused CI correction and retained failure evidence are described in
[identity CI verification](../testing/identity-ci-correction.md).


## OAuth callback and saved sync authority

Starting OAuth captures stable original actor references and the selected team
in `McpOAuthState.payload.authorizerOrigin`. This is bounded, expiring one-use
callback state, deliberately outside the retained configured-authority cutover
inventory. It is never backfilled from a later login. The callback peeks and
freshly prepares that exact source through the existing application admission
before taking the state; an authority outage leaves it available for retry.
Legacy bound states without the original are refused.

Provider token and resource HTTP runs outside database locks. Credential
placement, connector writes and card status changes consume the same original
under their actual write locks. The PostgreSQL encrypted secret store joins
credential creation and placement in one transaction. Bound callbacks refuse a
store without this explicit transactional capability. Later Xero tenant,
resource and probe writes also check the exact committed credential reference,
so an older callback cannot overwrite a healthy successor. An uncertain commit
never triggers deletion of a possibly committed credential.

Connection-card settlement and its sweep prepare the stored resume authorizer
before locks, compare the unchanged saved source and consume it in the grant or
resume transaction. Current readers and card-secret placement likewise carry
the actual admitted actor; visible card data or a role string cannot replace it.

DeepCRM explicit setup and Sync as me capture the full validated original proof
reference in `ProductTeamEnablement.metadata.sync.identity.authorizerOrigin`.
This retained source is included in the reviewed cutover inventory. Background
sync independently prepares it through the worker's existing admission, checks
current manager rights and consumes it before projection. A later login never
repairs a missing or revoked original; explicit reauthorisation is required.
Owner/admin alerts resolve the active canonical audience inside that selected
team and consume the source again before inserting alerts. No bound membership
or profile copies are created.

DeepCRM notifications read their selected-team name through the existing live UOA
hierarchy reader when the bell is opened. A rename changes the response without
copying it locally; an authority outage cannot substitute a stored team name.
