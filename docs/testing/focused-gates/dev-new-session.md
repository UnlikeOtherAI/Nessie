# Dev New session checks

Back to [focused gates](../focused-gates.md). The contract is
[Starting a session](../../standards/dev-section.md#starting-a-session).

Run the database suites through Turbo with
`DATABASE_URL` exported; without it they skip and pass with no coverage.

| What | Command |
| --- | --- |
| Who is answered, the reviewed folders, the bound choice, the outcome read, and owner-only input, interrupt and Close on an assistant-owned session | `pnpm exec turbo run test:executor-session-starts --filter=@nessie/executor-manage` |
| One message and one run with the exact prepared call, the same id repeating it, and every refusal writing nothing | `pnpm exec turbo run test:executor-session-starts --filter=@nessie/api` |
| The payload call on a fresh run is claimed exactly as written | `node --test --import tsx src/run/execute/prepared-card-call.test.ts` in `worker/` |
| The form on a computer's page (`/dev/computers/:executorId`, opened from its row in Dev › Machines), the session it opens, follow-up, interrupt, Close and each stopped start, at 1280 and 390 px | `pnpm --filter @nessie/admin test:e2e:dev` (local, headless, never CI) |

The real flow needs a deployed server and the owner's signed-in Codex on an
installed Nessie Computer; these checks do not stand in for it.

The browser fixture refuses an inaccessible subfolder at both widths. The
dialog names the failed folder and sends a fresh request after the person
corrects it, with the same task text.

The focused database gate is `pnpm exec turbo run test:executor-session-starts
--filter=@nessie/executor-manage --filter=@nessie/api`, with `DATABASE_URL`
exported. It includes the command-result/first-inventory race: the start stays
`starting` until the session's destination page can resolve its metadata.

## Live model choices

The coding model check uses the same provider discovery as the ticket tool
and Dev. Compare the available IDs and efforts with the CLI under the same
sign-in. Check an owner-restricted row, a stale catalog and a model withdrawn
between selection and launch. A preflight refusal may be retried with a new
selection because no prompt was sent. For an unknown start outcome, check
the original session before trying again.

On Maxis on 3 December 2026, the installed providers were exercised directly
with isolated, read-only sessions. The discovery requests created no turns.
Each provider then answered a literal-text prompt and a follow-up asking for
the previous answer, in the same session.

| Provider | Discovery | Requested model and effort | Provider model on both turns | Turn durations |
| --- | --- | --- | --- | --- |
| Codex CLI 0.166.0 | 11 entries across four pages | `gpt-6.2-sol`, `low` | `gpt-6.2-sol` | 5,143 ms and 4,527 ms |
| Claude Code 2.1.332 | 14 entries | `haiku`, `low` | `claude-haiku-5-5` | 2,462 ms and 1,422 ms |

Claude also reported USD 0.00342159 and USD 0.00374639 as its
`total_cost_usd` values. Codex reported no dollar cost. These are individual
provider observations, and the elapsed times include client and turn overhead.
The CLI probes verify the provider protocols. The Dev fixture, managed-host
tests and a live Nessie conversation exercise separate parts of the flow.
