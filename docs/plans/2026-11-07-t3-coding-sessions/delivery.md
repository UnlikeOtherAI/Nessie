# Delivery, ownership and integration order

The coordinator orchestrates and integrates; coding owners implement their
tranches. This document proposes bounded ownership, not a claim that twenty
workers are running. Map current C02/V01 assignments onto these dependencies;
do not replace their accepted work or start duplicate owners. The design worker
does not create worktrees, subagents, releases or PRs.

Read [overview](overview.md) and [protocol](protocol.md) before assigning code.
Acceptance IDs refer to [parity](parity.md#capability-criteria). All planned new
paths below are relative to the indicated repository; they are reservations,
not existing implementation claims.

## Foundations that must land first

T01 fixes the shared protocol, source/storage mapping, receipts and capability
ledger. T02 then extracts and composes the real session engine at the exact
source revision, incorporating the coordinator's source-only ports proof.
T03 repairs existing canonical UOA readers independently; new source/grant
backfills depend on T01's schema. Runtime, transport
and gateway consumers start only after their required foundation commits have
landed, from that updated integration base. Do not let twenty workers invent
twenty incompatible command, state or environment schemas in parallel.

The source-only portion of T19 can proceed from the integrated C02 capsule:
implement and test the shared mounted-URL patch against pinned client helpers.
It must not add account/bootstrap integration, gateway assumptions beyond the
agreed environment base path, or a parallel session state implementation. T19's
UOA registration and live client acceptance still wait for T08/T09. No runtime
consumer or provider starts early through this exception.

T02's upstream-only extraction can likewise continue from the integrated C02
lower-state checkpoint while T01 builds its contracts wrapper. It consumes the
same pinned original contracts through the source resolver, never provisional
executor DTOs. Its higher-layer, history and sync proof stays separate from
executor operation binding and installed execution. Those consumers still wait
for T01 and the admitted native/provider ports. All patch families must compose
in one recorded order before the final contracts/engine build.

G02 identified an independent T03 follow-up in the canonical vault's existing
authority readers. A dedicated owner repairs those UOA admission/roster and
grant-target checks, including existing identity/grant reconciliation. This is
separate from T13's new idempotent session-save and scoped saved-secret use/
delivery boundary: the current Infisical adapter has no such broker. Do not bind
the engine directly to the low-level random-reference vault write or temporary
executor answer sealing. Required migration/schema changes remain serialized
through T01, and no parallel secret or membership store is allowed.

T02 is a substantial extraction/refactor, not installation of `t3@0.1.7` or a
wrapper around `runServer`. Its required proof includes:

1. An import/dependency graph for the pinned session source, with no accidental
   full-product startup or telemetry/usage/auth/maintenance side effects.
2. An extracted composition around `orchestration-v2/runtimeLayer.ts`:
   `layerEventInfrastructure`, stores, `layerEventSink`, projection/history and
   command transactions are separate from provider execution/recovery/effects.
   Keep the original semantics and expose explicit injectable ports.
3. An executor-backed implementation of
   `packages/provider-core/src/server/ProviderHost.ts`; the existing
   `ProviderHostLive.ts`/server credential store is not the credential authority.
   Every credential read/refresh/reference remains local and admitted through
   the existing executor, without copying credentials into engine state.
4. A complete process-creation map: Effect `ChildProcessSpawner`, SDK custom
   spawn hooks, native CLI workers, Git/setup scripts, PTYs, browser/device and
   optional speech children. Every executable side effect reaches the admitted
   native creator or an explicitly refused unsupported capability. Replacing
   only `child_process.spawn` leaves the Effect/SDK paths uncovered.
5. An immutable build/source manifest, licence/dependency notices, public-only
   dependency graph and a real non-executing history/read composition. The
   executing composition is admitted only after T05/provider ports land.
   No fake lifecycle or success-returning stub can stand in for execution.

If the closure cannot yet compile safely, report the missing exact port or
dependency and keep dependents blocked. The authorized target remains full
session delivery; neither a full-server transplant nor a reduced placeholder
session service is an acceptable substitute.

## Twenty substantial tranches

`E` means the public `UnlikeOtherAI/nessie-executor` repository. `N` means the
private Nessie repository. `F` means the future authorized T3 fork, never the
read-only reference tree. Existing files are explicitly named; new directory
families are disjoint. Unit/focused checks belonging to a family stay with its
owner. T20 owns cross-boundary acceptance rather than all other workers' tests.

| Tranche | Exact owned file families and responsibility | Prerequisites | Criteria and handoff |
| --- | --- | --- | --- |
| T01 Protocol, storage and integration manifests | E `packages/protocol/src/t3-session/**`, `test/t3-session-contracts/**`; N `api/prisma/schema.prisma`, new `api/prisma/migrations/*_t3_session_foundation/**`, `packages/schemas/src/t3-session/**`. Own first-party package manifests, root workspace/lock/Turbo/CI-scope wiring and shared export/composition registration changes needed by all tranches, plus the eventual executor gitlink. Upstream vendor manifests belong to T02. | D02 agreement | Correlated typed operations, full method/command/resource ledger, source mappings, durable receipt/index schema, version negotiation and no private public-build dependency. P02/P04/P36/P37. Export the actual schema before consumers start. |
| T02 Pinned engine source extraction and composition | E `vendor/t3-session/**`, `patches/t3-session/extraction/**`, `src/t3-session/engine/**`, `scripts/build-t3-session-engine.mjs`, `scripts/verify-t3-session-source.mjs`, `test/t3-session-source/**`, `THIRD_PARTY_NOTICES.md`. Own immutable upstream inclusion, session-only Effect layers and explicit host/credential/process interfaces. Do not implement provider/native ports belonging to T05/T10/T11. | T01; independent source-only extraction/ports proof; D01 | Public reproducible closure and original session logic, exact revision/digests/patches, real storage/history composition, no `runServer`, downloader or excluded exporters. P05/P08/P09/P35/P38 source gate. |
| T03 UOA session authority repair | N `packages/executor-manage/src/executor-session-access.ts`, `executor-session-shares.ts`, `executor-session-changes.ts`, `executor-sharing-people.ts`, new `session-authority/**`; `api/src/routes/executor-person-displays.ts`, existing share handlers in `api/src/routes/executor-session-views.ts`; focused `test/t3-session-authority-*` in owning packages. Replace legacy local profile/membership readers and revalidate audiences. | Existing reader repair is independent; T01 for new source/grant backfills | Exact-team roster/subject references and display resolution; product-grant backfill through T01 migration interface. No duplicate identity store or org-admin private bypass. P30/P36; D05. |
| T04 Durable state, import and handoff | E `src/t3-session/state/**`, `src/t3-session/import/**`, `src/t3-session/ownership/**`, `test/t3-session-import/**`. Own state paths/locks, read-only source adapters, v2/v1 capture, complete catalog, provenance/native aliases, tombstones and explicit handoff journal. Existing source directories/databases remain untouched. | T01/T02; native stop/acquire interface T05/T10/T11 before executable handoff | Read-only/history phase can land first; handoff stays unavailable until its evidence is integrated. P03–P06/P19/P23; preserve sequence cutover and no imported executable outbox. |
| T05 Native child admission and immutable runtime | E `src/t3-session/host/**`, `src/executor-child-command.ts`, `src/personal-host-execution.ts`, `src/windows-machine-host.ts`, `src/coding-session/agent-process.ts`; native custody/manifest/launch files under `native/**`, `windows-common/**`, `windows-service/**` only when actually required; platform packaging scripts that include the engine. Own native creation, supervisor lifetime, state-lock retention, payload digests and stop proof. | T01/T02 extraction ports; D03 | No mutable Node/loader/downloader escape, no arbitrary coding/terminal bypass while protected. Publish exact OS file list before splitting further. P06/P27/P38. Signing/installation is separately authorized and evidenced, never implied by compilation. |
| T06 Executor session transport lane | E `src/t3-session/transport/**`, `src/t3-session-relay.ts`, `test/t3-session-transport/**`. Add bounded signed operation/subscription/byte transport beside the wake-only doorbell; use injected existing daemon registration through T01. | T01/T02/T05 | Cancellation, credit windows, fairness, source cursors versus relay ordinals, reconnect and epoch/generation fencing. No arbitrary local proxy. P02/P09/P10/P37. |
| T07 Canonical backend broker and receipts | N `packages/executor-manage/src/t3-session/broker/**`, `t3-session/receipts/**`, `t3-session/source-index/**`, associated `test/t3-session-broker-*`; `api/src/services/t3-session-broker.ts`. Own replica routing, durable claims, index intake, encrypted spool/cleanup and application-result reconciliation. | T01/T02/T03/T06 | Same actor/body/command returns original sequence; conflicts fail; post-I/O uncertainty persists. P03/P04/P09/P37. No transcript authority or fabricated agent/run ownership. |
| T08 Environment directory and connection authorization | N `packages/executor-manage/src/t3-session/environments/**`, `t3-session/authorization/**`; `api/src/routes/t3-environment-auth.ts`, `t3-environment-directory.ts`; owning auth tests. Project existing executor index into discovery/status/connect, bootstrap/access/tickets, revocation and current team binding. | T01/T02/T03/T07 | Owner-only full environments, offline entries, expected descriptor, same-subject renewal and proof-key/public-URL binding. P01/P02/P30/P36. No broad shared environment credential. |
| T09 T3 HTTP and Effect RPC compatibility gateway | N `api/src/routes/t3-environment-http.ts`, `t3-environment-rpc.ts`; `api/src/services/t3-session-gateway/**`; owning `api/test/t3-session-wire-*`. Reuse original schemas/framing/config and dispatch only ledger-authorized operations through the broker. | T01/T02/T07/T08; T19 URL contract for mounted client acceptance | Raw HTTP, config readiness, snapshot/history, replay/live/cancellation, compact/frame codecs and narrowed capabilities. P02/P08–P10/P23/P35/P36. No full `WsRpcGroup` passthrough or cloud providers. |
| T10 Codex engine execution port | E `src/t3-session/providers/codex/**`, `patches/t3-session/codex/**`, `test/t3-session-codex/**`. Bind original Codex adapter/continuation to admitted process and credential/tool ports; preserve native identity, per-turn policy, live callbacks, output, fork/revert/compact and stop. | T01/T02/T04/T05 | Real adapter semantics, writer refusal without fallback, original native cursor and actual stop. P06/P11–P15/P19–P21/P38. No replacement summary driver or external queue equivalence claim. |
| T11 Claude and other provider execution ports | E `src/t3-session/providers/claude/**`, `providers/other/**`, `patches/t3-session/claude/**`, `patches/t3-session/other-providers/**`, `test/t3-session-provider-*`. Bind original SDK/ACP/other offered drivers to admitted credentials, homes, spawn and tool services. Preserve provider-specific capabilities and unsupported reasons. | T01/T02/T04/T05 | Claude SDK resume/fork cursors, live model/mode transitions, callback affinity, background guards; source coverage for all offered drivers, real acceptance per advertised provider. P06/P11–P16/P19–P21/P38. No claim that all drivers behave like Codex. |
| T12 Lifecycle, queue, lineage and session tool integration | E `src/t3-session/control/**`, `src/t3-session/tools/**`, `patches/t3-session/session-control/**`, `test/t3-session-control/**`; `src/coding-session/bridge.ts`, `managed-bridge.ts`, `bridge-tools.ts`. Connect existing coding bridge entrypoints, session MCP/peer tools, schedules/workflows and reactors to the extracted writer; preserve original lifecycle/queue/fork/child/completion logic. | T01/T02/T04 read phase/T05/T10/T11; remote grants through T08/T09 | No second managed writer/request queue. P07/P11–P14/P19/P20/P22/P28/P29/P34. Rebind local T3 tools, enforce remote authority/stop generations and quarantine imported schedules. |
| T13 Requests, secret delivery and plan commands | E `src/t3-session/requests/**`, `patches/t3-session/requests/**`, `test/t3-session-requests/**`; N `packages/executor-manage/src/t3-session/answers/**`, `api/src/routes/t3-session-answers.ts` and corresponding tests. Adapt existing sealing/custody to engine-owned requests and source-plan flow. | T01/T02/T03/T05/T07/T09/T10/T11 | Original request IDs/live callbacks, choices/scope, resolution versus delivery, Windows ACL, one-use/erasure and no secret transcript. P15–P18/P36/P37. |
| T14 Session attachments, assets and filesystem | E `src/t3-session/files/**`, `patches/t3-session/files/**`, `test/t3-session-files/**`; N `packages/executor-manage/src/t3-session/files/**`, `api/src/routes/t3-session-files.ts`; session FileService authorization arm only if durable server copies are deliberately introduced. Own raw byte staging, attachment claims, assets/generated output and reviewed path policy. | T01/T02/T03/T05/T07/T09 | Exact bytes/metadata, cancellation/expiry/revocation, safe local files, optional FileService integration and existing native export. P16/P24/P25/P36. No separate blob directory or unrestricted absolute path. |
| T15 Workspace, VCS, review and checkpoints | E `src/t3-session/workspace/**`, `patches/t3-session/workspace/**`, `test/t3-session-workspace/**`. Bind original launch/setup/Git/review/checkpoint/linked-PR services to reviewed roots and admitted commands. Private dispatch uses T09's registered operations, not another REST implementation. | T01/T02/T04/T05/T10/T11/T12/T14 | Root/existing/new worktrees, idempotent setup and failures, rich diffs, provider-aware rollback and shared-workspace protection. P07/P18/P21/P26. Distinguish sandbox promotion from session checkpoints. |
| T16 Interactive session resources | E `src/t3-session/interactive/**`, `patches/t3-session/interactive/**`, `test/t3-session-interactive/**`; N `api/src/routes/t3-session-streams.ts` and matching focused stream tests. Own PTYs and the session-scoped browser/device/voice byte streams and their lifecycle/host resource adapters. | T01/T02/T05/T07/T09/T12/T14/T15 | Exact terminal/session/workspace binding, output resume, native dependencies and read/operate isolation. P27/P32/P33/P36. No full-product preview/auth services or hardware/install claim from merely enabling a flag. |
| T17 Existing session index, entry points and attention | N `admin/src/facades/executors/dev-tasks.ts`, `session-sharing.ts`, `realtime.ts`; `layouts/admin-shell/DevSidebarNav.tsx`; `components/features/dev/**`; `components/features/executors/ExecutorHostSessionList.tsx`, `home/ComputerSessionsTab.tsx`; `pages/DevHomePage.tsx`, `DevComputerPage.tsx`, `DevSessionPage.tsx`; `navigation/dev-surfaces.ts`, `section-feature-flags.ts`; session-alert backend/worker files only. Own ordinary-user Dev rollout, New task/Session doors, composite selection, pagination and notification routing. | T01/T03/T07/T08/T09/T12 | One canonical index and exact session links, no monitor detour or finance rollout change. P01/P03/P22/P23/P28/P30/P31. New backend alert hooks must use current UOA audiences. |
| T18 Shared Nessie session screen and actions | N `admin/src/facades/executors/t3-session/**`, existing `coding-sessions.ts`/`session-actions.ts`; `components/features/executors/ExecutorSessionWatch.tsx`, `ExecutorConversation.tsx`, `ExecutorSessionRequests.tsx`, existing request/delivery/tracking components; new `components/features/executors/session/**`; session-only styles/translations and `admin/e2e/t3-session-surface/**`. Own the single shared view, composer/drafts/history/queue/settings/request/plan/family/review/resource doors, phone/desktop layout and excluded-display removal in changed states. | T01/T09/T12/T13/T14/T15/T16; T17 navigation contract | Consume the same pinned client state, never reimplement reducers or command semantics. P07–P31/P35, rendered boundaries for P32–P34. Seven locales, local headless tests and actual changed-state Before/After evidence. |
| T19 Minimal compatible client/bootstrap patch | E `patches/t3-session/client-connection/**`, `test/t3-session-client-connection/**`; F only the exact inventory below and focused connection/error tests. Own mounted URL helper patch, UOA account adapter, environment registration/cleanup and uncertainty compatibility fix if necessary. Do not write the read-only T3 reference. | T01/T02/T03/T08/T09; D06 | Existing real T3 runtime connects; unchanged session stores/screens/outbox remain usable. P01/P02/P09/P11/P23/P35/P36. Future fork source/release is a separate delivery; record actual diff before claiming minuscule changes. |
| T20 Cross-boundary acceptance and release evidence | E `test/t3-session-acceptance/**`; N `api/test/t3-session-acceptance-*`, `admin/e2e/t3-session-acceptance/**`, `scripts/t3-session-acceptance/**`, `docs/testing/t3-coding-sessions.md`, session entries in `docs/testing/executor-focused-gates.md`; durable sanitized evidence outside worktrees. Own actual client/provider/device journeys, fault injection and criterion ledger. Package/script registration goes through T01. | Every implementation tranche integrated; D07 migrated DB; D08 installed access | Audit P01–P38, publish exact tested revisions and blocked cases. Native packaging/signing remains T05's scoped artifact work; T20 verifies exact resulting packages. No source-only or mock-only full-parity claim. |

Where an existing shared source file needs a change outside its reserved owner,
return the exact required integration diff to the coordinator. The owning coding
worker applies it in its own tree. Do not edit a sibling's worktree. Root
manifests, migrations, composition registries, translations/styles and submodule
pin updates are serialized through their named coding owners; the coordinator
does not become a product-code author to resolve these boundaries.

T02 alone changes the included upstream snapshot. Provider/resource/client
owners use their disjoint patch directories and injected first-party adapters;
T02's build applies the declared patch set deterministically and records its
digests. An upstream symbol that needs a broader refactor is returned to T02,
then integrated before its consumers resume. No silent edits of vendored files.

T16's session browser/output integration adapts existing Nessie capabilities.
It does not import or start the excluded T3 preview-service composition. Its
compatibility/resource proof is an explicit prerequisite for advertising those
client routes, rather than authority to add a second browser product.

## Dependency graph

```mermaid
flowchart TD
  T01[01 Protocol and storage] --> T02[02 Source extraction and ports]
  T03[03 UOA reader repair]
  T02 --> T04[04 Import and ownership]
  T02 --> T05[05 Native runtime admission]
  T05 --> T06[06 Executor transport]
  T03 --> T07[07 Broker and receipts]
  T06 --> T07
  T07 --> T08[08 Discovery and auth]
  T08 --> T09[09 HTTP and RPC gateway]
  T04 --> T10[10 Codex port]
  T04 --> T11[11 Claude and other ports]
  T05 --> T10
  T05 --> T11
  T10 --> T12[12 Session control and tools]
  T11 --> T12
  T09 --> T13[13 Requests and secrets]
  T10 --> T13
  T11 --> T13
  T09 --> T14[14 Files and assets]
  T12 --> T15[15 Workspace and review]
  T14 --> T15
  T09 --> T16[16 Interactive resources]
  T15 --> T16
  T09 --> T17[17 Index and doorways]
  T12 --> T17
  T09 --> T19[19 Compatible client adapter]
  T12 --> T18[18 Shared session screen]
  T13 --> T18
  T14 --> T18
  T15 --> T18
  T16 --> T18
  T17 --> T18
  T18 --> T20[20 End-to-end acceptance]
  T19 --> T20
```

The table is authoritative for prerequisites; the graph omits transitive edges.
No dependent starts from the original base after its foundation changed. T04's
read-only phase precedes native adoption; its handoff completion follows the
native/provider ports without introducing a cycle in the source foundation.
T19/T09 may agree URL inputs at T01 and implement in parallel after stable auth,
but mounted end-to-end acceptance waits for both.

## Minimal T3 client change inventory

Target zero changes to Home/thread screens, session reducers, queue/outbox,
history controllers, request cards, file viewers, terminal/review and family
state. This is a design target, not a verified line-count claim. Source C02
also rules out obtaining this through an incompatible full-server wrapper.

The preferred fork connection uses `connection/platform.ts`'s existing
`registrations: Stream.empty` seam. Feed its existing `registry.reconcilePlatform`
complete entitled platform registrations with environment identity, label,
HTTP/WS endpoint and bearer credential lifecycle. Keep per-environment state and
disabled preferences. UOA tokens/session renewal come from one account adapter;
logout/team/account switch removes retired registrations, credentials and caches.
No parallel aggregated session store is needed.

| Exact upstream files/families | Necessary change and limit |
| --- | --- |
| `apps/mobile/src/features/cloud/CloudAuthProvider.tsx`, `apps/mobile/src/features/cloud/cloudAccountService.ts`, `apps/mobile/src/features/cloud/publicConfig.ts` | Replace Clerk-bound account activation with the canonical UOA session adapter and Nessie endpoint configuration. Do not preserve a fake `readClerkToken` authority; adapt its narrow token-provider contract explicitly. |
| `apps/mobile/src/connection/platform.ts` | Supply UOA account/CloudSession capability as appropriate and existing platform-registration stream; renew scoped credentials and withdraw on authority/team changes. Preserve app/network foreground wakeups. |
| `apps/mobile/src/features/connection/CloudEnvironmentRows.tsx`, `apps/mobile/src/features/connection/ConnectionsNewRouteScreen.tsx`; `apps/mobile/src/features/cloud/ConnectOnboardingRouteScreen.tsx` | Replace direct Clerk `useAuth`/availability gates with the same account state. Reuse existing connection UI rather than rebuilding it. |
| `apps/mobile/src/connection/catalog.ts`, `apps/mobile/src/connection/catalog-store.ts`, `apps/mobile/src/connection/storage.ts`; `apps/mobile/src/state/use-remote-environment-registry.ts` | Audit and change only if source/registration tagging is needed for team/account cleanup and explicit disabled preferences. Preserve SecureStore catalog migration and local cache codecs. |
| `packages/shared/src/advertisedEndpoint.ts`, `packages/shared/src/remote.ts`; `packages/client-runtime/src/environment/endpoint.ts`, `packages/client-runtime/src/rpc/http.ts`, `packages/client-runtime/src/authorization/remote.ts`, `packages/client-runtime/src/state/assets.ts` | One coherent environment-base/prefix refactor. Keep root-origin compatibility, explicit `/ws`, single prefix, credential exchange and correct public-URL DPoP proofs. Verify byte/preview URL consumers; no session-state change. |
| `apps/mobile/src/lib/attachmentUpload.ts`; `packages/client-runtime/src/state/preview.ts` | Audit URL resolution against mounted paths. Patch only real bypasses of the common URL boundary; retain upload cancellation, staging and all viewers. |
| `packages/client-runtime/src/relay/managedRelay.ts`, `packages/shared/src/relayJwt.ts` | Needed only for the relay-shaped option or JWT-sub assumption. Prefer existing canonical account reference rather than parsing a fake UOA JWT from an opaque credential. Do not copy T3 Connect's hosted service. |
| `apps/mobile/src/state/thread-outbox-model.ts`; shared typed dispatch/error boundary | Conditional narrow v2 post-commit error classification/reconciliation fix from R08. Preserve every command/message ID and durable outbox transition; prove why gateway receipt reconciliation alone is insufficient before editing this path. |
| `apps/web/src/connection/runtime.ts` and the web fork's account/endpoint adapter | Consume the same shared connection exports and mounted URLs. The existing web thread state and views remain unchanged; identify any desktop-specific connection/auth file from that fork before editing it. Do not invent a native wrapper rewrite. |
| `apps/mobile/src/features/threads/use-composer-command-menu.ts`, `apps/mobile/src/connection/runtime.ts` | Narrow excluded-feature configuration: omit usage-limit command/options. If source optional flags already suppress displays, use those flags instead of new UI branches. Do not remove session commands or model/mode controls. |

The first fork diff must enumerate every changed file against the pinned source
and explain any session-screen/reducer edit. Do not promise unchanged installed
T3 clients work with a path mount: the shared URL patch is required. Direct
pairing to a compatible origin can be a temporary wire probe, but does not prove
UOA sign-in, automatic catalog reconciliation or final executor ownership.

## Integration and release checkpoints

Every coding owner receives one tool-prepared isolated worktree/branch, exact
base SHA, owned files, criteria and coordinator report target. No shell-created
child worktree, sibling edit, live takeover, source install or release is implied
by this plan. Owners self-review, run focused checks, commit scoped changes,
push promptly and report full hashes and observed evidence. They create no
private product PR or merge; the coordinator integrates completed work into its
own branch and audits no requirement/file/commit was lost.

At each foundation checkpoint record the public/private SHA pair and upstream
manifest identity. Update dependent task bases after integration. Resolve schema,
URL and port disagreements before dependent coding; do not retain divergent
compatibility contracts. Re-read only the directed coordination inbox at natural
checkpoints where those tools are available. This design session had no exposed
ChatterBox tools and contacted no siblings.

Before database gates, verify the actual isolated PostgreSQL has pgvector,
pgcrypto and pg_trgm and that repository migrations/generation completed.
V01 has verified PostgreSQL 16.15, pgvector 0.8.7, pgcrypto and pg_trgm on Maxis,
including isolated roles and negative-auth checks. Consumers must migrate their
own separate API/worker targets before testing; no product suites ran during
resource preparation. Preserve that bounded service through final verification.
Set `DATABASE_URL` for Turbo or Postgres suites can silently skip. Recheck Maxis
load/reservations and worktree ports before heavy work; no normal services in
Fedora and no displaced existing listener. After each server start/restart,
verify process/health and dev admin's `@vite/client` where applicable.

The one final private PR waits for all tranches integrated, full brief audit,
accurate supported-language strings, focused checks and rendered-flow evidence.
Attach only visibly changed states in matching Before/After desktop/phone pairs;
preserve screenshots outside the repository and disposable worktrees. Public
executor changes follow that repository's protected workflow separately; the
private PR contains the reviewed pin, not copied public implementation.

The coordinator owns the final private PR and green-check merge workflow. A
required successful skip for an unchanged native component is not installed
engine evidence. After merge, exact-SHA server promotion follows
[redeploying](../../deployment/redeploying.md). Engine/native changes justify
their own scoped packaging; unchanged Nessie mobile/desktop wrappers do not.

Source merge, server deployment, public executor signed publication, exact
artifact installation and a future compatible fork/wrapper release are recorded
separately. Preserve existing signing publishers, MSI/bundle/service identities,
pairing keys, durable state and custody barriers. Use immutable payloads and
normal protected release paths; never publish the mutable npm downloader or an
unsigned candidate as the finished executor. Do not perform an install/release
or disturb retained T3 sessions under the design assignment's authority.

After delivery, remove only completed safe-to-remove task worktrees/branches.
Durable state, sanitized evidence and installation/recovery manifests survive
their removal. Report anything blocked or preserved. A missing device,
provider credential, stop proof, database extension or signing identity leaves
its criterion open with the concrete next dependency; it never becomes a
blanket parity claim.
