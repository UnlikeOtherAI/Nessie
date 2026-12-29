# Executor focused gates

- T03C byte transport adds `test/agent-byte-transport.test.ts` to the existing
  public `test:executor-private-assignments` Turbo gate. It covers fragmented
  UTF8, duplicate/mixed/incomplete frames, observed reply IDs, cancellation,
  generic SDK stdin refusal, bounded queues and uncertain acknowledgement.
  Fixtures are authored and unrun in the source-only window. See
  [the byte contract](../../executor/docs/protected-provider-bytes.md) and
  the authority prerequisite.

- T03C finite authority uses `test:executor-private-assignments` on executor-manage
  and public executor through Turbo, concurrency one, with a dedicated migrated
  `DATABASE_URL`. The registered `executor-session-boundary-postgres.test.ts`
  exercises signed command/view checks with real captured admissions, A1 after
  A0 collection, replaced demand and epoch withdrawal. The public render-free
  tests cover strict scopes, digest projection and pre-sidecar result rejection.
  API's existing custody-route gate includes the owning viewer and signed
  authority routes. These registrations are not qualification; original native
  catalog admission/order and installed host execution remain separate evidence.

- T03C Windows continuation has a bounded native filter,
  `job_run::imp::tests::explicit_job_termination_ends_children_while_the_relay_retains_a_handle`,
  followed by `session_effect::tests`, using `cargo test --locked --release
  --jobs 1 --manifest-path executor/native/Cargo.toml <filter> -- --test-threads=1`.
  The first checks explicit termination while a relay retains a Job handle.
  Neither proves protected release admission. The existing executor
  `test:personal-inference` gate includes the fixed child-command checks;
  `test:terminal` owns the actual terminal flow. Both use Turbo. Source,
  draft-migration and signed-candidate prerequisites and unrun journeys are in
  the continuation record.

- DeepTest native inference grammar, grant revocation, model pins and CLI tool proposals use `test:local-openai` through Turbo on `@nessie/executor`; see [native adapters](../standards/deeptest-native-adapter.md#inference-grant-and-protocol). These are hermetic tests with no paid provider calls.

- Personal ChatGPT source pins, original-reservation receipt settlement and every auxiliary disclosure consumer follow [the control-plane audit](executor-chatgpt-controlplane-audit.md); incomplete rows block activation.

- Executor ChatGPT public SIWC wire and capacity fixtures use `test:chatgpt-backend` through Turbo; see [backend verification](executor-chatgpt-backend.md).

- Private automation permission controls use the local headless `@nessie/admin test:e2e:personal-automation` journey; see [personal inference verification](executor-personal-inference.md).

- Executor pairing, independent account/server connections on each platform, live presence on the computers lists, and their browser verification are documented in [docs/executor-pairing.md](../executor-pairing.md) and [docs/executor-protocol/management.md](../executor-protocol/management.md).
  Executor ChatGPT source contracts and OS-user-wide credential/host admissions follow [personal executor inference](../standards/executor-personal-inference.md); account activation requires verified runtime compatibility and interactive-user context.
  The shared macOS/Windows console, optional Windows personal-plan pairing, its local headless doorway proof and machine-only, per-team resource permissions follow [local executor controls](../executor-local-controls.md).
  Shared browser requests and product-specific session operations follow [browser control](../standards/browser-control.md).
  Independent read-only T3 retained-session comparison follows [exact coding-session comparison](t3-coding-sessions.md): root Node comparator/collector checks and pinned original-order proof run on Maxis without installs or builds; live parity requires both qualified producers and complete per-machine coverage.
  The [session acceptance harness](t3-session-acceptance-harness.md) adds original HTTP/RPC paging, independent Codex/Claude and All/source checks, canonical operation coverage and API/UI/WebMCP/internal/external-MCP journeys. Builtin adapter fixtures need a coordinator-granted bounded window; original-codec fixtures require this worktree's normal generated package. Browser journeys remain local and headless, never CI.
  The focused `test:executor-sessions` Turbo gate on API, worker and team-admin covers computer routes, team boundaries, local-app session flows and ticket policies; export `DATABASE_URL` for an exclusive migrated database.
  For the Computer HTTP contracts alone, run `pnpm exec turbo run test:executor-route-contracts --filter=@nessie/api --concurrency=1` with an exclusive migrated `DATABASE_URL` and `TZ=UTC`. It covers session lists/Close, conversation viewing/input, pairing and access-review cards without invoking native effect-transport tests. Original session owners and continuation deadlines stay immutable: conflicting metadata arrives in a later snapshot, and review-card expiry advances the clock between the card and continuation reads. Pairing selects a team with current membership; conversation shares allow viewing only while that membership remains current and never grant input. Unknown session ids and mismatched owner keys retain the generic not-found response.
  Worker coding-session fixtures pass the run's `actorContext` when building its toolset. A local-app binding alone grants no coding tools; the owner gate checks missing-actor refusal and loss of access after the pairing owner changes.
  `test:worker-tool-contracts` on worker covers owner-scoped tool composition, receipt encryption, T3 dispatch, Clients schema discovery and live-requester/Personal Assistant grants. Its local-install Prisma fixture models the owner, selected team, membership and generation consumed by the real owner-receipt code; absent actors, revoked membership and mismatched generations remain refused. Retained-source tools require both a live requester and their explicit per-agent grant. Clients schema checks select the Clients category rather than every tool using canonical schemas. Run through Turbo with `DATABASE_URL` and `TZ=UTC`; the worker database session gate supplies the real-PostgreSQL counterpart.
  Their unbound-local daemon fixture supplies an explicit accepted pairing source. Unknown pairing provenance is refused before the bridge runs; these fixtures do not grant or simulate UOA-bound session authority.
  Legacy coding metadata in the computer's coding-sessions and access endpoints is covered by API `executor-coding-session-routes.test.ts` in that gate, plus executor-manage `test:executor-session-authority` (`executor-session-authority-postgres.test.ts`). The matrix includes pairing owners, explicit computer admins without shares, one-session readers, organisation roles without computer grants, foreign teams, managed/external/missing snapshot mappings, offline/revoked connections and mid-request share or viewer withdrawal. It checks filtered arrays/counts and unchanged Close/input boundaries. Use Turbo, an exclusive migrated `DATABASE_URL`, `TZ=UTC` and `TURBO_FORCE=true`; these synthetic API/package checks do not claim browser, live UOA or provider acceptance.
  Executor code expiry/retry, CLI compatibility and swept-receipt recovery use `test:executor-pairing` through Turbo on executor and executor-manage, with an exclusive migrated `DATABASE_URL` for the server tests; see [executor pairing](../executor-pairing.md).

- Windows service recovery fixtures use `cargo test --manifest-path
  executor/service-windows/Cargo.toml` on Windows. Select
  `recovery_retries_an_offline_connect` as the test-name filter for repeated
  offline/recovery/shutdown regression runs. The fixture waits for the failed
  connect child to be observed and its future backoff scheduled before restoring
  connectivity; Start's initial retry timestamp alone is not that proof.
  Phase names identify a timed-out wait. These checks do not require an installer.

- Direct machine access from private agent chat and its self-reminders follows [executor sharing](../standards/executor-sharing.md); named internal links, owning-project channel references and the `nessie_link` tool follow [agent voice](../standards/agent-voice.md).
  Human private assignments use `test:executor-private-assignments` through Turbo on executor-manage, team-admin, API and worker, with an exclusive migrated `DATABASE_URL`, `TZ=UTC`, the CI fixture encryption ring, and `--concurrency=1`. It covers real empty-mirror UOA grants, exact subject references, fresh actor/target admission, revocation, transaction locks, immutable-trigger upgrade SQL, the People HTTP doorway, local assignments and the assistant's local review-card flow. The bound assistant transport and live UOA/browser acceptance remain separate. See [assignment cutover](../standards/executor-sharing.md#human-assignment-authority).
  The same executor-manage gate registers `executor-original-custody-postgres.test.ts` and `executor-original-session-paths-postgres.test.ts`. Eight cases cover opaque purpose-bound original-owner receipts, unknown inventory denial, signed enrollment/binding/start-result association, A0/A1 reads after original custody expiry/GC, read-only subject-pinned session shares, successful computer regrant, queued daemon delivery/new B bindings, exact-family renewal and team delete/recreate fences. Private custody, prepared-confirmation and placement/concurrency cases passed on Maxis; exact run counts and remaining API/upgrade qualification are recorded in T03C qualification. Native/external original history still requires the T04/T05 association producer described in [original session custody](../standards/executor-original-session-custody.md).
  API adds four cases in `executor-original-custody-routes-postgres.test.ts`: real session/realtime entry points for A0/A1, committed People and SSO prepared-confirmation B regrant, audited exact-family renewal after expiry, and truthful legacy-unknown refusal. The fixture uses the existing signed UOA/factor transport, actual custody, Prisma and rate limiter. Worker adds `test/db/executor-original-custody.test.ts` for actual binding-generation/custody offers. The worker gate passed all four cases. API and old-schema upgrade cases remain pending; see T03C qualification for evidence and limitations.
  `executor-private-reference-postgres.test.ts` adds four real PostgreSQL cases for held `FOR SHARE` references versus actual DELETE contention, null-team `executor_id` placement moves/restoration, project move/delete cascades and the last current administrator versus a departed former target. These cases passed in the real private PostgreSQL gate; that result does not establish installed host or catalog qualification.
  API's `executor-original-custody-upgrade-postgres.test.ts` reproduces the committed `03000` DELETE defect in a deliberately isolated old schema, applies the actual additive correction and checks retained IDs/paths/keys plus no owner/session/subject backfill. It also requires the dedicated public target to have all 749 normal migrations. This eighteenth new PostgreSQL case is authored but unrun; the old-schema reproduction alone cannot qualify the normal Prisma/API cutover.

Run Stop/Pause cancel dispatched executor commands through signed control checks;
the protocol, old-daemon TTL behavior and focused `test:executor-cancellation`
Turbo gate are in [command cancellation](../executor-protocol/command-cancellation.md).

T03C provider acknowledgement changes add `agent-process-input.test.ts` to the
existing public `test:executor-private-assignments` Turbo gate. It covers delayed
pipe acknowledgement, exit before acknowledgement, late callback refusal,
expired queued carriers, automatic-reply grammar and uncertain withdrawal.
`t3-session-effect.test.ts` in the same gate covers forged grants, separate
original/native target fields, issuer substitution, expired grants and a
refusal followed by a late permit. Native matching uses the bounded
`session_effect::scope::tests` filter. Parent integration of the T07 public
grant client/schema and T08 private admission is a prerequisite for composition.
`test:personal-inference` covers mandatory leased/unleased child clearance;
`test:live-sessions` covers the asynchronous withdrawal callers. Source syntax
checks do not qualify these tests. The approved serial window must use this
checkout's own dependencies and `--concurrency=1`, a 512 MiB test heap and a
compiler heap no larger than 5120 MiB. The protected candidate prerequisites in
the T03C continuation record still apply.

Dev machines and monitor checks: [headless fixture and focused gates](dev-computers.md).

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

The same journey opens the routed Computers list with local responses at both widths.
Use `/e2e/computers-home/index.html?list=retry` to refuse the first page, then choose
Retry for Studio Mac. With `&personal=1&scope=all&page=1&cursor=older&direction=forward`,
Retry restores Archive Mac on the requested page and Previous returns to Studio Mac.
With `?list=empty`, only the successful retry shows setup. The sessions link stays available.

The setup-guide and Add-a-computer custom-server address check runs with
`node admin/e2e/computers-home/server-address.mjs` (local headless Chromium,
`CHROMIUM_PATH` when needed). It checks standard versus custom addresses,
the setup button's doorway, clipboard copying, and desktop/phone widths.
