# Database growth and the route to Aurora and Iceberg

Nessie can start on ordinary PostgreSQL 17 and S3-compatible object storage.
Aurora is a later PostgreSQL hosting choice; Apache Iceberg is a table format
for archived and analytical data. They solve different problems. Neither is
required just because the application moves off the shared staging machine.

This is an operator guide. It adds no member-facing capability and does not
enable message archival or change retention.

## What to measure before buying capacity

The shared Hetzner staging host is not a production capacity test. Measure the
dedicated deployment under representative concurrent runs, including streaming,
mail arrival, search, attachment extraction and reconnects. Record database CPU,
I/O latency, connection use, lock waits, slow-query time, table/index growth,
autovacuum progress, oldest runnable queue age and API latency. Separate inference
wait time from database time. See the
[resource monitoring plan](../plans/2026-10-14-portable-resource-monitoring.md).

Increasing API and worker counts also increases connections: each process can
own both a Prisma pool and a raw PostgreSQL pool, plus dedicated listeners.
Budget their maxima, including overlapping old/new replicas during rollout,
migrations and operator access, against the database connection limit. Start
with bounded replica counts and `NESSIE_DB_POOL_MAX`; raising `max_connections`
without checking database memory is not a capacity plan.

Keep expired operational rows and completed queue history under explicit
retention policies. Diagnose slow queries and missing indexes before buying a
larger database. Historical message size alone does not establish the bottleneck.
Read replicas do not accelerate queue claims or other writes, and the current
application does not automatically route reads to replicas.

## The portable contract

- PostgreSQL 17 with `vector`, `pg_trgm` and `pgcrypto`; verify the exact target
  engine and extension versions before selecting an instance. Migrations use
  these extensions. The migration role needs permission to install them.
- One writable database for product state, queue claims, transactions and
  realtime notifications. Keep `LISTEN/NOTIFY` and session advisory locks on
  session-preserving connections. Do not put a transaction pooler in front of
  all connections. RDS Proxy can pin sessions for these operations; it is not
  an automatic connection-capacity fix.
- Private database connectivity and verified TLS for managed databases. Exercise
  both Prisma and the raw PostgreSQL client with the target CA configuration;
  testing `psql` alone does not verify the application clients.
- `DATABASE_URL` and `NESSIE_DB_URL` must identify the same writer. Every migration,
  reconciliation, readiness check, backup and restore must use that target too.
  The existing Compose redeployer queries its local `nessie-postgres` service:
  changing only the application environment is **not** a remote-database migration.
- Uploaded bytes live in object storage with stable keys. The API and workers
  share the bucket, endpoint, region and credentials. Keep buckets private;
  authorisation stays in Nessie, including signed download issuance.
- Retain encryption key versions needed to decrypt existing data, the internal
  service secret and required integration credentials through migration. UOA
  remains the identity authority; database relocation is not an identity import.

Provider references: [Aurora PostgreSQL migration options](https://docs.aws.amazon.com/rds/latest/auroraextendedcontent/aurora-features-migration.html),
[Aurora extension support](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraPostgreSQLReleaseNotes/AuroraPostgreSQL.Extensions.html),
and [RDS Proxy session pinning](https://docs.aws.amazon.com/AmazonRDS/latest/AuroraUserGuide/rds-proxy-pinning.html).

## Backups are a launch requirement

Choose and document an RPO (maximum acceptable data loss) and RTO (maximum
recovery time). A daily managed backup or periodic `pg_dump` does not imply
point-in-time recovery. For a tighter RPO, configure the provider's supported
PITR or continuous WAL backup and prove recovery to a selected timestamp.

Keep an encrypted portable logical backup outside the database's failure
domain, in addition to provider snapshots. Store its decryption material in a
separate recovery location. Include the encryption key ring, required host or
platform configuration and an object-storage inventory in the recovery procedure.
Versioned uploads need a separate deletion/retention policy; versioning alone
does not protect against an account-wide compromise.

Rehearse restore into an isolated database and isolated runtime, with outbound
mail, webhooks, billing and inference disabled. Confirm schema/migration history,
extensions, representative content decryption, object retrieval and queue
recovery. A successful backup command does not prove a usable backup. Alert on
failed backups and on the age of the last successful backup.

The [credential-authority cutover](server-codex-retirement.md) overrides ordinary
rollback: retain the external compatibility floor and reapply retirement to an
older restored database before any runtime starts. Never restore an older floor
over the current protected floor or reactivate retired credential holders.

## Moving to Aurora PostgreSQL

Use a rehearsed maintenance-window migration while the database is small.
Do not add continuous replication infrastructure until measured downtime makes
it necessary. The following sequence also applies to a managed Scaleway target.

1. Provision an isolated target on a compatible engine, using private connectivity.
   When the application stays on Scaleway, establish private cross-cloud routing
   and measure latency and transfer cost first. Moving the application and database
   together may be simpler than keeping a chatty database connection across clouds.
2. Verify extension availability, privileges, collation, connection limits and
   TLS in a rehearsal. Use PostgreSQL client tools compatible with the source
   major version. Create a fresh destination database; do not restore over live
   data. Restore a custom-format dump with ownership and ACL restoration disabled,
   then apply explicitly reviewed target roles and permissions.
3. Run the same exact verified release's migration and reconciliation commands
   against the target. Preserve `_prisma_migrations`; never mark failed migrations
   applied to force progress. Follow [upgrade paths](upgrade-paths.md).
4. Rehearse active-run recovery, queue claiming, realtime delivery, vector search,
   attachment reads and sign-in. Compare table counts, constraints, sequences and
   sampled content/checksums. Record restore and verification duration.
5. At cutover, stop admission and drain/stop **all** source writers: APIs, workers,
   listeners, scheduled jobs, integration receivers and administrative tools.
   Preserve queued work and checkpoints. Confirm no remaining writer sessions,
   then take the final consistent dump and restore it to the prepared empty target.
6. Repeat the target checks, update every runtime and operational database target,
   and start the verified release under the existing compatibility floor. Confirm
   readiness and representative user journeys before reopening admission.
7. Keep the source stopped and access restricted during the agreed recovery window.
   Before target writes begin, rollback can reopen the verified source. After
   target writes begin, switching back loses those writes: reconcile them through
   a planned migration or recover forward. Never run two independent writers.

For larger databases, evaluate PostgreSQL logical replication or AWS DMS with
an explicit plan for DDL, sequences, large objects, extension objects, replication
lag and the final write fence. Replicating tables alone does not complete cutover.
Rehearse failover and listener reconnects separately from the migration.

## Moving uploaded bytes

Copy objects to the destination S3 bucket while retaining keys, content types
and application metadata. Produce an inventory with byte counts and checksums;
an S3 ETag is not always a content hash. Copy again under the final write fence
and reconcile changes and deletions. Verify downloads through Nessie's access
checks and any signed URL/CORS path before switching both API and workers.
Keep the source readable for the agreed rollback window, then remove it under
the retention policy. Budget cross-provider egress before the copy.

## Adding Iceberg later

Iceberg is not an S3 cold-storage class and does not replace PostgreSQL for
interactive conversations, queues or transactional state. Athena's Iceberg path
uses data in Amazon S3 and the AWS Glue catalog; creating a Scaleway bucket alone
does not make an Athena-queryable archive.

The first phase should export historical data without deleting PostgreSQL rows.
Use Parquet with stable record IDs, organisation/team IDs, timestamps, schema
versions and a manifest of counts and checksums. Make each export repeatable
without duplicates, and apply current authorisation at query time. Avoid one
tiny file or partition per message or user.

Before removing any hot data, implement and verify:

- An archive catalog and an authorised retrieval/restore path reachable from the
  relevant conversation or operator surface. "In a bucket" is not reviewable.
- A dependency audit of messages, runs, audit records, attachments, memory and
  disclosure records. Preserve referential integrity and references across tiers.
- An explicit retention policy, legal holds where required, and deletion that
  reaches exports, Iceberg snapshots, orphan files and object versions. Snapshot
  expiry is a separate operation from removing a row in the current table view.
- Export verification and a committed archive receipt before any eligible source
  data is removed. Interruption must resume safely without losing or duplicating
  records. Backups and archive retrieval must be tested independently.

When moving an established Iceberg table between stores, migrate or rewrite its
catalog and file locations using supported tooling. Copying its files alone can
leave metadata pointing at the old bucket. No automatic archive deletion or
Iceberg runtime is implemented by this deployment work.

References: [Athena Iceberg support](https://docs.aws.amazon.com/athena/latest/ug/querying-iceberg.html)
and [Iceberg maintenance](https://iceberg.apache.org/docs/latest/maintenance/).
