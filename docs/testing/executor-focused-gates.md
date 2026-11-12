# Executor focused gates

- DeepTest native inference grammar, grant revocation, model pins and CLI tool proposals use `test:local-openai` through Turbo on `@nessie/executor`; see [native adapters](../standards/deeptest-native-adapter.md#inference-grant-and-protocol). These are hermetic tests with no paid provider calls.

- Personal ChatGPT source pins, original-reservation receipt settlement and every auxiliary disclosure consumer follow [the control-plane audit](executor-chatgpt-controlplane-audit.md); incomplete rows block activation.

- Executor ChatGPT public SIWC wire and capacity fixtures use `test:chatgpt-backend` through Turbo; see [backend verification](executor-chatgpt-backend.md).

- Private automation permission controls use the local headless `@nessie/admin test:e2e:personal-automation` journey; see [personal inference verification](executor-personal-inference.md).

- Executor pairing, independent account/server connections on each platform, live presence on the computers lists, and their browser verification are documented in [docs/executor-pairing.md](../executor-pairing.md) and [docs/executor-protocol/management.md](../executor-protocol/management.md).
  Executor ChatGPT source contracts and OS-user-wide credential/host admissions follow [personal executor inference](../standards/executor-personal-inference.md); account activation requires verified runtime compatibility and interactive-user context.
  The shared macOS/Windows console, optional Windows personal-plan pairing, its local headless doorway proof and machine-only, per-team resource permissions follow [local executor controls](../executor-local-controls.md).
  Shared browser requests and product-specific session operations follow [browser control](../standards/browser-control.md).
  The focused `test:executor-sessions` Turbo gate on API, worker and team-admin covers computer routes, team boundaries, local-app session flows and ticket policies; export `DATABASE_URL` for an exclusive migrated database.
  Executor code expiry/retry, CLI compatibility and swept-receipt recovery use `test:executor-pairing` through Turbo on executor and executor-manage, with an exclusive migrated `DATABASE_URL` for the server tests; see [executor pairing](../executor-pairing.md).

- Windows service recovery fixtures use `cargo test --manifest-path
  executor/service-windows/Cargo.toml` on Windows. Select
  `recovery_retries_an_offline_connect` as the test-name filter for repeated
  offline/recovery/shutdown regression runs. The fixture waits for the failed
  connect child to be observed and its future backoff scheduled before restoring
  connectivity; Start's initial retry timestamp alone is not that proof.
  Phase names identify a timed-out wait. These checks do not require an installer.

- Direct machine access from private agent chat and its self-reminders follows [executor sharing](../standards/executor-sharing.md); named internal links, owning-project channel references and the `nessie_link` tool follow [agent voice](../standards/agent-voice.md).

Run Stop/Pause cancel dispatched executor commands through signed control checks;
the protocol, old-daemon TTL behavior and focused `test:executor-cancellation`
Turbo gate are in [command cancellation](../executor-protocol/command-cancellation.md).

Computers menu and monitor checks: [headless fixture and focused gates](dev-computers.md).

Nessie Computer's server side — the owner's pause on the computer
(`packages/executor-manage/test/executor-owner-pause.test.ts`: heartbeat
storage, signed field, `owner_paused` availability), team names
(`@nessie/api test:executor-team-names`: signed batch read, UOA public lookup,
person-free pairing claims, nothing stored; [team names](../executor-protocol/team-names.md))
and full-document folder sync
(`folder-sync-snapshot.test.ts`, `executor-folder-sync-routes.test.ts`) — runs
with an exclusive migrated `DATABASE_URL` through
`pnpm exec turbo run test --filter=@nessie/executor-manage --filter=@nessie/api`
(the Postgres-backed suites skip without it) and `test:folder-sync`. The
Add-a-computer look-up, **Connect** confirmation and `?create=1&code=` link
are pictured by the local headless `@nessie/admin test:e2e:computers-home`
journey; set `COMPUTERS_HOME_SCREENSHOTS` (relative to the repository root,
for example `.artifacts/computers-home/after`) to keep a before/after pair apart.

The setup-guide and Add-a-computer custom-server address check runs with
`node admin/e2e/computers-home/server-address.mjs` (local headless Chromium,
`CHROMIUM_PATH` when needed). It checks standard versus custom addresses,
the setup button's doorway, clipboard copying, and desktop/phone widths.
