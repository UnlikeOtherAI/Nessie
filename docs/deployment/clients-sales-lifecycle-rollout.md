# Enable Clients lifecycle queues for a team

Existing and newly provisioned teams use the legacy Inbox and Outbox queues until their `teams.sales_lifecycle_ready_at` has a value. Run the worker command against the team's database with its usual `DATABASE_URL`. The checkpoint, the relationship attachments and the receipt updates commit together for each batch.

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
