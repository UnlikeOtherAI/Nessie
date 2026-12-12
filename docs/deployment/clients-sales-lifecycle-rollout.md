# Enable Clients lifecycle queues for a team

Teams present at upgrade use the legacy queues until reconciliation and verification are complete. New teams start with lifecycle queues enabled because their first message passes through the new receipt and relationship triggers. In every team, a conversation opened by an Outbox send after the upgrade stays out of the Inbox until the customer replies ([what the Inbox lists](../standards/clients-conversations.md#what-the-inbox-lists)); reconciliation also marks unanswered sends from before the upgrade. Run the worker command against the team's database with its usual `DATABASE_URL`. The checkpoint, the relationship attachments and the receipt updates commit together for each batch.

```sh
pnpm --filter @nessie/worker clients:lifecycle-rollout status --team-id "$team"
pnpm --filter @nessie/worker clients:lifecycle-rollout batch --team-id "$team" --limit 50
```

Repeat `batch` until `phase` is `complete`. Each call examines up to 500 source rows. The second pass takes fresh high-water marks and reconciles changes made during the first pass. Batch failures retain the previous checkpoint. If an active send or edit holds a source row, the worker backs off and retries. Run another batch if contention persists. Repeating a completed batch returns its checkpoint.

Compare the team's legacy queues with the candidate reads under representative channel grants. Check replied outreach, outstanding sends, restricted stage counts and old item links. Measure queue page and summary latency against the team's rollout targets. Supply a reference to those results and the revision returned by `status`.

```sh
pnpm --filter @nessie/worker clients:lifecycle-rollout enable --team-id "$team" --revision "$revision" --evidence "$report"
pnpm --filter @nessie/worker clients:lifecycle-rollout rollback --team-id "$team"
```

Rollback clears the read switch immediately and invalidates outstanding enable commands. The checkpoint, draft history, canonical messages and receipt decisions survive a rollback. To enable again, read the new revision and verify the queues.

Legacy mailbox sync sometimes omitted a sender or provider timestamp. Imported mail or a message with ambiguous identity can keep its conversation visible while a wait remains open. A stored delivery timestamp establishes an upper bound for an accepted send. Where only the provider acknowledgement survives, the first verification time bounds acceptance. Historical item settlement times cannot establish which send preceded a reply.

To exercise the upgrade on a dedicated database, apply `api/prisma/upgrade-fixtures/sales-lifecycle/legacy.sql` with `psql -v ON_ERROR_STOP=1` immediately before `20261121190000_outbox_content_history`. Deploy the remaining migrations, then run `verify.sql` from the same fixture directory. It checks a one-row batch, a reply arriving between passes, denied premature cutover, stale enable after rollback, old message content and outstanding waits.

## Queue performance

Create a separate fully migrated PostgreSQL database named `lifecycle_perf_<suffix>`. Load `queue-load.sql` from the same fixture directory with `psql -v ON_ERROR_STOP=1`. From the repository root, run `node --import tsx api/prisma/upgrade-fixtures/sales-lifecycle/benchmark.mjs` with that database's `DATABASE_URL`. The script measures the application queries, prints their execution plans with buffer counts and rolls back each write sample.

On Minis, PostgreSQL 16.16 held 100,000 current items, one million historical messages, 4,000 contacts and 20 sending accounts. Over 21 warmed samples, p95 was 50 ms for the first 50 cold items, 34 ms for the next page, 44 ms for a sparse stage and 62 ms for a reader restricted to one account. The combined sidebar took 164 ms and the ordinary status queue took 81 ms. A draft edit took 3 ms, an accepted send and settlement 18 ms, and a qualifying reply 9 ms at p95. These measurements exclude provider and model latency.

The dense first page read 51 ordered entries using `outbox_team_waiting_queue` (54 shared buffer hits). For the sparse stage, the planner selected eight matching relationships and read 25 items per relationship using `outbox_current_relationship_queue`. Those two indexes occupied approximately 11 MiB and 9.4 MiB on this fixture. Recheck the plans when a team's stage distribution or channel access differs materially.
