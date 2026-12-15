# The App Store (/admin/apps)

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md)
so it is read when the work touches this area rather than loaded into every
session. `AGENTS.md` carries the one-line invariant and points here; **this
file is the rule**.

- **The App Store (`/admin/apps`) is the product surface on `McpCatalogEntry`, never
  a second catalogue.** One row is one app; a parallel `mcp_apps` table would
  guarantee drift. Store visibility is
  `moderationState IN ('curated','approved')` + `trustLevel <> 'blocked'`
  composed with `catalogTenancyWhere` — and `curated` additionally requires
  public+published or caller-owned, because the migration backfills `curated`
  onto every pre-existing non-public row and a bare `IN` would list one
  member's private draft connector to their whole organisation. **The store
  reads a decision and never re-derives one from `status`**: approval writes
  `approved`, rejection and deprecation write `hidden`, and submission writes
  nothing (a request is not a decision). Skipping those writes is what let a
  rejected connector keep rendering to its owner and a deprecated one keep an
  enabled Connect button. Ranking lives
  in Postgres (weighted name/aliases A, publisher B, tags C, prose D, plus a
  `pg_trgm` typo fallback); **the client filters nothing and re-sorts nothing**,
  because re-scoring the server's answer in the browser silently drops the
  fuzzy matches only the index can find. The prefix term for a word still being
  typed is the last word in any script (the shared search's `searchTerms`), and
  the shared search (`GET /api/v1/messaging/search`) offers apps through this same ranked
  search (`createAppSearchGenerator`) only where the team allows the Admin
  section. `search_vector` is trigger-maintained
  rather than a generated column — `array_to_string` is only STABLE and
  Postgres refuses it (`42P17`). Every `/api/v1/integrations/apps` response goes through a
  presenter that cannot emit a `credentialRef`, auth/transport config, endpoint
  URL, or a raw upstream icon URL, and `listAgentsWithAppAccess` imports
  `buildAccessibleChannelWhere` from `@nessie/team-admin` rather than
  restating it, so a member-readable surface can never name an agent
  `GET /api/v1/agents` would withhold. Spec:
  `docs/plans/2026-08-29-apps-catalogue/overview.md`.
  The custom Manage decision separately reads only owner, organisation and
  source, never connector configuration. Its boolean is the sole addition to
  the member-safe app detail record.
- **Connections and their projections stay in the selected team.** Apps list,
  detail and Locked apps pass the selected team into `resolveMcpUserAccess`
  before the existing instance visibility query. Membership in a second team
  never adds that team's connections, capability labels or installed counts.
  The caller's own personal connections retain their requester boundary.
  Agents with access composes `agentWorkingInTeamWhere` with the existing
  private visibility and channel reach predicates; an administrator's unbound
  agent arm cannot name an ordinary agent from another team. System Personal
  Assistant semantics remain unchanged. The PostgreSQL regression is
  `packages/mcp-manage/test/app-selected-team-postgres.test.ts`.
- **Catalogue curation lives in the app's existing detail page.** Only a live
  platform superuser sees Edit. The shared dialog edits catalogue text and links,
  with a classification dropdown for Nessie made, Nessie approved, Checked for
  prompt injection and Public unverified. Management transport and credential
  settings retain their existing surface and permissions. A classification is
  separate from legacy trust/moderation gates; blocked remains blocked, and a
  historical verified badge is never proof that a content scan ran.
  People see one trust chip, decided once in
  `admin/src/components/features/apps/app-trust.ts`: **Reviewed by Nessie** (a
  current Nessie approval, endorsement or passed content check; the hero adds
  the test date and a link to the review), **Made by Nessie**, **Not reviewed**
  (help: “Nessie hasn't checked this app. Connect it only if you trust who made
  it.”) or **Blocked**. A card shows the chip only when it is news, so
  Not reviewed appears on the detail page and not on every registry card.
  A built-in row (`distribution: 'builtin'`) keeps the trust state `made` but
  reads **Built into Nessie** (help: “Nessie connects this with its own
  connector, so no third-party app is involved.”), because Nessie made the
  connector, not Gmail; its card's cube badge reads the same words. The
  conversation card knows a built-in candidate by its `integrationPath`.
  Draft saves leave live content intact. Changing content requires a complete,
  successful check of that exact immutable candidate before Apply. Authorship
  and endorsement changes for unchanged content remain separate decisions.
  Registry sync respects the explicit curated-field mask, including intentional
  clears and text saved equal to upstream. Metadata/configuration/capability
  changes revoke old review evidence and fence stale candidates through the
  curation revision. Reviewed resource-template metadata is refreshed with
  bounded pagination, including changes that leave capability counts unchanged.
  Account metadata may revoke evidence but never replace global review content.
  A failed explicit public discovery clears the old complete advertisement and
  check/endorsement evidence before creating the saved candidate; retained
  edits cannot be checked or applied against stale advertised content.
  The UI and focused gates are described in
  [app curation verification](../testing/app-curation.md).
- **App Store connect orchestrates the existing OAuth/instance machinery; it is
  never a second stack.** `POST /api/v1/integrations/apps/:slug/connect` sequences
  `createInstance` → probe → `startOAuth`. PKCE must be present on BOTH legs —
  sending `code_challenge` without returning `code_verifier` makes any RFC 7636
  §4.6 server reject the exchange, and the completion tests that used an
  argument-ignoring stub are why that shipped unnoticed once. The OAuth callback
  stays a **constant HTML page that never redirects** (a caller-supplied return
  URL is an open redirect); it posts a fixed message to its opener at a
  server-resolved origin, and the popup's opener is severed before its first
  navigation to the third-party authorize URL.
  The Apps sign-in panel also keeps a user-clicked, validated authorization link
  available while waiting and after a window closes without a confirmed
  connection. Some embedded browsers return a popup handle that is already
  closed; that must not strand the person behind automatic popup reopening.
  The link retains `noopener noreferrer`, the same one-shot OAuth state and
  the existing connection readback. A closed, unconfirmed window still reports
  cancellation until the person signs in or explicitly retries.
  **Publishing an app shares it with its organisation**:
  `publishCatalogEntry` writes
  `visibility: 'public'` (custom apps and library imports both publish), so a
  colleague's app is on everyone's `/admin/apps`. Public tenant names are unique per
  organisation, instance-global names instance-wide. `visibility` stays because
  private apps are planned — do not drop it. **Installing an app is
  not granting it** (except on a person's own connection, which every agent may
  use in that person's runs — see [mcp-connectors.md](mcp-connectors.md)): `McpServerInstance.requiresExplicitToolGrant` (default
  false) is carried into `projectMcpToolDescriptors` on both the create and
  update branches — update too, or a capability discovered by a later refresh
  projects open and silently widens the app — and the worker's existing
  `isExposed` enforces default-OFF. Never add a grant table: `ToolGrant` rows
  exist and the worker never reads them.
- **Account recovery stays on its existing connection row.** An expired or
  failed account can start the same OAuth completion flow from its Apps account
  row, and a scope manager can refresh that row's capability projection. The
  detail presenter supplies separate, live `canReconnect` and
  `canRefreshCapabilities` decisions because reauthorizing a reachable account
  and changing a shared account have different authority. Reconnect reuses the
  existing `McpServerInstance`; it never creates a duplicate, and capability
  refresh preserves `requiresExplicitToolGrant` so newly discovered tools stay
  unavailable until someone grants them.
- **A custom app's saved transport can be corrected in Manage.** Its author
  or an organisation administrator may switch a custom entry between
  streamable HTTP and legacy SSE at the existing endpoint; choosing the method
  saves it, and a refusal puts the one in use back. The endpoint is
  read-only in this flow: changing it could send an already connected
  account's credential to a different server. The server merges only the
  transport discriminator into the saved configuration, preserves headers and
  other defaults, and runs the shared transport safety check. Existing
  Add custom app entries carried Prisma's `nessie` source default; their
  non-null owner and organisation distinguish them structurally from registry
  and instance-owned rows. New Add custom app entries record `custom` source.
  Both forms use the same correction gate. Existing
  connections without an override use the corrected catalogue transport when
  next probed or reconnected. Registry and managed product entries have no
  correction control here.
- **A remote at the customer's own address is connected at the address its
  fields fill.** A ServiceNow, Dataverse, Snowflake, Databricks, n8n or Zoho CRM
  row from the owned catalogue declares connection fields for its address
  template ([mcp-connectors.md](mcp-connectors.md) → "Remotes at the
  customer's own address"). The Apps connect dialog and the chat card ask for
  them before connecting (`fieldsBeforeConnect`), with the same
  `ConnectionFieldInputs` the API apps use; the connection is created at the
  filled address, and a later connect, key or sign-in at that scope must name
  the same address. Like the custom-app correction above, no flow changes an
  existing connection's address. A refusal names the field: an invalid value,
  an address Nessie cannot reach, or a different address than the existing
  connection's.
- **A person's own sign-in client is asked for wherever a sign-in is.** When a
  vendor registers no client for Nessie (`needs_client`), the Apps connect
  dialog shows the same `AppOwnClientForm` as the chat card: the redirect URI
  to register, the app's connection fields already filled, then the client id
  and a masked secret, saved through the one `storeOwnOAuthClient`
  ([mcp-connectors.md](mcp-connectors.md) → "A person's own sign-in client").
  Only a personal connection takes one.
- **Connection cards are available to every agent.** `app_connect_request` is
  available on the requesting person's live turn, under the normal builtin
  authority rules. It checks current membership, conversation access and agent
  binding; the presenter and every press are private to that requester.
  The request pointer is stored under `metadata.appSetupCard`. Cards call the
  existing connection services, including reconnect on the same instance and
  masked key submission. They never accept credentials as model arguments.
  The immutable offer fixes the app choices, while the private presenter reads
  each candidate's current, tenant-visible authentication method: a registry
  probe that learns OAuth changes the card's sign-in label without changing
  what the person consented to connect. After an OAuth code exchange stores
  the credential, a failed MCP probe is `oauth_probe_failed`, distinct from a
  failed sign-in or a pre-auth connection failure. The card explains that the
  provider account may need setup or permission review. Upstream MCP error
  strings stay private because they can contain endpoint or credential data.
  The OAuth return page names completed sign-in only; the card and connection
  status decide whether the subsequent MCP probe actually made the app ready.
  The OAuth state binds a card callback to its request and attempt revision;
  a later retry cannot be settled or have its credential replaced by an earlier
  callback; credential replacement locks and verifies that exact attempt. A `connecting`
  OAuth request waits for that callback's probe result instead of having a
  background sweep replace it with a generic connection failure.
  `wait: true` parks the run on the card until the connection works, fails or
  expires, and the run then continues by itself. Each card candidate carries
  `trust`, computed live from the current catalogue row by the shared
  `appTrustState` (`@nessie/schemas`) that the Apps page uses; the consent
  snapshot stores no trust, so rows written before it existed still parse, and
  an entry the requester can no longer see reads `notReviewed`. The card
  shows that state with the Apps page's own chip, and an unreviewed app also
  shows the chip's sentence, because the card is where the decision to connect
  is made. The card leads with one app — the one already chosen, else the one
  Nessie made, else the agent's first pick — and folds the rest behind a
  "Third-party apps that might help us get there" link that opens them in place. The tool's `reason` is the card message's text, written through
  `createAgentMessage` like any other reply, so it carries the run's basis; a
  waiting run posts nothing else until the person connects.
- **`app_search` offers only what Nessie can stand behind.** It runs the store's
  ranked search, then keeps only entries the card would accept (the same
  `offerableCatalogWhere` the connect request reads: visible, not locked for
  the organisation, not deprecated). Each result says why it is offered, first
  match wins: `connected` (the person already has a connection), `nessie_made`
  (every API app, built-in, first-party and product row of Nessie's manifest),
  `nessie_reviewed` (every connector of Nessie's manifest, and a current review),
  `nessie_curated`, `organisation` (the caller's organisation owns the entry),
  otherwise `not_reviewed`. A public row at a Nessie connector's endpoint never
  reaches the result, because the store's search leaves it out (below). `nessie_curated` is an
  instance-wide row whose owned-catalogue lifecycle is active and whose stored
  `ownedCatalogEvidence.sourceRefs` holds a `nessie-curation` reference: the
  service's own app, listed by Nessie and not yet tested by it. It is a
  supported result and never goes to the helper, while the trust chip still
  says Not reviewed until Nessie approves it. Supported results keep search
  rank, connected first.
  Unreviewed matches are considered only when nothing supported matched or the
  agent passes `includeUnreviewed: true`; the top 20 in rank go to the run's
  low-cost helper (`work: 'app-vetting'`, see
  [generic workers](generic-workers.md)) as public listing metadata. An
  endpoint host is sent only for an instance-wide entry, never a path, query or
  an organisation's own endpoint. The helper answers ids only; ids it was not
  given are dropped and at most three are kept, so an unreviewed app is offered
  only when the helper judges that the service's own maker publishes it and it
  connects straight to that service. The helper is asked for a JSON object
  both in its prompt and, where the provider has one, by the request's JSON
  mode. The check fails closed: no helper, a thrown
  call, invalid JSON or a wrong shape offers no unreviewed app, and the
  helper's text never reaches the tool result. A server-written `note` tells
  the agent what the result is and what to do next. Nothing in the search reads
  the words of the query or a listing; the model judges them.
- **Built-in apps list Nessie's own connectors.** Gmail, Google Calendar,
  Google Meet, Google Drive, Google Docs, Google Sheets, Google Slides,
  Outlook Mail, Outlook Calendar, Microsoft Teams, OneDrive, SharePoint and
  Microsoft Excel are catalogue rows with `distribution: 'builtin'`
  and the `builtin` transport (`{ transport: 'builtin', integration }`, plus
  `googleCapabilities` for a Google product, from its file's
  `listing.googleCapabilities`), each one file of kind `builtin` in Nessie's
  app manifest (below). Each
  is made by Nessie (`contentOrigin: 'nessie'`; the chip reads Built into
  Nessie), so `listStoreApps`, the store's search and `app_search` return it as
  `nessie_made`. A built-in app has no tools and no instance: `connectApp`
  (`BUILTIN_APP`) and `createInstance` (`MCP_INSTANCE_BUILTIN_APP`) refuse it,
  and its Connect, on a card, on its page and on the conversation card, opens
  the named Integrations page through `useOpenRoute`. A `?connect=true` link to
  one redirects there with `useRedirect`. Its page shows About only. Its
  connection is the caller's own account on that connector, read with the
  Connected accounts ownership predicate (`listOwnedCommsConnectionStates`):
  the caller's own, in the selected team, with a disconnected account not
  counted. `AppSummaryRecord.integrationPath` and the card candidate's
  `integrationPath` carry the page as a Nessie-relative path. An
  `app_connect_request` that offers a built-in app never parks the run, because
  nothing on the Integrations page tells a waiting run when it is done; the
  result carries a `note` saying so. A product is listed only when its
  connector does something for it today. Slack is one: its row opens the
  Slack page, and the agents a person talks to search and read the messages
  their own Slack account imported (`slack_conversations_list`,
  `slack_messages_search`, `slack_thread_read`, explicit-grant builtins like
  the Gmail tools, each read stamping the person's own scope), and post as the
  person with `slack_message_post`, each post after the person approves its
  exact text, once the operator has enabled posting; the row's copy says so,
  and until then the Slack page says posting is not available yet
  ([Posting to Slack](comms-connector.md#posting-to-slack)). The five
  Microsoft 365 products' tools and permissions follow
  [Microsoft 365](microsoft-365.md); the four Google file products' follow
  [Google Workspace](google-workspace.md#drive-docs-sheets-and-slides). A
  Google row whose capabilities the operator has not approved for the Google
  sign-in says so instead of offering Connect
  ([approved capabilities](google-workspace.md#approved-capabilities)). Twilio
  and WhatsApp Business are API apps on the person's own account
  ([API apps](api-apps.md)), apart from Nessie's operator telephone stack and
  from the Clients WhatsApp channel, which still shows as not available yet.
- **A private source is a reason to connect.** A `web_fetch` that answers 401,
  403 or 404 carries a note pointing at `app_search` and `app_connect_request`
  when the run is the requesting person's live turn and both tools are
  admitted; the status travels as a typed `HttpFetchError.status`, never parsed
  from a message. The web guide says the same only when `app_connect_request`
  is among the run's operations. Workflow `web_fetch` steps keep the bare error.
- **Credential recovery stops only dependent work.** Actual tool calls record
  the instance and selected opaque credential against their saved routine.
  Typed HTTP 401 records one credential failure, stops active dependent routines
  through the canonical trigger-health transition, and offers one private card
  per affected conversation. HTTP 403, outages and tool-result prose do not
  prove revoked sign-in. Reconnecting leaves routines paused. Explicit
  **Resume and catch up** probes the replacement credential, checks live
  authority and the exact failure revision, then rearms cadence and queues one
  idempotent catch-up per routine in the same transaction. Deliberate pauses
  and other failures stay stopped. Existing routines acquire dependencies on
  their first actual call after this upgrade. Implementation contract:
  [conversational recovery](../done/2026-09-30-connector-recovery.md);
  [durable evaluation](../testing/app-connection-recovery.md).
- **A lock reaches everyone its holder reaches, so the entry's reach decides
  who may set which lock.** Locking stops members connecting an app
  themselves; accounts that already exist keep working. The entry's flag on an
  instance-wide entry (`organizationId: null` — every registry-synced and
  first-party app) reaches every organisation on this Nessie, so only the
  instance administrator (`User.superAdmin`) sets it: the `instance` lock. An
  organisation's owners and admins lock any app they can see for their own
  organisation — their own entry through its flag, an instance-wide one through
  a `McpCatalogOrganizationLock` row that reaches them alone: the
  `organization` lock (`catalogLockScopes`, the same split `canManageEntry`
  draws for editing). **An app is locked for an organisation when the flag is
  set or that organisation has a row**, one organisation's row never reaches
  another, and `mcp-catalog-effective-lock.ts` is the only place that says so:
  the install gate, every store read and every offer reads it, so a card, the
  app page and the refusal at install always agree. A product-managed entry
  refuses every generic lifecycle control, the lock included
  (`assertCatalogLifecycleIsUserManaged`). `AppDetailRecord` carries the locks
  in force (`locks`, the `instance` one first, its author never named because
  that may be a person in another organisation), the locks the caller may
  change (`lockScopes`) and `canLock`, so Manage › Lock says "Locked for every
  organisation on this Nessie" or "Locked for your organisation", offers the
  caller's own control, and keeps anybody else's on screen inert with who can
  lift it. `GET /api/v1/integrations/apps?locked=true` (organisation owners and admins, the
  audience of Company connections) returns every app the store lists that is
  locked for the caller's organisation, whole, in the same shape
  (`LockedAppRecordSchema`).
- **Verified by Nessie lists every app Nessie supports.** Its groups of
  Integrations cards are hand-written (`integrations-shelf.ts`, slugs from
  `INTEGRATION_SLUGS`) and stay setup doorways; one more group, **Every app
  Nessie supports**, comes from the store: `GET /api/v1/integrations/apps?vouched=true` is the
  store's own flat list narrowed to the rows of Nessie's manifest
  (`nessieAppKind` set, `nessie-apps/listing.ts`), built-ins and the apps with
  an Integrations card included, so a search for Gmail finds Gmail there too.
  It takes `query`, `limit` and `offset` and runs through the one listing path:
  a search is the store's ranked Postgres search with an offset, no search is
  an alphabetical page, and the per-category counts are SQL totals over the
  same set, which the client sums for "N apps" and "Load more". It refuses only
  the Installed filter. Each item is the ordinary `AppCard`, opens its own page
  and connects as its kind does: a key or sign-in for an API app, the
  Integrations page for a built-in, a sign-in or key for a connector.

- **Nessie's apps come from one manifest in the repository.** Every app Nessie
  lists as its own is one file, `packages/nessie-apps/apps/<slug>.json`, checked
  by the closed schema `@nessie/nessie-apps` exports: a discriminated union on
  `kind` with a stable `catalogId` (the row's id forever) and `slug` on every
  entry. `api` holds an API app definition ([API apps](api-apps.md)); `builtin`
  the listing of a product one of Nessie's connectors covers; `connector` a
  vendor's remote MCP server in the owned catalogue's own shapes (`metadata`,
  `remotes`, address templates and connection fields included) plus listing
  copy; `first_party` Xero, Odoo and Google Analytics; `product` DeepCRM,
  Deep Water, DeepSignal and DeepTest. `packages/nessie-apps/test/coverage.test.ts`
  holds every slug of the supported-services list to exactly one file; its
  `PENDING` list, for a service still being built through an older mechanism,
  is empty.
  The files are read only by `pnpm --filter @nessie/api sync:apps` and by
  tests, never by a request and never by the admin bundle.
  - **The sync runs at deploy**, after the migrations and before the rollout
    (`redeploy.sh`, `migrate-entrypoint.sh`), where the two seeds it replaced
    ran. `syncNessieApps` (`packages/mcp-manage/src/nessie-apps/`) holds one
    transaction-scoped advisory lock, so a second replica or deploy waits and
    then writes nothing. Each row stores the hash of what it holds for its
    entry (`nessieAppHash`); an entry whose row matches is not written. A
    connector is mapped by the owned catalogue's own `mapOwnedCatalogFields`,
    so its transport and sign-in reach the row exactly as a public catalogue
    row's do, and once a connection inherits its address and sign-in those
    freeze, as the projection's do, while its listing still updates. An API
    app's row carries its definition on its transport. A product's listing is
    written onto the row its own migration made. The public catalogue's rows
    stay its own: the database refuses to detach an owned row
    (`protect_owned_mcp_catalog_projection`), so a manifest id whose row the
    feed owns is left alone and reported (`heldByCatalogue`), and the
    projection never adopts or updates a manifest row (`nessieAppKind` set).
    Context7's manifest entry therefore has an id of its own rather than the
    seed-era row the feed adopts by its legacy name; that old row is then a
    duplicate of Nessie's and is not listed.
  - **A removed entry is retired**, never deleted: status `deprecated`,
    moderation `hidden`, `nessieAppRetiredAt` set, its id kept, so every
    connection keeps its reference (an instance would cascade with a deleted
    row). Put back, the same row is listed again.
  - **Trust.** An `api`, `builtin`, `first_party` or `product` row is made by
    Nessie (`made`); a `connector` row is reviewed by Nessie (`reviewed`):
    Nessie checked that the vendor publishes the endpoint and how a person
    signs in, and did not test it live. `appTrustState` reads the row's kind
    (`AppSummaryRecord.nessieApp`) before any other fact but a block, so a
    curator's classification never overrides the manifest. The reviewed
    connector's chip says that sentence rather than the tested-version one
    ("Nessie checked that the vendor publishes this connector and how you sign
    in. Nessie hasn't tried it with a real account."), and the connect dialog
    names it "Published by <vendor> · reviewed by Nessie".
  - **No duplicates.** `endpointKey`, a trigger-maintained normalisation of a
    row's fixed endpoint (scheme and host lower-cased, a default port dropped,
    the path without trailing slashes, no query), lets listing and search leave
    out any instance-wide row, not Nessie's, at a live Nessie connector's
    endpoint (`loadNessieDuplicateFilter`), so Apps and `app_search` offer only
    Nessie's row. A direct read never filters it: a connection on such a row
    keeps working, its page still opens, and Installed still lists it.

## Detail

Moved verbatim out of the former `AGENTS.md` → "Apps catalogue".


Installing an integration should feel like installing an app in Slack, not like
configuring a server. `/admin/apps` is that surface, filled from the official MCP
Registry (~5,500 apps). The invariants — second face on `McpCatalogEntry`,
store reads a decision (never re-derives from `status`), Postgres-owned
ranking with no client re-sorting, connect orchestrates the existing
`createInstance` → probe → `startOAuth` machinery (PKCE on both legs, constant
callback page, `noopener` popup), installing-is-not-granting via
`requiresExplicitToolGrant`, and the leak-proof presenter — are the invariants above. Spec:
[docs/plans/2026-08-29-apps-catalogue/overview.md](../plans/2026-08-29-apps-catalogue/overview.md).
Facts not restated there:

- **Two tiers, and one page per app.** `/admin/apps?tier=integrations|all`
  opens on Integrations: a curated shelf of the services corporate teams
  connect, one card each, grouped by purpose (Mail and calendar · Chat ·
  Tickets and code · Browsers · AI), each linking to that service's page at
  `/admin/apps/integrations/<slug>` (the slugs are
  `admin/src/components/features/apps/integrations-shelf.ts`). All apps is the
  registry this file describes — search, the Installed filter (`?filter=`,
  All apps only; a tier change clears it), categories, the trust chip and
  **Add a custom app**. An app's page is
  `/admin/apps/:slug?tab=about|connect|accounts|agents|manage`, About by
  default: About (the hero, capabilities and links); Connect (who it is
  connected for — you, a project or channel, the company — in words, each
  opening the connect dialog on that audience, plus the project-board handoff
  and DeepWater's team controls); Accounts once an account is connected
  (Reconnect, Refresh capabilities, Disconnect, Connect another account, Remove
  all accounts); Agents with access; and Manage, for organisation
  administrators only (Review new capabilities — approve all, keep them off, or
  one by one — and Lock: "Lock for your organisation", and for the instance
  administrator "Lock for every organisation"). Every locked app is listed
  on Company connections › Locked apps, each row linking back to its page.
  A catalogue app can hold unlimited connection rows across any scope (including
  the same scope), with an optional `accountLabel` for any app; identical
  display names in one app receive stable creation-ordered ordinals without
  leaking endpoint URLs. `POST /api/v1/integrations/apps/:slug/connect` creates a new connection
  row (and rolls back that new row if the initial handshake fails) unless
  `connectionId` is provided to continue an existing connection; when
  `connectionId` is provided, body `scopeType`, `customAudience`, and
  `accountLabel` are ignored and the persisted instance scope is audited.
  `PUT /api/v1/integrations/app-connections/:id/audience` accepts an optional `accountLabel`
  (`""` clears it) and preserves `requiresExplicitToolGrant` on a label-only
  rename. Host-derived custom apps auto-suffix (`(2)`, etc., within the 64-char
  machine-name limit) if a different endpoint already uses that host name.
  `POST /api/v1/integrations/app-connections/:id/reconnect` reauthorizes an existing row without
  creating another, or probes a newly saved secret when called with
  `{ verify: true }`. A typed provider 401 during an ordinary probe likewise
  offers OAuth reauthorization (or a replacement key for key-based auth). HTTP 403 remains an access denial,
  and a transport failure remains unreachable. Apps lists and detail status are
  invalidated after a Connect attempt even when its probe failed, because the
  probe may already have persisted the connection's error state.
  Custom endpoint discovery keeps streamable HTTP ahead of legacy SSE when a
  failed client handshake is answered by a POST 401/403 at the same checked
  URL; a GET 401 alone cannot establish HTTP transport for a legacy SSE
  server. The status and OAuth metadata decide the proposal. The
  `?connect=true` review intent opens once and is consumed, so
  Cancel leaves the dialog closed until another doorway is used.
  The browser regression for provider access denial, the recovery entry point,
  and Cancel staying closed is `pnpm --filter @nessie/admin
  test:e2e:app-auth-recovery` against this worktree's admin port.
- **Installed is one flat shelf; categories are a catalogue affordance.**
  `?installed=true` with no category returns a single alphabetical page spanning
  every category (`loadInstalledPage`), paged on `offset` against
  `installedCount` exactly as a category page is. It renders through the same
  `AppCategorySection` with `category: null` + `standalone` (`installedShelf`),
  so the flat list is a parameter of the shelf, never a second grid; the Featured
  strip is hidden there because, uncurated, it *is* that list. An empty grid also
  suppresses the footer nudge — the two said the same sentence with the same
  button one line apart — and `catalogueEmptyMessage` returns `actions`, so a
  search that found nothing inside Installed offers **Search all apps** (drops
  the narrowing, keeps the query) beside Add custom app.
- **Ingested rows are always `community`.** Trust decided from the advertised
  endpoint was forgeable: the record author picks that URL.
- **An app icon resolves on first view and the instance shares one copy.**
  Caching was wired only into the owner-triggered sync, so the scheduled sweep —
  the only sync that writes in production — left all 5,548 rows on a monogram.
  `resolveAppIcon` asks four sources in descending order of worth — the
  publisher's registry-declared `icons` (now captured at ingest; it used to be
  discarded), the site's own `<link rel="icon">`, conventional paths, then the
  publisher's GitHub avatar — unwrapping a PNG out of an `.ico` rather than
  rejecting it. That is 75% of rows measured, against 32% for guessed paths
  alone. It claims the attempt with
  one conditional `iconResolvedAt` UPDATE so dozens of cards fetch once and a
  site with no favicon is never re-tried unless a later registry sync supplies
  a new candidate, and **never blocks the request** — the route 404s immediately
  and the icon appears next visit. Bytes are
  origin-only-candidate, `safeFetch`-pinned, byte-capped, MIME-sniffed to raster
  (SVG dropped) and stored through `FileService`. The client reads it as an
  authed blob (`useAuthedObjectUrlFromPath`): `<img src="/api/…">` fails both on
  cross-origin (`app.` vs `api.`) and on the missing `Authorization` header.
- Service in `packages/mcp-manage/src/apps/`; Nessie's own rows come from
  `pnpm --filter @nessie/api sync:apps`, the registry's from `sync:registry`.

## Shared catalogue components

Apps and the [Agent Store](agent-store.md) render the shelf, grid, toolbar,
search input, category select and highlight from
`admin/src/components/shared/catalogue/`. Keep one implementation. Changes to
these components run both store suites and the Apps before/after comparison.
