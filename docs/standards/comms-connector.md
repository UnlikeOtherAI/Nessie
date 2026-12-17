# Individual Communications Connector

Authoritative standard, moved verbatim out of [`AGENTS.md`](../../AGENTS.md)
so it is read when the work touches this area rather than loaded into every
session. `AGENTS.md` carries the one-line invariant and points here; **this
file is the rule**.

- The Individual Communications Connector wires per-user OAuth connections
  (Slack, Gmail, and Microsoft Outlook mail live) into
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
  `@nessie/comms-microsoft` (Slack, Gmail, and Outlook mail imported),
  normalizing into the `CommsEvent`
  store via the provider-agnostic `@nessie/comms-connect` core. Env names
  match the API OAuth-start source of truth
  (`api/src/services/comms/oauth-config.ts`).
- Prisma-aware credential loading lives in `@nessie/team-admin`, shared
  by API and worker: it decrypts only the selected connection, serializes
  expired token refresh under a credential-row lock, preserves a stored
  refresh token when Google omits a replacement, persists expiry/scope
  changes, and moves a provider-rejected credential atomically to
  `needs_reauthorization`. Do not recreate row-to-connector decryption in
  either process.
- An expired provider cursor (`SyncCursorExpiredError`) triggers a bounded
  history re-sync; a rejected credential (`needsReauthorization`) fails the
  job without retry. The owner-active gate lives in
  `worker/src/control/comms-sync.ts` (`isConnectionOwnerActive`).
- Microsoft connects with delegated `Mail.Read` + `User.Read` by default: it
  proves the mailbox through Graph `/me`, imports selected mail folders with
  folder-scoped delta cursors, asks Graph for text bodies, and reconciles
  every five minutes. It never sends, moves or deletes mail and creates no
  Graph subscriptions. The same connection carries the person's other
  capabilities from the one Microsoft catalog — the calendar
  (`Calendars.Read`, and `Calendars.ReadWrite` only on a separate grant;
  [Microsoft calendar](microsoft-calendar.md)), Teams, OneDrive, SharePoint and
  Excel ([Microsoft 365](microsoft-365.md)) — each named on `/start` and used
  by agent tools and the team calendar, never by the import. A connection
  without `Mail.Read`, or with it blocked, imports nothing. Gmail uses the
  same adapter-declared polling path only when no Pub/Sub topic is configured.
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
- Agents read a person's imported Slack messages through three explicit-grant
  builtins (`packages/runtime/src/builtin-slack-tools.ts`,
  `worker/src/run/pa-tools/slack-tools.ts`): `slack_conversations_list`,
  `slack_messages_search` and `slack_thread_read`. They read the `CommsEvent`
  store for the acting person's own Slack connections in the run's team (a
  disconnected one excluded), each message at its latest version with deleted
  messages left out, and stamp the owner's `user` scope in the run's
  disclosure sink before returning anything. They are withheld from ticket
  work (`TICKET_WORK_PERSON_TOOL_IDS`). Slack's channels and members are not
  Nessie's, so an empty `channel_find` or `people_search` ends by naming
  `slack_conversations_list` or `slack_messages_search` (`slackLookupPointer`).
  It does so only in a run that holds that tool, for a person with Slack
  connected in the team, and reads no Slack content.
- `slack_message_post` (`worker/src/run/pa-tools/slack-post.ts`) posts a
  message, or a thread reply, as the person with the user token's
  `chat:write` scope. Both exist only once the operator has enabled posting
  (see [Posting to Slack](#posting-to-slack)). It carries `requiresApproval`, so every call joins
  `STRUCTURALLY_APPROVAL_GATED_TOOL_IDS` and asks the person whatever the
  policy says; the approval proof is bound to the call's arguments
  (conversation, thread and text), so other text needs a new approval. Its
  card shows that conversation, thread and the whole text open, from the one
  provider-write table (`describeProviderWrite`,
  `worker/src/run/execute/provider-write-approval.ts`). It
  posts only in a conversation the person's own connection in the run's team
  imported, refuses before Slack is called (and before the token is opened)
  when the connection's granted scopes lack `chat:write`, which every
  connection made before the scope was requested does, and asks for a
  reconnect then and when Slack answers `missing_scope` or a revoked token
  (which also marks the connection for reauthorization). It is never retried:
  an unclear answer may mean the message was posted, and it says so.
- Chat-first: the `comms_connect_card` PA tool drives connect;
  `/settings/accounts` is the secondary UI, where each connection is a row of
  the one accounts list ([accounts](accounts.md)) and opens its account page
  (`/settings/accounts/comms:<id>`); the Google Workspace, Microsoft 365 and
  Slack integration pages (`/admin/apps/integrations/<slug>`) start the same
  sign-ins. Google setup now links to Personal → Google (`/settings/google`),
  whose account detail reuses the shared account surface; see
  [Google Workspace](google-workspace.md). Authoritative spec:
  [docs/plans/2026-07-21-individual-communications-connector.md](../plans/2026-07-21-individual-communications-connector.md).

### Posting to Slack

Slack refuses a sign-in that asks for a scope its app registration does not
list, so asking for `chat:write` before the registration lists it would break
every Slack sign-in, reading included. Posting is therefore off until the
operator turns it on:

- **Setting:** `NESSIE_SLACK_POSTING_ENABLED` (config
  `integrations.slackPostingEnabled`), `true` or `false`. Unset, it is
  `false`; any other value stops the process.
- **Enforced** in two places. The Slack start asks for `chat:write` only when
  it is on (`getCommsOAuthConfig` in `api/src/services/comms/oauth-config.ts`,
  which every start reads with the setting). When it is off, runs never admit
  `slack_message_post` (`operatorWithheldToolIds` in
  `worker/src/run/execute/operator-withheld-tools.ts`, added to the withheld
  set in `run-setup-toolset.ts`), and a call that reaches the tool anyway is
  refused with one sentence: the Nessie operator has to enable posting first.
  The three read tools are unaffected.
- **Shown** at request time: `GET /api/v1/comms/providers` publishes it
  (`slackPosting`), and while it is off the Slack page (`aboutUntilEnabled` in
  `admin/src/pages/admin/integrations/integrations.ts`) and its Verified shelf
  card say posting is not available yet. The Slack row on Apps comes from
  `packages/nessie-apps/apps/slack.json`, written by `sync:apps` only when its
  content changes, so its copy is true in both states: agents post once
  posting is switched on and the person approves.

**Turning it on**, in this order:

1. In the Slack app registration (api.slack.com/apps → the Nessie app → OAuth
   & Permissions), add `chat:write` under **User Token Scopes** and save. Slack
   may ask to reinstall the app to the workspace; do so.
2. Set `NESSIE_SLACK_POSTING_ENABLED=true` for the API and the worker, and
   redeploy so both read it.
3. People reconnect Slack on the Slack page. A connection made before this has
   no `chat:write`, so its posts are refused with a request to reconnect.

Turning it off again, with a redeploy, stops new sign-ins asking for the
scope and withholds the tool; connections that hold the scope keep it at Slack
but cannot post through Nessie.

Pinned by `api/test/comms-oauth-config.test.ts` (the scope is requested only
with the setting on), `worker/src/run/execute/operator-withheld-tools.test.ts`
(the tool is admitted only with it on), `worker/src/run/pa-tools/slack-post.test.ts`
(the refusal when off), `packages/config/test/slack-posting.test.ts` and the
Slack steps of `test:e2e:verified-connectors` (the page and card in both
states).

### Google and Microsoft scopes are capability catalogs, and the checks fail closed

Microsoft's catalog (`packages/schemas/src/microsoft-capabilities.ts`) and its
chokepoint (`selectUserMicrosoftConnection`) follow the same rules; they are
stated in [Microsoft 365](microsoft-365.md). The Google rules follow.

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
