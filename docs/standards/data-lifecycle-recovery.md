# Identity operations and trigger credentials

These mechanisms support the existing organisation/team creation dialogs,
automatic membership, and signed webhook triggers. They introduce no new UI or
keyboard-only control. Maintenance commands below are operator-only interfaces.

## Automatic membership receipts

Each grant claim has a fresh UUID lease token. Renewals and every settlement
match that token, an unexpired lease and the attempted state. Pacing renews at
least every 30 seconds; the caller renews again after pacing and after resolving
the original authorizer's assurance, immediately before each upstream request.
UOA requests remain bounded by the existing transport timeout. Losing the lease
stops the attempt; a late failure cannot change its successor's grant or rule health.

A completed ledger row returns `replayed_grant`, not `granted`. New successful
settlements save an audit intent and, for reconciliation, the originating run ID.
Audit delivery marks the receipt and appends the chain entry in one transaction.
An audit failure rolls back that marker, so retry can deliver without another
membership write. Reconciliation counts its own successful receipts; sign-in
grants and other runs' grants are not new grants for that run. Historical rows
retain a migration baseline for existing reconciliation totals, have no invented intent and do not generate new success events on replay.

## Provisioning intent and the unresolved upstream contract

`uoa_provisioning_operations` records a scoped operation key and request digest
before the create POST. It stores only product-operation metadata and returned
stable UOA references, never names, slugs, memberships or hierarchy. A changed
request cannot reuse the same key. Legacy success receipts remain readable
without the former 24-hour retry expiry.

The create helper saves the organisation ID before resolving its default team.
It saves a team ID before local audit delivery. Retries with both IDs only finish
the audit. Retries with a known organisation ID repeat the default-team GET.
Concurrent audit deliveries append one success entry.

There is **no verified upstream idempotency guarantee** in this implementation.
An intent with no returned IDs blocks another POST for that key, including after
response loss or process death. A process death between local intent and dispatch
can therefore also require reconciliation. This is a safety boundary, not full
automatic recovery of an unknown remote result. Never infer identity by matching
a name or slug, clear the intent to retry, or substitute a new request key.

The upstream requirement is an authenticated create-operation contract for both
organisation and team POSTs: a caller-supplied stable key scoped to the product,
actor and parent organisation; atomic binding of the key to request digest and
created IDs; deterministic mismatch rejection; replay of the original IDs after
response loss; and a read-only operation lookup with documented retention and
authorization. Confirm and test that contract before forwarding keys or enabling
unknown-outcome retries. No upstream capability is assumed or configured here.

The existing ambiguous-success route copy is held for user interaction review.
Implementation must not be described as fully delivered until that copy decision,
upstream limitation and real Create/Retry flow have been reviewed.

## Trigger signing credential migration

`signing_secret_ciphertext` holds a purpose-bound `trigger.webhook` envelope.
Creation, replacement, intake and Sentry recovery share one crypto module.
Normal readers never accept the legacy plaintext column. Both columns exclude a
trigger from bearer-key intake, so an unmigrated signed trigger cannot downgrade
to bearer authentication. Trigger response mapping still omits credentials.

Initial deployment is a drained migration, not a rolling update:

1. Stop old API and worker writers and intake. Preserve the deployment's existing
   encryption ring and retained keys outside the checkout.
2. Apply `20261112012000_data_lifecycle_trigger_credentials` and generate/build
   the candidate's Prisma client and `@nessie/team-admin` dependencies.
3. Run `node scripts/migrate-trigger-signing-secrets.mjs` with the deployment's
   database and encryption configuration. It outputs counts only. Every update
   compares the original plaintext and ciphertext, encrypts the value, and clears
   plaintext in the same database write.
4. Require exit zero, zero conflicts and zero plaintext rows before resuming the
   new services. A failure keeps the deployment stopped; repair the cause and
   rerun. Never print the credential or discard the trigger to clear a failure.
5. Exercise a correctly signed event and invalid signature through the existing
   intake, inspect its ticket and verify the stored row contains no plaintext.

Deployment orchestration must invoke this migration inside its existing drain
before intake resumes. The standalone script does not arrange that drain. This
integration is a release prerequisite. Old binaries cannot read new ciphertext;
do not roll back to them after conversion. Treat retained old backups as secrets
until their existing retention period ends; conversion cannot erase old backups.

The durable rotation inventory includes these rows. It authenticates old-key
ciphertext before rewriting under the active root and conditionally writes so a
concurrent replacement wins. Retire a root only after successful inventory
rotation and zero conflicts, as for the other encrypted stores.

## Archive-safe reviewed cleanup

The UOA authority inventory now fingerprints historical missed-call content and
human-DM labels. `normalize_uoa_copied_label` requires that reviewed fingerprint,
a bound UOA organisation, the exact eligible row and a canonical replacement.
It writes a maintenance receipt containing only references and digests, then
changes only message `content` or channel `label`. Cleanup appends a new audit
chain entry containing the reviewed and resulting digests in the same transaction;
it never rewrites a prior entry. The archive guard consumes
that receipt once in the same transaction. Any other field change, later write,
unrelated row or ordinary archive mutation still fails. Archive state, original
authority references and product grants remain unchanged. No global bypass,
trigger disablement or temporary unarchive is used by the procedure.

Apply only through the existing reviewed `scripts/uoa-authority-cutover.mjs`
workflow. Review its inventory again after this change because the digest now
covers these values. Maintenance receipt IDs and digests are evidence, not
copied profile values or authority to perform another operation.

## Historical provisioning audit labels: held migration proposal

New provisioning audit entries omit UOA-owned names and slugs. Existing chained
entries can still contain those historical copies. Do not edit or delete their
metadata: that would invalidate evidence and the original chain hashes.

Before a historical cleanup, inventory affected audit IDs and verify the full
chain without exporting names/slugs. Agree an audit-retention design with the
identity owner: a reviewed chain-segment checkpoint and restricted evidence
archive, or a versioned redaction scheme whose verifier can prove the original
commitment and subsequent removal. Define backup retention and operator access,
then test verification before/after on an isolated copy. This proposal is held;
no historical audit bytes are changed by these migrations.
