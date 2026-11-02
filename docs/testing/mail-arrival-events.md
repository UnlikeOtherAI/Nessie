# Mail arrival events

Mail arrivals use IMAP IDLE, Gmail Pub/Sub or Graph change notifications. Every
account also retains a separate reconciliation poll, default ten minutes. Its
existing account page owns the optional 1–1440 minute interval; personal owners
and selected-team managers can edit it. The PA and Agent Designer mirror this
control through `email_account_sync_settings` on a live requesting person's
turn: omit `pollIntervalMinutes` to inspect, set integer 1–1440 to change, or
set `null` to restore ten minutes. The output includes the saved, default and
effective cadence plus the canonical account URL. UI and tool use one
`@nessie/team-admin` writer, rechecking current ownership and live selected-team
membership under the connection lock. It updates only the interval and its
audit entry; credentials, cursors, incoming actions and approvals retain their
existing state. No new agent access is implied.

Unattended automation excludes Gmail's SPAM/TRASH labels and Graph's Junk folder
ID, resolved through its well-known `junkemail` endpoint rather than a localized
folder name. Connector placement reads return real provider folder IDs and a
default exclusion flag, without message content. Intake folder IDs remain
transient rather than being copied into receipts; routing uses this same seam.
Fan-out, delivery retry and queued run admission re-read current provider
placement after checking the mailbox's owner and private destination authority;
mail moved to Spam while queued cannot start inference or an agent read under
the default policy. Temporary provider placement failures retain the durable
wake for retry, and disabled triggers cannot start queued inference. Private
IMAP arrivals use IDLE for INBOX and bounded reconciliation for other folders.
Each folder establishes its own ownership- and UIDVALIDITY-scoped baseline;
history before that baseline never becomes an arrival. Explicit user mailbox reads and searches keep
their existing scope. This is provider metadata, not a meaning or marketing
classifier; relevance and proposed drafts remain model-judged. Provider contracts:
[Gmail message labels](https://developers.google.com/workspace/gmail/api/reference/rest/v1/users.messages)
and [Graph well-known folders](https://learn.microsoft.com/en-us/graph/api/resources/mailfolder?view=graph-rest-1.0).

Shared-folder arrival import uses a machine-only, exclusive UID allocation:
`{folder, uidFrom, uidUntil, uidValidity}`. Listing and body reads clip every
provider request to that allocation; continuation cursors bind the same folder
and bounds. A changed UIDVALIDITY stops the old allocation rather than falling
back to mailbox history. This is the transport seam for the existing mailbox
folder settings and Clients responder, not a separate agent wake path.

## Deployment

API and worker receive the same host-only environment through production
Compose's existing `.env` `env_file`:

- `NESSIE_COMMS_GOOGLE_PUBSUB_TOPIC`: fully-qualified Pub/Sub topic in the Google
  OAuth client's project. Grant `gmail-api-push@system.gserviceaccount.com` only
  the topic's Publisher role.
- `NESSIE_COMMS_GOOGLE_PUBSUB_AUDIENCE`: exact push audience, normally
  `https://api.nessie.works/api/comms/webhooks/google`.
- `NESSIE_COMMS_GOOGLE_PUBSUB_SERVICE_ACCOUNT`: dedicated authenticated push
  service-account email. Create the push subscription with this identity and
  audience; grant Pub/Sub's service agent token creation only on that identity.
  No service-account keys are required. The receiver verifies Google's RSA JWT,
  issuer, audience, expiry, verified email and exact push identity. JWKS refresh
  is bounded even for unknown signing keys or upstream failures.
- Native Microsoft uses the existing `NESSIE_COMMS_MICROSOFT_CLIENT_ID` and
  optional secret, plus HTTPS `NESSIE_API_PUBLIC_URL`. The receiver is
  `${NESSIE_API_PUBLIC_URL}/api/comms/webhooks/microsoft`, for notification and
  lifecycle challenges. Existing delegated Mail.Read/ReadWrite consent is
  required; watch setup requests no broader scope.

Gmail push decodes decimal string history IDs and the safe JSON integers seen in
real deliveries, normalizing both to strings. Large string IDs retain their
precision; fractional, unsafe numeric and malformed IDs are rejected. A push
history ID remains a wake hint and never replaces the saved sync checkpoint.

Watches initialize even before the first sync timestamp and renew automatically
(Gmail daily, Graph before expiry). Graph clientState is checked against its
retained subscription nonce. Lifecycle notifications request recovery; a lost
create result can recover an existing subscription for the same receiver and
resource. Native OAuth setup and Sync now establish arrival checkpoints, not a
full mailbox import. Gmail uses the active watch historyId or the profile's
current historyId without calling messages.list. Graph starts delta queries
with a receivedDateTime cutoff captured before folder discovery, retains it
across opaque continuations and excludes older read-state change records.
Legacy pending/running/failed connection-level native history jobs recover in
place with the same row IDs; Gmail retains a saved historyId but strips list
pagination. Completed Graph delta checkpoints continue from their opaque links
with the original monitoring cutoff, rather than discarding the catch-up gap.
If a legacy final page committed before connection completion, its delta link
is retained with a current cutoff so old read-state records cannot become arrivals.
Resource-scoped explicit historical imports and chat-provider
history remain inert and keep their checkpoints. Expired native arrival cursors
recover only the received-time gap from the last successful sync, with a
24-hour overlap clipped to the original monitoring baseline. Gmail retains a
separate recovery cursor while paging a bounded after: query, then pulls history
from the checkpoint captured before that scan. Graph uses the bounded receipt
time in its delta cutoff. Existing receipt IDs suppress duplicate arrivals.
An account with no successful baseline establishes its first current baseline;
mail before that baseline is not claimed as delivered. Each native page commits
its content-free receipts, durable arrival queue items and checkpoint together.
Enqueue failure rolls back the page for retry; UI invalidation occurs afterward
and cannot consume an arrival. A database fault-injection test covers queue
failure, unchanged cursor, receipt rollback, retry, realtime outage and dedupe.
UOA-owned connections require the existing stored subject/epoch and a live
exact-team entitlement before new use and renewal; unavailable authority fails
closed. IMAP sockets keep the existing TLS/address protections and expiring DB
ownership. Servers without IDLE use the recovery poll.

An IMAP arrival adapter receives only the account, captured owner/team, receipt
identifier and allocated UID range (`uidFrom` inclusive, `uidUntil` exclusive,
`uidValidity`). Initial baselines, UIDVALIDITY resets and count-only changes do
not emit arrivals. Adapters must separately authorize their private destination;
the listener never chooses an assistant or grants mailbox access.

## Focused checks

Use an exclusive migrated database and export `DATABASE_URL`; run on Fedora or
Maxis with bounded concurrency. These tasks build their prerequisites through
Turbo and exercise real Postgres rows, leases, queue dedupe, account settings
authorization, watch initialization and content-free receipts:

```sh
DATABASE_URL=… pnpm exec turbo run test:mail-events --filter=@nessie/api --filter=@nessie/worker --filter=@nessie/team-admin --concurrency=2
DATABASE_URL=… pnpm exec turbo run test --filter=@nessie/agent-mail --filter=@nessie/comms-google --filter=@nessie/comms-microsoft --concurrency=2
```

The protocol tests use real loopback sockets only through the protocol handshake
seam, never an address-validation bypass. JWT tests sign fixture RSA tokens and
check unknown-key fetch bounds. Graph tests cover nonce checks, expiry, removed
subscription recreation and ambiguous-create recovery. Startup regressions use
real Postgres rows and provider-shaped HTTP responses to exercise first sync
before watch, legacy queue handling, failed/running startup recovery, resource
import isolation, retained job IDs, no messages.list backfill, new arrival
receipts, replay dedupe and bounded expired-cursor gap recovery (including an
arrival during the recovery scan and exclusion of mail before monitoring).
Gmail multi-page recovery preserves its baseline and list token through retry,
then switches to history pagination; RFC Date never admits a recovery arrival. Graph checks prove a
fresh received-time cutoff survives paging and admits mail during discovery.

Gmail messages can be deleted after a list/history reference was issued but
before its body is read. A message-read 404 advances that same page: incremental
history emits one tombstone per missing message, while historical and bounded
recovery lists skip it. Authentication, rate limits, transport failures and an
expired history cursor retain their normal failure/recovery behavior. This lets
a blocked sync job resume from its saved checkpoint without deleting the job or
discarding later arrivals. Connector regressions exercise all three page paths.

For the account UI, run the existing Vite dev loop with this worktree's ports,
then the local-only headless journey:

```sh
NESSIE_API_PORT=… NESSIE_ADMIN_PORT=… pnpm --filter @nessie/admin test:e2e:mail-sync-settings
```

A fresh checkout needs the admin's `@nessie/client-core` dependency built first:
`pnpm exec turbo run build --filter=@nessie/client-core --concurrency=2`.
The headless journey uses the dev server; it does not build an admin bundle.

The real admin renders at 1280px and 390px with intercepted API fixtures. It
checks save, reload, reset to default, failed-save feedback with the previous
interval preserved, read-only access, overflow and screenshots.
Browser suites never run in CI. This proves the settings flow; production
acceptance separately checks live listener/watch rows, a controlled new email,
exact owner/team delivery, duplicate replay and the independent backup poll.
An unconfigured Microsoft tenant is a prerequisite blocker for live Outlook
acceptance, even when protocol tests pass.

Saved Personal Assistant mail tasks use the focused headless
`pnpm --filter @nessie/admin test:e2e:agent-triggers --personal-assistant-only`
journey. It verifies the existing conversation doorway, owner-only destination,
Instructions and exact account filter at both widths. The API mail-events gate
also verifies that clearing Instructions persists without changing launch identity;
the worker gate checks saved tasks retain exact arrival references and stale
ownership retries settle automatically.

On 2026-10-12, Fedora's isolated `nessie_mail_events` database passed API 3/3,
worker 16/16 and team-admin 2/2 focused checks with zero skips. The same checkout
passed agent-mail 158/158, Gmail 66/66 and Microsoft 15/15 protocol/provider
checks, rebuilt the worker and passed strict lint over changed files. The local
headless account journey passed at both widths. These checks cover the source
tranche; integrated revision and live-provider acceptance remain separate.

On 2026-10-13, startup recovery at code revision `2645c6b2a` passed Fedora's
exclusive `nessie_mail_startup` database gate: API 6/6 and worker 34/34, with zero
skips. Gmail passed 67/67 and Microsoft 17/17 provider checks, also with zero
skips. Strict lint passed all changed TypeScript files; API and worker typecheck
completed 36/36 Turbo tasks, and the worker build completed 33/33. The checks
include same-row implicit history recovery, receipt-time bounded cursor recovery,
list pagination retry, retained Graph delta checkpoints, and injected arrival
enqueue failure that rolls back both receipt and cursor before one successful
retry. No UI changed in this follow-up. These are source and provider-fixture
results; deployment and controlled live arrival acceptance remain separate.

Sources: [IMAP IDLE](https://www.rfc-editor.org/rfc/rfc2177),
[Gmail push](https://developers.google.com/workspace/gmail/api/guides/push),
[authenticated Pub/Sub push](https://cloud.google.com/pubsub/docs/authenticate-push-subscriptions),
[Graph lifecycle recovery](https://learn.microsoft.com/en-us/graph/change-notifications-lifecycle-events),
[Graph message delta filters](https://learn.microsoft.com/en-us/graph/api/message-delta?view=graph-rest-1.0).

Folder policy, private/team account admission and compose cancellation have a
focused server gate: `DATABASE_URL=… pnpm exec turbo run test:mail-product
--filter=@nessie/api --filter=@nessie/team-admin --concurrency=1`. The API gate
uses a migrated exclusive database and checks that Cancel writes no response
message or run, Send dispatches the exact human form once, identical retries
reuse the durable action, changed retries fail and revoked accounts cannot send. Provider protocol suites cover additive IMAP Seen and Gmail
UNREAD removal; ordinary agent read paths remain PEEK/GET.

Run `@nessie/admin test:e2e:mail-sync-settings`, `test:e2e:connected-mail` and
`test:e2e:email-addresses` locally and headless. The account journey checks
folder-action defaults and persistence at 1280 and 390 pixels. The compose
journey renders the same canonical mail form, verifies one explicit Send
preserves the edited message without a second approval, and checks Cancel closes
it without posting a message or creating a continuation.

Shared Review destinations use the existing event engine and current selected
reader. The focused worker `test:mail-product` setup regression creates a real
queued arrival after editing the same trigger into a readable, already-bound
project channel, then proves one canonical run and repeated receipt admission.
Revoked binding or No action refuses the queued run. This adds no private PA
consent, source disclosure grant or second incoming subscription; see
[email trigger setup](../standards/email-triggers.md).
