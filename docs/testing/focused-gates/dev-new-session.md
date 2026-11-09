# Dev New session checks

Back to [focused gates](../focused-gates.md). The contract is
[Starting a session](../../standards/dev-section.md#starting-a-session).

Run the database suites through Turbo or the package's own runner with
`DATABASE_URL` exported; without it they skip and pass with no coverage.

| What | Command |
| --- | --- |
| Who is answered, the reviewed folders, the bound choice, the outcome read, and owner-only input, interrupt and Close on an assistant-owned session | `pnpm exec turbo run test --filter=@nessie/executor-manage` (`test/executor-session-start.test.ts`) |
| One message and one run with the exact prepared call, the same id repeating it, and every refusal writing nothing | `node --test --import tsx test/executor-session-starts-postgres.test.ts` in `api/` |
| The payload call on a fresh run is claimed exactly as written | `node --test --import tsx src/run/execute/prepared-card-call.test.ts` in `worker/` |
| The form, the session it opens, follow-up, interrupt, Close and each stopped start, at 1280 and 390 px | `pnpm --filter @nessie/admin test:e2e:dev` (local, headless, never CI) |

The real flow needs a deployed server and the owner's signed-in Codex on an
installed Nessie Computer; these checks do not stand in for it.
