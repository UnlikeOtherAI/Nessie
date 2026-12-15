# Clients channel-agent access

Export an exclusive migrated `DATABASE_URL`, then run:

```sh
pnpm exec turbo run test:clients-channel-access --filter=@nessie/api --concurrency=1
```

The gate uses real PostgreSQL, encrypted original-assurance custody and human
admission, with a fixture for UOA HTTP. It covers admin role saves and fresh
readback, missing or revoked assurance, live member and team refusals, channel
manager authority, Outbox catalog membership, preparation and read-only send
admission. It never sends a message.

The paired channel fixture starts a real HTTP server, approves and redeems
device codes, and calls `/mcp` with the resulting credentials. It reads
changes back through the channel API and uses a fixture provider for Meta
and Microsoft consent. Set `NESSIE_CHANNEL_FIXTURE_PORT` to run it on a
fixed local port and pass `--env-mode=loose` to Turbo.

The local headless `pnpm --filter @nessie/admin test:e2e:outbox-real -- --prepare-only`
journey uses the real API/worker and admin with scripted inference. It saves an
On request role, asks the agent to prepare, opens its card and review list, and
leaves every message for human review. It never presses Send or Schedule.
See [Clients Outbox](../../standards/clients-outbox.md#verification).
