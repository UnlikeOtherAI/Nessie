# Commercial access verification

The product policy is [Pricing](../Pricing.md). UOA owns all commercial facts;
the Nessie company meter contains only its byte counts, revision and measurement
timestamps. No price, subscription, trial, payment or credit balance is copied.

## Company content measure v1

The checked-in `packages/runtime/src/company-content-*.ts` inventory classifies
every Prisma model. Customer rows are grouped by communications, documents,
automation, configuration and connected working content; excluded models are
identity/authentication, grants/relationships, transport/queue machinery,
operational/accounting evidence, inference indexes/catalogues and platform
records. A schema classification test rejects an unreviewed new model.
Each content entry explicitly lists its company ownership path. Nullable
agent/workflow trigger ownership uses the owning agent before the installation;
unowned platform agents are not charged to any customer. Run ownership always
follows its conversation, never its optional funding subscription.

One row contributes the UTF-8 byte length of PostgreSQL's `to_jsonb(row)::text`
serialization, under UTC. This includes its persisted envelope and generated or
indexed text projections because they occupy separate durable customer rows.
Binary columns are removed from that JSON and contribute their raw octet length,
avoiding hexadecimal duplication. Every row is counted once; archived,
soft-deleted and hidden history is retained and counted. Blob metadata is not
another copy of file bytes: FileService counts the original and thumbnail
through its signed event ledger, and the database trigger updates an indexed
company counter atomically with each event. No request sums that whole ledger.
Narrower operational storage limits retain their separate scoped ledger sums.

The additional database measurement runs at most once per company per day.
Workers claim due rows with `SKIP LOCKED`, a ten-minute recoverable lease and
an opaque token. A five-minute bounded repeatable-read transaction measures
all content at one snapshot. Uploads do not hold or wait on that scan's row
locks. A final conditional write accepts only the still-current lease token
and a newer measurement time; interrupted, failed or stale scans cannot write
zero or overwrite a successful measurement. A failed scan leaves the previous
complete snapshot available with its actual measurement timestamp. The effective
company total is that snapshot plus the current immediate blob counter.
Missing initial measurement is unknown, not a fabricated zero database total.

Run focused server checks through Turbo, with `DATABASE_URL` exported:

```sh
pnpm exec turbo run test:commercial-access --filter=@nessie/runtime --concurrency=2
```

The storage migration must be applied first. Use a dedicated migrated database
for recovery and concurrent admission evaluations. UI journeys run headless
locally and never enter CI. Record actual results and remaining coverage with
the final implementation; this guide alone is not evidence of passing checks.
