# T3 effort, machine capacity and direct dispatch

Ticket 50e8c836-ea4b-4752-a5a7-1719600fad5a. Source baseline is Nessie
`a6ef558e4e538ced8f1603f5ae70bf9176ca79a9`, with Nessie Computer pinned at
`a6ed9695e0a0dd273069e5af01d48ae563c8e35f`. The Computer pin is on
`origin/t3/wave3-isolated-t3-session` and is not an ancestor of the inspected
Computer `origin/main` (`6ead2faa4aed7280bf6ad919c9ab224eff89575f`).

## Interface check

- **Provider options.** The Computer's built-in `t3-code` local MCP bridge in
  `executor/src/t3-code-mcp.ts` calls `t3 thread start --json` and only forwards
  provider and model. Installed T3 0.1.16 also advertises repeatable `--option`.
  The CLI launch receipt only includes thread, project and run IDs in inspected
  T3 source. The T3 MCP `orchestrator_capabilities` catalogue reports values per
  provider and model. Nessie already revalidates that catalogue in ticket
  workspace selection and persists configured selection separately from run
  evidence. Reuse the live catalogue and the typed launch/read contracts.
- **Live machine capacity.** Computer samples hardware locally but only sends the
  monitor while it has a viewing lease. The signed heartbeat stores snapshots
  only during that lease. The Computer detail monitor renews it, but
  `readDevAgentCapacity` only reads persisted snapshots. Load expires after
  30 seconds and allowances are suppressed when load is missing. Renew the
  existing lease for entitled machines and preserve the pairing owner's
  allowance boundary. The separate local T3 sidebar is opt-in, excludes child
  threads and caps rows. Its displayed row count cannot stand in for an active
  session count. Toolchain and checkout readiness also need positive host
  evidence. An operator workspace's installed-tools declaration only proves
  what it declares, and stock routes currently have an empty tools list.
- **Direct dispatch.** T3's linked-environment delegation explicitly refuses
  worktree isolation in `RemoteDelegation.ts`. The existing alternative is a
  top-level `t3_thread_launch` with a worktree strategy on the selected
  environment. Nessie's `DevEnvironment`, `DevThreadLink` and ticket writer
  already bind that direct route, admission and the request receipt. The
  `dev_thread_start` handler requires active ticket work and a verified checkout
  route, so a CTO's human planning turn cannot use it directly. Never use
  linked delegation or a hand-built checkout as a substitute.
- **CTO readiness and registration.** The runtime offers readiness to ordinary
  shared agents. The worker requires an explicit project ID even in a DM,
  current full project access, the direct human turn, Dev access, and
  ownership of the specific app connection. Multiple effect failures returned
  the same denial. The grants are descriptor-bound through Accounts. Dev
  Machines already has the T3 Code section with Connect, Use for Dev, connection
  state, agent grants and Runs on. The REST registration list uses the selected
  team for registered rows but scopes its separate registration lookup globally
  because the instance is unique. Registration and inspection need the same
  Dev entitlement as the conversation. There is an existing surface and no
  new screen is required.

Use the existing signed heartbeat and T3 interfaces. Capacity samples must be
bounded, fresh and scoped to the selected team's machines. Toolchain or
workspace data that the host cannot attest must remain unknown. A request for
approval can describe missing or unverified requirements. Setup is a human
decision through the existing card.

## Implementation path

Standalone work uses the existing `executor_mcp_call` machine selector with
`t3-code/t3_thread_start`. The Computer's owner-only app binding, command receipt
and the existing `dev_session_slots` reservation apply to the chosen Computer.
Ticket writers still use the registered T3 environment and ticket receipt.
The durable `dev_t3_launch_routes` table pins a request key to the Computer
that accepted it, including after its transient capacity slot retires. A Computer without
live T3 telemetry continues existing non-T3 work and refuses a new standalone
T3 start with an explicit readiness reason.

The signed monitor exchange negotiates the additional aggregate fields in its
response. Earlier Computer clients ignore the negotiation flag. New Computers
keep the older heartbeat shape until the server advertises support. The live
capability read uses a short read-only T3 CLI credential on the verified local
T3 listener. The T3 CLI starts the thread and handles the worktree. The old
monitor ciphertext keeps its original shape, with Dev telemetry stored in a
separate column. Dev reports
a Computer's checkout as matched only after the T3 project identifies the
approved Git repository. The local `t3_project_checkout` read also checks the
requested base. Standalone admission uses telemetry up to 30 seconds old and
refuses a host at 90% CPU use or with 10% or less available memory.

The local bridge confirms the configured repository and resolves the approved
base on the selected Computer. It persists the launch key before starting the
CLI. An unconfirmed start can recover its receipt through the project's T3
thread list and isolated branch. A retry on another Computer is refused.
T3's CLI has no durable cross-session request key. If T3 no longer returns the
matching thread or the local receipt was removed, the retry stays unconfirmed.
A possibly launched reservation with no complete signed identity sample is
retained. A definite pre-spawn refusal releases its slot. The existing command
deadline also releases unanswered requests whose durable started receipt was
never issued, even when the Computer sends no telemetry. A signed heartbeat
applies that same deadline when the original waiting worker has stopped.

The migration is marked deploy-incompatible because earlier replicas can
revoke access for another team when the same connection is registered twice.
Earlier replicas can deserialize newly recorded ordinary monitor samples.
All standalone bridge calls require a fresh signed report of the scoped bridge
version. An older Computer can keep running its other local apps.

## Live verification after deployment

These steps are pending. No post-deploy verification was run during implementation.

1. Release and install the updated Nessie Computer on Maxis and the Mac mini.
   Enable the `t3-code` app on both. Select the authorised team and confirm
   that the target project has an enabled, verified repository webhook.
   In Dev › Machines, check both environments and their Runs on bindings.
   Confirm the CTO has the T3 Code grant in Accounts and the human has Dev access.
2. From the person's CTO DM, call `dev_machines`. Verify fresh non-null CPU,
   memory totals/free bytes and active T3 session readings for both machines.
   Check OS, checkout and toolchain facts. On a cold read, call again after
   the Computer's next heartbeat and sample. Verify stale readings are unknown.
3. In the same DM, and in a joined project conversation, call
   `dev_t3_readiness` and confirm the correct registered environment and model
   options. Test a missing registration and a revoked agent grant in a test
   team. Confirm the response gives the relevant setup action.
4. Select Maxis in the Computer picker from the pairing owner's conversation.
   In the local `t3-code` catalogue, call `orchestrator_capabilities` and check the
   project's checkout and approved base via `t3_project_checkout` with the
   Nessie project ID. Call `dev_machines` again just before dispatch to confirm
   fresh capacity and admission. Dispatch `t3_thread_start` with the matching T3 project,
   a new UUID launch key and Maxis's `executorId`. Launch a
   standalone T3 parent in a worktree with an advertised effort. Confirm the
   created thread's environment in T3. Check the actual checkout, resolved base
   and working directory there to verify workspace preparation independently.
   The launch reply will normally show unknown observed model and effort until
   T3 confirms execution. Check the exact launched run in T3 and compare its
   executed model and effort with the configured options.
5. Repeat with a value outside that model's catalogue. Verify the preflight
   refuses it and no thread or worktree is created. Retry a confirmed test
   request using its original key and confirm that no second thread is created.

## Initial implementation verification

The workspace migration tree matched the requested base's Git tree
`65b52a4c6d4afac0c559f51cb0be2aa037baf301`. Builderella snapshot
`8e0352aca554b6aa610d3173d1d5f80ddea492b2fb776192961d7269031b87a5`
ran the following checks in job `job_01a27effd41a779683101e4488c038ee`.

```sh
node scripts/lint-migrations.mjs
node scripts/lint-release-notes.mjs
node scripts/lint-translations.mjs
```

The following Computer checks passed on Linux in
`job_01a27f0d6c117672bec9f101ee502fe6` at Computer `92fbf54e3a48`.
That job's lint stage found an overlong import. Computer `847da8319486`
wraps the import. The changed-file lint passed in
`job_01a27f1120e075e5b38f808e936ca596`.
At the initial implementation's Computer pin `7ac2707d1236`, all 14 tests, the prerequisite
protocol build, typecheck and changed-file lint passed again on Linux in
`job_01a27f21f681719398ccffe228ade435`.

```sh
cd executor
pnpm install --frozen-lockfile
pnpm exec turbo run build --filter=@nessie/executor-protocol... --root-turbo-json=scripts/turbo.public.json --concurrency=1
node scripts/run-tests.mjs --test-concurrency=1 test/t3-code-mcp.test.ts test/computer-monitor-demand.test.ts test/t3-local-sessions.test.ts
pnpm typecheck
pnpm exec eslint src/t3-code-catalog.ts src/t3-code-mcp.ts src/t3-session-reader.ts src/t3-local-source.ts src/dev-host-telemetry.ts src/computer-monitor.ts src/daemon-connection.ts src/daemon-server.ts src/api-client.ts packages/protocol/src/executor-monitor.ts --max-warnings 0
node scripts/run-tests.mjs --test-name-pattern='refuses stale' test/t3-code-mcp.test.ts
```

The option guard was neutralised in that second Builderella snapshot. Its
focused test failed with `Missing expected rejection`, then passed after the
original guard was restored.

On dictator, a disposable T3 0.1.16 server and Git checkout exercised the
actual Computer stdio MCP bridge. The read-only loopback call returned live
capabilities. `t3_project_checkout` resolved HEAD and reported an absent base.
`t3_thread_start` returned `invalid_model_option`, with no new T3 thread or
Git worktree. This used an isolated T3 profile and no production provider turn.

Headless Playwright used the Admin Dev Work fixture server on loopback. At
desktop and phone widths it checked Use for Dev, the owned Computer selector,
the unreachable registration state, the empty T3 state and separate configured
and observed lineage in the ticket UI. It recorded no page errors. This used
the existing Admin surfaces with fixture data.
Headless Playwright also rendered the new setup guidance in the English and
Czech development guides at 1280 and 390 pixels with no page errors or
horizontal overflow. The local commands were
`node --import tsx /tmp/nessie-wave45-docs-smoke.mjs`,
`node scripts/lint-translations.mjs` and `node scripts/lint-release-notes.mjs`.

Builderella job `job_01a27f0213c774aa9f39d015e4b9e21c` built 47 scoped worker
and API dependency tasks, deployed the repository migrations to a disposable
PostgreSQL 17.12 database, and passed all 11 Computer admission and telemetry
tests against that database. This earlier snapshot hit worker fixture and
replay failures. The worker and API suites require the subsequent snapshot.

```sh
pnpm exec turbo run build --filter=@nessie/worker... --filter=@nessie/api^... --concurrency=1
pnpm --filter @nessie/api prisma:generate
pnpm --filter @nessie/api prisma:migrate:deploy
pnpm --filter @nessie/executor-manage exec node --test --test-concurrency=1 --import tsx test/dev-machines-postgres.test.ts test/executor-computer-data.test.ts
```

The initial implementation snapshot at Nessie `507601c2a472` ran against a fresh
PostgreSQL 17.12 database in `job_01a27f5108f9715bb195e3a4a7aa8c5b`. It reused
same-platform dependency outputs and rebuilt schemas and the worker. The
Computer management (11), worker (35), API (7) and MCP (18) tests passed.

```sh
pnpm install --frozen-lockfile --prefer-offline
pnpm --filter @nessie/api prisma:generate
pnpm --filter @nessie/api prisma:migrate:deploy
pnpm --filter @nessie/schemas build
pnpm --filter @nessie/worker build
pnpm --filter @nessie/executor-manage exec node --test --test-concurrency=1 --import tsx test/dev-machines-postgres.test.ts test/executor-computer-data.test.ts
pnpm --filter @nessie/worker test:dev-t3
pnpm --filter @nessie/api test:dev-t3
pnpm --filter @nessie/mcp-manage exec node --test --import tsx test/dev-t3-client.test.ts test/dev-t3-readiness.test.ts
```

The earlier package-wide `pnpm --filter @nessie/api typecheck` run in
`job_01a27f22c6fc74a2b8dad0f91f8625f7` reported TS2339 at
`api/src/routes/auth-login.ts:521`. Both that line's use of `upstreamStatus` and
the `UoaBillingError` definition with `upstream.statusCode` are present in the
requested base. The final job's scoped typecheck passed with
`node --max-old-space-size=6144 node_modules/typescript/bin/tsc -p api/.wave45-typecheck.json`.
That temporary project extended `api/tsconfig.build.json` with emit disabled.
It included `src/types/*.d.ts` and the changed production files
`src/contracts/executors.ts`, `src/routes/dev-environments.ts`,
`src/services/dev-environments.ts` and `src/services/dev-work.ts`.

The final database job neutralised 13 guards individually in its disposable
snapshot. Each focused assertion failed during its mutation and passed after
restoration. The cases covered selected team, current local membership in the
conversation and REST route, duplicate effort, active session limits, CPU
pressure, pairing owner, required tools, sample age, owner pause, connection
grant, registration scope and REST Dev access.

The selected-team mutation kept a downstream authority check in place. It
failed the assertion for the actionable `selected_team` reason because the
downstream check asked the original author to reauthorise instead. The harness
looked only for a missing rejection and flagged this failure as unattributed.
The same test passed again on restoration. This log classification produced
the job's nonzero exit. The separate registration-scope mutation showed the
wrong team's registration reaching the fixture response.

## Round 1 review repair

The selected-team boundary is enforced before requesting monitor data, opening
the personal T3 connection, or issuing a scoped host command. PostgreSQL pins
each launch key to one Computer. The host verifies the Git origin and resolves
the exact approved remote commit from its local refs before creating a worktree.
Signed capacity samples count current live thread identities across local and
linked work. A stopped or unobserved T3 server supplies no proof that an
ambiguous launch can be released safely.

Headless Playwright at 1280 and 390 pixels checked the registration, wrong-host
and active-session remedies against the Admin Dev Work fixture. The public
development guide rendered the updated setup guidance in English and Czech at
the same widths. These checks used local fixture data.

## Round 2 review repair

The project Board Source binds a GitHub issues container to its selected-team
connection. Its `owner` and `repo` fields identify the source for board sync.
It carries no approved Git base or standalone launch authority. The verified
repository webhook is still required. Repository setup takes an existing pull
request and ticket. Projects before their first verified pull request cannot
launch a standalone T3 parent. Readiness, capacity and dispatch share this
prerequisite. When several repositories are verified, name the repository as
`host/owner/repo` and use its approved base. The reports list only the current
project's verified choices and give an omitted count for large lists. Omitted
choices remain selectable by name.

`dev_machines` budgets the entire report. It preserves live admission facts for
each displayed Computer and reports omitted Computers and catalogue entries.
Use `nextMachineOffset` to continue through a large inventory. Use `machineId`,
`environmentId` or `t3ProjectId` to focus launch details. A ticket's active writer
remains visible across pages, and launch still revalidates the full live catalogue.
Unfocused Computer inventory is capped at 200 query candidates. An exact machine
ID is matched before that limit, under the same admission and disclosure rules.
For omitted ticket model choices, focus on the environment and T3 project and
start with `modelOffset: 0`, then follow `nextModelOffset`.

The selected Computer resolves approved Git branch names such as
`release+hotfix` locally, passing the ref as a Git argument. Bridge 2.0 still
handles refs within its original grammar. Ref names outside that grammar
require bridge 2.1. If an exact run's model or effort is confirmed after the
launch reply, the Computer records it for subsequent retries with the same key.

The ordinary Computer monitor still lets a person with an explicit Computer
`use` grant renew its viewing lease and see ordinary hardware telemetry. That
view strips Dev data. Dev telemetry continues to require its selected-team and
conversation authority checks.
