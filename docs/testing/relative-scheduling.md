# Relative scheduling clock regression

The model's trailing system clock records the exact UTC run-preparation instant.
It is volatile context outside the stable anchor used by the prompt cache key.
Relative-time interpretation remains the model's responsibility.

The worker's existing `test:model-discovery` Turbo gate includes prompt history,
the clock/schedule contract and the original schedule-tool suite. Export
`DATABASE_URL` and run `pnpm exec turbo run test:model-discovery --filter=@nessie/worker --concurrency=2`.
The model-catalogue case requires an allocated migrated test database; zero skips
are required for this gate.

`prompt-clock-schedule.test.ts` freezes the clock at 21:39:26.789 UTC, reads the
actual prompt's preparation timestamp and adds an explicit ten-minute offset
to a typed one-off schedule. The real schedule tool must persist 21:49:26.789,
while the former hour-rounded 21:10 schedule is rejected. A later preparation
instant changes the trailing clock while retaining identical anchor bytes and
cache key. This is a deterministic source-contract regression, not a model
simulator or proof that a real provider interprets relative language correctly.

Production acceptance separately requires an ordinary ten-minute reminder
request, the actual tool receipt and persisted future instant, and delivery at
that instant. Reminder cancellation UI remains a separate open acceptance item.
