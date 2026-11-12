# Connected tickets, recipients and source recovery

The owning surfaces are the ticket dialog, project Settings → People, and
Board settings → Connected sources. Open a ticket from its board; open source
settings from Configure → Board settings or the source's sync remedy. These
changes retain those controls and their existing layout.

## Contracts

- Human assignees, owners, person-field values and project grants use
  `prepareProjectRecipientAdmission`. Bound organisations use the existing
  opaque team-membership snapshot, prepared as the original actor against the
  exact team and consumed again in the write transaction. A stale local UOA
  membership never admits a target. An unavailable roster fails closed. Local
  installs require active local organisation membership and selected-team
  membership. The former Boolean `assignmentMember` override is removed.
- Ordinary connected-ticket write-back projects the accepted provider response
  under the item and original-authority locks before recording its fingerprint.
  Echo and unchanged fingerprints suppress repeated activity, not projection;
  polling repairs already-stale content. Move and assignment callers retain
  their guarded workflow writes. Detail history hashes the saved provider text.
  Managed Linear boards retain their separate outcome-receipt flow.
- Refresh rereads the epoch's credential after claiming it. Saving a refresh or
  retiring a rejected grant requires the same live claim, ciphertext generation
  and original authority epoch. A completed refresh is reused. Omitted replacement
  refresh tokens retain the old token. Transport errors, rate limits and provider
  server failures propagate to retry; only an authentication rejection or OAuth
  `invalid_grant` requires reauthorization.
- Webhook admission now verifies before queueing; see [admission and compatibility](board-webhook-admission.md).
  Callback token SHA-256 and provider narrow source lookup before epochs are
  captured. Shared deliveries persist stable pages of 100 sources in one
  repeatable-read transaction. The first page's idempotency receipt prevents a
  retry from capturing newer epochs or adding a second fan-out. Failure rolls
  back all pages. Workers select only captured source IDs and still verify the
  signature/token and original epoch. The forward migration
  `20261112061000_board_crm_webhook_lookup` adds lookup indexes only.
- Provider description and container reads finish before attachment writes.
  After authority consumption, the project lock serializes field reuse and
  source creation in one transaction. A failed source insert rolls back its
  newly created fields; an existing differently typed definition is not replaced.

## Focused checks

On Maxis, install dependencies, generate Prisma and migrate a dedicated test
database. Export its `DATABASE_URL` and `TZ=UTC`. Run sequentially through Turbo:

```sh
pnpm exec turbo run test:board-source-authority --filter=@nessie/team-admin --concurrency=1
pnpm exec turbo run test:board-source-authority --filter=@nessie/worker --concurrency=1
pnpm exec turbo run test:board-source-authority --filter=@nessie/api --concurrency=1
pnpm exec turbo run test:ticket-source-work --filter=@nessie/team-admin --concurrency=1
```

The new database suites are `project-recipient-admission-db`,
`board-source-refresh-db`, `board-source-attachment-db` and
`board-source-webhook-routing-db`. Existing write-back tests cover normalized
content, stale fingerprints and duplicate events; webhook-secret fakes evaluate
the actual source, token and container predicates. API webhook tests retain
intake idempotency and original epochs across reconnect.

Also run scoped lint, typecheck and build for team-admin, API and worker; the
worker build is required before using its embedded dev runtime. Run the existing
project-member, task-field, client-task and ticket-assignment regressions through
the ordinary Turbo package tests. Old fixtures that represent UOA admission with
local copied memberships must use original authority and canonical rosters; do
not restore local authority to make them pass. Verify the forward migration on
both a fresh and upgraded database. No native source or packaging changed.

## Hands-on verification

Use a test provider/account and the actual browser doorways:

1. Edit a connected ticket's title, description and deadline, reload, and sync.
   Compare with the provider's accepted values, including normalization. Repeat
   the same webhook and confirm no duplicate activity.
2. Revoke a selected recipient upstream while People or the ticket picker is
   open. Submit the existing form. Confirm refusal leaves no project grant,
   assignment or provider write. Repeat with a valid member without local copies,
   a sibling-team member, UOA unavailable, and an unbound local install.
3. Overlap Sync now and a ticket edit near credential expiry. Simulate a temporary
   provider failure, then restore it. Confirm recovery without reconnecting.
4. With more than twenty Jira sources, edit and delete a comment on the last
   source. Confirm only its site changes, including sites sharing issue IDs.
5. Fail source attachment after its description loads, then retry. Confirm no
   orphan custom fields and one successful attachment.

Run local headless `@nessie/admin test:e2e:board-source-settings` and
`test:e2e:connected-board-sources` with the worktree's Vite server. These HTTP
fixtures supplement the real provider and database checks. Review the changed
English docs at desktop and phone widths, including one translated header;
run translations lint and the web build. Record machine, revision and observed
results. Source inspection alone does not establish any of these passes.

## On-screen controls

Source Sync/Retry/Reconnect/Add, recipient pickers and project Add are existing
clickable controls. The ticket description opens on click as well as Enter/Space.
Existing ticket titles commit on blur or Enter; there is no dedicated title Save
button in `TaskDialog.tsx`. This is reported for the requested button audit and
is not redesigned by this server-side change.
