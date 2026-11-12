# Individual Communications Connector

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md)
so it is read when the work touches this area rather than loaded into every
session. `AGENTS.md` carries the one-line invariant and points here; **this
file is the rule**.

- The Individual Communications Connector wires per-user OAuth connections
  (Slack, Gmail, and Microsoft Outlook mail live; Microsoft Teams planned) into
  a normalized `CommsEvent` store
  through the provider-agnostic `@nessie/comms-connect` core and one adapter
  package per provider. Adapters register into the shared registry only via
  `@nessie/comms-providers` (`registerCommsConnectorsFromEnv`), called at API
  and worker startup from `NESSIE_COMMS_*` env; unset providers stay
  unregistered and their jobs park on `ConnectorNotRegisteredError`. Token
  bundles are encrypted in a separate table (never returned to the browser),
  sync is resumable + checkpointed with webhook ingestion or an adapter-declared
  bounded polling cadence through the worker queue, and the connector layer
  carries **no** reasoning logic (Chief-of-Staff
  boundary). The sync worker and subscription-renewal sweep skip any connection
  whose owner is no longer an active org member (`deactivatedAt`), so user
  deactivation revokes comms import immediately — matching the API auth and
  scheduled-trigger owner-revocation gates. Spec:
  `docs/plans/2026-07-21-individual-communications-connector.md`.

## Detail

Moved verbatim out of the former `AGENTS.md` → "Individual Communications Connector".


Core rules (adapter registry wired only via `@nessie/comms-providers`
`registerCommsConnectorsFromEnv` from `NESSIE_COMMS_*` env at API + worker
startup, encrypted token bundles in a separate table, resumable checkpointed
sync through the worker queue, owner-deactivation revocation gate, no
reasoning logic in the connector layer): stated above.
Additional facts:

- Adapter packages: `@nessie/comms-slack`, `@nessie/comms-google`, and
  `@nessie/comms-microsoft` (Slack, Gmail, and Outlook mail live; Teams
  planned), normalizing into the `CommsEvent`
  store via the provider-agnostic `@nessie/comms-connect` core. Env names
  match the API OAuth-start source of truth
  (`api/src/routes/comms/oauth-config.ts`).
- Prisma-aware credential loading lives in `@nessie/team-admin`, shared
  by API and worker. It decrypts only the selected connection and refreshes
  outside transactions. Every refresh or reconnect rotates a random credential
  generation. A short connection-row lock protects the compare-and-swap that
  stores the result or marks that exact generation `needs_reauthorization`.
  A stale rejection rereads the winning credential; it cannot disable a newer
  reconnect. Provider reads may retry once, while writes keep their own delivery
  and approval rules. Google refreshes preserve an omitted refresh token.
- An expired provider cursor (`SyncCursorExpiredError`) triggers a bounded
  history re-sync; a current rejected credential (`needsReauthorization`) fails
  the job without retry. A stale rejection retries with the winning generation.
  Original source authority is rechecked by
  `worker/src/control/comms-sync-authority.ts`; copied memberships cannot
  authorize a UOA-bound source.
- Microsoft is delegated `Mail.Read` + `User.Read` only: it proves the mailbox
  through Graph `/me`, imports selected mail folders with folder-scoped delta
  cursors, asks Graph for text bodies, and reconciles every five minutes. It
  creates and renews Graph subscriptions when a notification URL is configured;
  notifications are authenticated sync hints. It does not request send/write
  permissions or claim Teams support. Gmail uses the adapter-declared polling
  path only when no Pub/Sub topic is configured.
- Arrival notifications consume newly inserted incremental `message.created`
  events from Google or Microsoft only. History, replayed versions, deletions,
  edits and structurally identified own sends do not announce new mail. Every
  arrival in the bounded provider page is considered; a per-page notification
  cap must not silently discard already-persisted messages.
  Dispatch and delivery retry recheck the live source owner and connection.
  Personal-mail metadata may reach only that owner's trigger in their
  single-reader system DM, proved by the canonical destination predicate;
  shared-room and workflow-installation targets do not receive it. The kickoff
  message carries the owner's user disclosure scope, inherited by the run.
  Regression coverage starts with the real Gmail normalizer and exercises
  sync, replay, owner isolation and source revocation against Postgres.
- Chat-first: the `comms_connect_card` PA tool drives connect;
  `/settings/accounts` is the secondary UI, where each connection is a row of
  the one accounts list ([accounts](accounts.md)) and opens its account page
  (`/settings/accounts/comms:<id>`); the Google Workspace, Microsoft 365 and
  Slack integration pages (`/admin/apps/integrations/<slug>`) start the same
  sign-ins. Google setup now links to Personal → Google (`/settings/google`),
  whose account detail reuses the shared account surface; see
  [Google Workspace](google-workspace.md). Authoritative spec:
  [docs/plans/2026-07-21-individual-communications-connector.md](../plans/2026-07-21-individual-communications-connector.md).

### Google scopes are a capability catalog, and the checks fail closed

Gmail, Calendar, Meet and contacts reach chat through one capability
catalog (`packages/schemas/src/google-capabilities.ts`) whose checks fail
closed at one credential chokepoint. The rules — granted-not-requested
scopes, identity from the OIDC `id_token`, 403 classified by machine
reason, all-of capability checks, local blocks, bound OAuth state, the
content-bound send approval and its standing grants — live in
[docs/google-workspace.md](../google-workspace.md), with the invariant
itself in [docs/standards/google-workspace.md](google-workspace.md).
Plan and phasing:
[docs/plans/2026-08-31-google-workspace-email-calendar.md](../plans/2026-08-31-google-workspace-email-calendar.md).

### Outbound OAuth belongs to its initiating client

Comms accounts, Meta setup, one-import Mailchimp/LinkedIn sign-ins and outbound
MCP connections share `api/src/services/outbound-oauth-binding.ts` and the route
wrapper `api/src/routes/outbound-oauth-callback.ts`. Provider state alone never
admits a callback, including denied consent. The binding records the exact
original human, organisation, selected team, saved authority reference and
callback path for ten minutes. No copied identity profile is stored.

Browser starts set a separate random HttpOnly, SameSite=Lax proof cookie. Outside
local mode it is Secure, host-only and uses the `__Host-` prefix. Its name includes
the state digest so parallel attempts remain independent. Only its digest is
stored; no proof enters the provider URL. The public GET stages the encrypted
provider result and sets an independent HttpOnly result-proof cookie. It cannot
exchange tokens or apply a denial. The active authenticated browser posts
`{state}` to the callback path with `/complete` appended. Completion requires
both cookies, the exact original human, organisation, selected team and
assurance reference, then consumes original authority and atomically claims
the unexpired binding before the provider handler runs. Missing result delivery
remains pending; wrong proofs, identity changes, route mismatch, expiry and
replay cannot consume the attempt. Ordinary bearer renewal retains the
original assurance reference and browser proofs.

Native starts use the existing external-auth flow and current screens:

1. The admin creates a random 32-byte base64url verifier and sends its SHA-256
   base64url digest as `X-Nessie-OAuth-Challenge` on the authenticated start.
   The verifier stays in device storage scoped to that user, organisation and
   selected team. It never enters the provider URL or a cookie bootstrap.
2. The opener sends the existing `{type: 'nessie:external-auth', url, state}`
   envelope. The provider still redirects to the same HTTPS callback.
3. That GET stages an encrypted minimal `{state, code? , error?}` result once.
   It exchanges nothing. It returns through the existing
   `nessie://auth/callback?kind=connection&state=…&proof=…` deep link. The proof
   is a second independent random 32-byte value. Its digest checks admission;
   an encrypted copy in staging lets an identical GET retry recover a lost
   return without minting a replacement proof.
4. The originating client posts `{state, verifier, proof}` to the same callback
   path with `/complete` appended. This requires the exact initiating human,
   organisation, team and assurance reference, both proofs and the original
   source authority.
   One atomic claim erases the staged result and proof digest before the
   existing provider handler runs. Duplicate callbacks cannot exchange twice.
5. Connector completion shares the existing native readiness/serialization and
   session-renewal path, then refreshes the waiting surface. It never enters
   the Nessie login handler or replaces the current account.

The MCP adapter wraps `OAuthStateStore.put` at the API doorway. Resource/issuer
discovery, endpoint binding, protected credential consumption and secret
storage remain the MCP service's single authority. Denied callbacks pass its
`secretResolver` as well as `humanAuthority`.

Chat setup uses the existing `AppSetupCard`, bound to the exact connection and
requester. Its forms and Sign in control reuse the Apps components and bound
launcher; the worker cannot mint a raw provider link. Cancel and Retry advance
the request revision so an old callback cannot finish a superseded attempt.
Browser return and reload recovery use the current authenticated client without
restoring a saved bearer. The [connector chat verification plan](../testing/connector-chat-setup.md)
records the shared callback contract and required recovery checks.

### Intake-authenticated webhook receipts

Slack verifies its signature over the exact raw body and arrival timestamp
before parsing or answering a challenge. Gmail verifies its push bearer before
decoding. Graph verifies every notification's subscription and client-state
nonce before enqueuing. Invalid deliveries enqueue nothing. Queue failure is
503 with Retry-After, so a provider can redeliver; a duplicate accepted delivery
uses the same queue idempotency key.

New version-1 jobs retain only provider, server arrival time, delivery digest
and routing hints: Slack tenant, Gmail address/history cursor, or internal
Graph subscription/connection IDs with a nonce digest. They retain no raw
message body, authorization header or Graph nonce. Every delivery wakes
token-authorized incremental sync, even when just one Slack connection exists.
The worker never attributes webhook message content to an owner by connection
count. Graph receipts recheck the active subscription and nonce generation.

Retained pre-upgrade jobs remain processable: Slack proofs are checked against
their saved server arrival time, Graph nonces against active subscriptions, and
previously intake-verified Gmail pushes decode to the same minimal hints. A
delayed authentic delivery remains useful; an invalid or stale-at-arrival
delivery never writes provider content.

### Current identity and selected-team ownership

Mail account reads and agent mail doorways share `resolveAccountReaderAuthority`.
Bound organisations consume the caller's original canonical admission and never
read copied membership rows or adopt a later login. Unbound local installs keep
their local membership checks. Shared mailbox listing and reads remain inside
the selected team; a private mailbox still requires its owner.

Newsletter tests resolve only the requesting person's current address through
the injected live person-display resolver. An unavailable address or directory
prevents delivery; a request cannot choose another recipient. Meta's team label
uses the existing live team projection. A Meta reconnect checks the page
connection and all paired endpoints under the page/connection locks before
updating anything, including disconnected records in a sibling team.

Focused checks and remaining manual flows are in
[comms connection boundaries](../testing/comms-connection-boundaries.md).
