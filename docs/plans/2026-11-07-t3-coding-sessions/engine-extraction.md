# T3 session engine extraction and custody ports

Status: exact-source technical design, 7 November 2026. This document does not
claim a working runtime, installed provider eligibility, or feature parity.
It incorporates D01 at private integration revision
`e262c3c5890964d518a3f387c6856262d35a0226`; public preparation
`f8977276` remains source preparation, not runtime proof.

The later [checkpoint ledger](gap-audit.md#evidence-cutoff-and-resolved-repetitions)
records T01/T02/C05 source advances and proof limits at private `ddb0cd1f38`.
The technical design below remains the extraction contract. T02 `6dbf5e39` is
pushed/fetched but unintegrated at this assignment; a later reported file-backed
history proof lacks a pushed follow-up identity here. No lifecycle/provider/native
readiness is inferred from that report.

Extract the session engine from source. Existing lower Effect layers can supply
real storage and orchestration without `runServer`, but neither exported runtime
aggregate is a safe executor embedding. Startup, process creation, callback
authority, settings and resource ownership need explicit composition seams.
Replacing `ProviderHost` or `ChildProcessSpawner` alone is insufficient.

## Evidence and isolation

- Nessie worktree: `C:\Users\ondre\.t3\worktrees\Nessie\t3-c8e19cb4`.
- Branch: `t3/t3-session-engine-extraction`; base:
  `edfd19611e5fc4f5a8ca204300c59ac8f636d802`.
- Executor reference pin: `18f9051fbad098de9f39a99696b58ff88c334729`.
- T3 source revision: `25bf84ab07f53f141c20239c63e383823a9d5ea0`.
  Below, `S/` means `apps/server/src/` at that revision; `P/` means `packages/`.
  [Pinned upstream tree](https://github.com/pingdotgg/t3code/tree/25bf84ab07f53f141c20239c63e383823a9d5ea0).
- Source was read only from the coordinator's `.artifacts/t3-reference` and
  executor reference. Missing root lock/workspace manifests were read directly
  from C02's existing `.artifacts/t3-package/source.tar`, without extracting or
  modifying it. C02's capsule preparation is not duplicated here.
- Inspection used source reads and small Node scripts. No dependency install,
  compilation, test suite, server, credential access, or live-session operation
  ran. ChatterBox tools were not available in this tool inventory.

The package identity problem remains decisive: the published downloader is not a
session library, and its source identity is not the required revision. C02 owns
the verified source capsule. This supplement concerns its execution boundary.

## Dependency DAG

Arrows point from a consumer to prerequisites. These are runtime service edges;
TypeScript import closure is larger because several modules combine service tags
with application implementations. Executor-owned leaves require the prerequisite
refactors below; they are not existing upstream exports.

```text
Executor session composition + ordered lifecycle
|
+-- state-directory ownership lease before opening a writable engine
+-- public operation adapter -> ThreadMessageIntake / wire projection
|
+-- ThreadLaunchService.layer
|   +-- ProjectService + ManagedProjectFolders + ProjectSetupScriptRunner
|   |   +-- workspace paths / git / setup trackers / admitted terminal
|   +-- ThreadManagementService.layerWithLegacyImporter
|       +-- Orchestrator.layer
|       |   +-- CommandPolicy.layer + ThreadForkService.layer
|       |   +-- ContextHandoffService.layer + RuntimePolicy.layerFromProjectStore
|       |   +-- CheckpointService.layer -> CheckpointStore + GitVcsDriver
|       |   +-- ProviderSwitchService.layer -> ProviderAdapterRegistryV2
|       |   +-- ProviderSessionManager.layer
|       |       +-- ProviderAdapterRegistryV2 -> explicit ProviderInstanceRegistry
|       |       +-- ProviderEventIngestor.layer -> EventSink + projections + git
|       |       +-- CommandOutputHub.layer
|       |       +-- McpSessionRegistry + McpProviderSessions
|       +-- actual LegacyV1ThreadImporter.layer
|       +-- receipts + settings + shared ThreadCommandExecutor
|
+-- EffectWorker.layer + layerExecutor + runDaemon
|   +-- ProviderTurnStartService.layer
|   |   +-- ProviderAuthService.layer -> instance registry + sessions + projections
|   |   +-- RunExecutionService.layer -> ingestion + checkpoints + item positions
|   |   |   +-- real McpAppModelContext; optional preview activity integration
|   |   +-- context handoff + runtime policy + project/git/workspace
|   +-- ProviderTurnControlService.layer + RuntimeRequestService.layer
|   +-- RunFinalizationService.layer -> CheckpointCaptureService.layer
|   +-- CheckpointRollbackService.layer
|   +-- ThreadTitleRegenerationService.layer -> actual text generation
|   +-- real resource cleanup owners
|
+-- ProviderRuntimeRecoveryService.layer
|   +-- projections + EventSink + EffectOutbox + settings + ID allocator
+-- ProviderContinuationService.layer
|   +-- same ProviderContinuationRequests.layer + threads + ID allocator
|
+-- EventSink.layerFromStores
|   +-- EventStore.layerFromOrchestrationEventStore
|   |   +-- persistence/OrchestrationEventStore.layer
|   +-- CommandReceiptStore.layerFromApplicationReceipts
|   |   +-- persistence/OrchestrationCommandReceipts.layer
|   +-- ProjectionStore.layer + ProjectStore.layer
|   +-- EffectOutbox.layer + TurnItemPositionStore.layer
|       [all use the SAME SqlClient, transaction context and layer instances]
|
+-- SQLite + migration/import boundary
|   +-- Sqlite.layerFromPath / layerMemory
|   +-- shared/nodeSqliteClient -> node:sqlite, inline reader/checkpoint workers
|
+-- source CodexAdapterV2 / ClaudeAdapterV2
    +-- CodexAppServerClientFactory -> admitted Effect ChildProcessSpawner
    |   +-- effect-codex-app-server/client.layerChildProcess -> JSON-RPC client
    +-- ClaudeAgentSdkQueryRunner -> SDK spawn port AND history worker port
    +-- executor host admission / native child creation / positive tree clearance
    +-- opaque credential control; never arbitrary access to profile token bytes
```

There is no required `server.ts`, `runServer`, public app listener, Clerk login,
cloud relay, preview browser or telemetry exporter in this target DAG. Provider MCP callbacks
still require a real executor-owned endpoint/transport. Excluding the T3 server
does not make those callbacks disappear.

## Existing constructors and Context tags

These symbols exist at the pinned revision. `makeOrchestrator` and most service
`make` functions are private; consume their exported layers instead of inventing
constructors or importing private functions.

| Exact source module | Constructor/export | Supplied Context tag |
| --- | --- | --- |
| `S/persistence/Sqlite.ts:47` | `layerFromPath(dbPath)`, `layerMemory`; avoid `layerConfig` for a fresh owned database | `effect/sql/SqlClient.SqlClient` |
| `S/persistence/OrchestrationEventStore.ts:775` | `layer` | `OrchestrationEventStore` |
| `S/persistence/OrchestrationCommandReceipts.ts:166` | `layer` | `OrchestrationCommandReceiptRepository` |
| `S/orchestration-v2/EventStore.ts:156` | `layerFromOrchestrationEventStore`; `layer` supplies its own repository | `EventStoreV2` |
| `S/orchestration-v2/CommandReceiptStore.ts` | `layerFromApplicationReceipts`; `layer` supplies its own repository | `CommandReceiptStoreV2` |
| `S/orchestration-v2/{ProjectionStore,ProjectStore,EffectOutbox,TurnItemPositionStore}.ts` | each module's `layer` | `ProjectionStoreV2`, `ProjectStoreV2`, `EffectOutboxV2`, `TurnItemPositionStoreV2` |
| `S/orchestration-v2/EventSink.ts:1122` | `layerFromStores` | `EventSinkV2` |
| `S/orchestration-v2/CommandOutputHub.ts:121` | `make`, `layer` | `CommandOutputHub` |
| `S/orchestration-v2/Orchestrator.ts:14585` | `layer` | `OrchestratorV2` |
| `S/orchestration-v2/ThreadManagementService.ts:1658` | `layerWithLegacyImporter` | `ThreadManagementService` |
| `S/orchestration-v2/ThreadLaunchService.ts:1170` | `layer` | `ThreadLaunchService` |
| `S/orchestration-v2/legacy/LegacyV1ThreadImporter.ts:822` | `layer` | `LegacyV1ThreadImporter` |
| `S/orchestration-v2/ProviderSessionManager.ts:318` | `layerWithOptions`, `layer` | `ProviderSessionManagerV2` |
| `S/orchestration-v2/EffectWorker.ts:71,636,888` | `layerExecutor`, `layerWithOptions`, `layer`, `runDaemonWithOptions`, `runDaemon` | `OrchestrationEffectExecutorV2`, `OrchestrationEffectWorkerV2` |
| `S/orchestration-v2/ProviderRuntimeRecoveryService.ts:185` | `make`, `layer` | `ProviderRuntimeRecoveryService` |
| `S/provider/ProviderInstanceRegistry.ts:452,600` | `makeProviderInstanceRegistry({drivers, configMap, blockedReason})`, `layer(input)` | `ProviderInstanceRegistry`, `ProviderInstanceRegistryMutator` |
| `S/orchestration-v2/ProviderAdapterRegistry.ts:62` | `layerFromProviderInstanceRegistry` | `ProviderAdapterRegistryV2` |
| same registry module, final exports | `layerFromAdapters`, `layerFromAdaptersEffect`, `layerSingle` | `ProviderAdapterRegistryV2` only; these omit auth-access wrapping and metadata |
| `S/provider/ProviderAuthService.ts:85` | `makeProviderAuthService`, `layer` | `ProviderAuthService` |
| `P/provider-core/src/server/ProviderHost.ts` | `ProviderHost.of(value)` through `Layer.succeed` | `ProviderHost` |
| `S/orchestration-v2/Adapters/CodexAdapterV2.ts:1380,1572,1647,1715` | `layerAppServerClientFactory`, `createCodexAdapterV2`, `makeCodexAdapterV2` | `CodexAppServerClientFactory`; adapter is a `ProviderAdapterV2.Service` value |
| `P/effect-codex-app-server/src/client.ts:98,304` | `make`, `layerChildProcess(handle, options)` | `CodexAppServerClient` |
| `S/orchestration-v2/Adapters/ClaudeAdapterV2.ts:681,1148,4862,12353` | `layerQueryRunner`, `makeClaudeAdapterV2`, `createClaudeAdapterV2` | `ClaudeAgentSdkQueryRunner`; adapter is a `ProviderAdapterV2.Service` value |
| `S/terminal/Manager.ts:1477,1510` | `make`, `makeWithOptions` | returned `TerminalManager.Service`; bind with its tag |
| `S/processRunner.ts:390` | `make`, `layer` | `ProcessRunner` |

Context identifier strings follow their module-qualified names, for example
`t3/orchestration-v2/Orchestrator/OrchestratorV2`,
`t3/orchestration-v2/Adapters/CodexAdapterV2/CodexAppServerClientFactory`, and
`@t3tools/provider-core/server/ProviderHost`. Preserve the original tag objects:
two bundled copies of Effect, contracts or provider-core are not interchangeable.

Important composition details:

1. `EventSink.layerFromStores` shares the worker's outbox. Its simpler `layer`
   internally provides stores. Creating another outbox loses in-memory wakeups.
   Reuse the same `ProviderContinuationRequests.layer` and `IdAllocator.layer`
   references across adapters, orchestration and continuation worker as well.
2. `ThreadManagementService.layer` deliberately supplies
   `layerLegacyV1ThreadImporterNoop` at lines 1634–1656. It is unsuitable here.
3. `Orchestrator.layer` and `ThreadManagementService.layerWithLegacyImporter`
   both provide `ThreadCommandExecutor.layer`; preserve that exact shared layer
   reference when assembling one runtime, rather than manufacturing new locks.
4. `RuntimePolicy.layer` alone is not the project/managed-policy resolver. Use
   `layerFromProjectStore`, preserving the ceiling and provider runtime modes.
5. `ProviderAdapterRegistry.layerFromAdapters*` is useful for an isolated
   adapter exercise, but does not replace the actual provider directory,
   shared-binding auth locks or catalog needed by the full engine.
6. `getThreadTranscript` requires `ServerEnvironmentIdentity` at call time
   (`ThreadManagementService.ts:680`), even after its layer has been built.
7. `createCodexAdapterV2` calls `materializeCodexShadowHome`; this can touch
   native homes before any turn starts. The lower `makeCodexAdapterV2(options)`
   permits an explicit synthetic home/client factory without that preparation.

## Minimal source closure and package boundary

Consume C02's immutable capsule as a pinned build dependency and generate a
dependency module with independently importable contract, persistence, engine,
sync and provider entrypoints. Follow D01's T02 paths:
`E/vendor/t3-session/**`, `E/patches/t3-session/extraction/**`,
`E/src/t3-session/engine/**`, and `E/scripts/build-t3-session-engine.mjs`.
`E` means the public executor repository. First-party manifest/export wiring is
T01's ownership; capsule inclusion/build transforms are T02's. Keep OS/native
adapters under D01's `E/src/t3-session/host/**` and provider families.

Do not copy the 15k-line orchestrator into first-party source and split it merely
to satisfy lint. Retain immutable upstream files in the build input; make small,
hash-checked boundary patches and generate the consumed module/declarations.
First-party adapters follow normal file/lint rules. No global lint exception or
new fork of session decisions is required. Neither contract nor engine entrypoint
starts at import, and the generated dependency does not launch the server app.

The smallest honest closure is defined by these roots plus their transitive
relative/workspace imports **after** the cuts below. This is a source-closure
specification, not a claim that the current graph already compiles independently.
Keep a generated closure manifest and fail packaging on a missing file/import;
do not keep adding arbitrary app modules until a broad server bundle builds.

| Ownership family | Exact source roots retained |
| --- | --- |
| Durable database | `S/persistence/{Sqlite,Migrations,initializeV2Database,reconcileV2PreviewMigration,databaseMigrationHead,Errors,OrchestrationEventStore,OrchestrationCommandReceipts,ProviderSessionRuntime}.ts`; the migration modules reached by `Migrations.ts`, including `Migrations/OrchestrationV2/`; `P/shared/src/nodeSqliteClient.ts` |
| Session state and decisions | `S/orchestration-v2/{Orchestrator,CommandPolicy,CommandReceiptStore,EventStore,EventSink,EffectOutbox,ProviderCommitBatch,ProjectionStore,ProjectStore,TurnItemPositionStore,ThreadCommandExecutor,ThreadManagementService,ThreadLaunchService,ThreadForkService,ContextHandoffService,ContextHandoffDelivery,RuntimePolicy,DispatchModeLimit,ThreadDeletion,ThreadMessageIntake,AttachmentClaims}.ts` and their pure decision modules; state-directory lock semantics from `S/{serverOwnership,serverRuntimeState}.ts` |
| Execution and recovery | `S/orchestration-v2/{ProviderAdapterRegistry,ProviderSessionManager,ProviderEventIngestor,ProviderSwitchService,ProviderTurnStartService,ProviderTurnControlService,RuntimeRequestService,RunExecutionService,RunFinalizationService,CheckpointService,CheckpointCaptureService,CheckpointRollbackService,CheckpointRestoreSafety,ProviderRuntimeRecoveryService,ProviderContinuationService,ThreadTitleRegenerationService,CommandOutputHub,NotificationMailbox,RestartContinuation,RestartBackgroundNote,QueuedRunOrder,assistantStreaming,UserFacingErrors,ResourceCleanupService}.ts` |
| Read/sync/history | `S/orchestration-v2/{ShellStream,ThreadStream,ThreadLiveEventCoalescer,LiveStreamBudget,WireProjection,ThreadFind,threadHistoryPaging,modelSwitch,toolOutputImageBytes}.ts`; `legacy/LegacyV1ThreadImporter.ts`; `S/project/{AgentSessionScanner,AgentSessionImporter,AgentSessionJson}.ts`; `S/sourceControl/threadPullRequests.ts` |
| Workspace and checkpoint operations | `S/project/{ProjectService,ManagedProjectFolders,ProjectSetupScriptRunner,ProjectCloneTracker,WorktreeSetupTracker}.ts`; actual project enrichment/workspace owners; `S/checkpointing/{CheckpointStore,Diffs,Errors}.ts`; actual `S/git/`, `S/vcs/`, `S/workspace/workspaceLease.ts`, `S/worktreesDirectory.ts`, `S/processRunner.ts` closures used by those services |
| Codex | `S/orchestration-v2/Adapters/{CodexAdapterV2,ProviderTextDeltaCoalescer}.ts`; their protocol/attachment/model/selection helper imports under `S/provider/`; `P/effect-codex-app-server/src/{client,rpc,protocol,schema,errors}.ts`, generated schema modules and `_internal/` dependencies |
| Claude | `S/orchestration-v2/Adapters/{ClaudeAdapterV2,ClaudeTaskOutputTail,claudeWorkflowProgress,ProviderTextDeltaCoalescer}.ts`; workflow transcript/answer/file-read dependencies; `S/provider/Drivers/{ClaudeExecutable,ClaudeHome,ClaudeSkills,ClaudeSkillDispatch}.ts`; model/attachment/request helpers; `S/claudeHistoryWorker.ts` and the worker entry behavior, moved to a fixed executor child command |
| Real tools and bytes | `P/provider-core/src/server/{McpProviderSessions,mcpSession,ProviderContinuationRequests,ProviderAdapter,IdAllocator,driver,auth}.ts` and their actual helper imports; `S/mcp/{McpSessionRegistry,McpInvocationContext}.ts`; `S/mcpApps/{McpAppModelContext,McpAppSnapshot,McpAppRequests}.ts`; attachment store/path/document-text behavior; secret-request owner; admitted terminal owner |
| Shared contracts | `P/contracts/src/` current barrel/schema closure; referenced `P/shared/src/` subpaths from the rows above; `P/provider-core/src/` server/shared closure. Retain original source exports internally or rewrite every import in one audited manifest. |

These lists do not authorize copying all `S/project/`, `S/provider/`, or the
whole shared package into a runtime barrel. For example, `serverSettings.ts`
imports secret providers, source-control secrets and managed policy; terminal
imports hydration; provider registry imports the built-in catalog; runtime
finalization imports pull-request services. A source-only import walk confirms
these paths even when their live layers are never provided.

Preserve `ThreadFind`'s markdown/search dependencies: the server searches the
same parsed text the client displays. They are not disposable rendering UI.
Likewise, JSON schema fields for token usage and provider limits remain readable
for existing wire/history compatibility. No stats or billing UI is introduced.

### Locked runtime versions

The source's `catalog:` strings are not usable dependency versions outside its
workspace. C02's archive supplies the exact `pnpm-workspace.yaml` and
`pnpm-lock.yaml` importer for `apps/server`:

| Dependency | Exact source-lock version / qualification |
| --- | --- |
| `effect`, `@effect/platform-node`, `@effect/platform-node-shared` | `4.1.2` for all three; use one Effect instance, not Effect 3 APIs |
| `@anthropic-ai/claude-agent-sdk` | `0.3.316`; peer resolution includes `@anthropic-ai/sdk@0.93.0`, `@modelcontextprotocol/sdk@1.29.0`, `zod@4.6.5` |
| `diff`, `proper-lockfile`, `yaml`, `zod` | `8.0.3`, `4.1.2`, `2.9.0`, `4.6.5` respectively |
| Native terminal | `node-pty@1.2.0-beta.15`, with upstream patch hash `f1e680afec85f650699ea756f91f469844ec4c976f4f168492a45c6b3f67d651`; only needed by the retained terminal adapter |
| Search/markdown | `unified@11.0.5`, `remark-parse@11.0.0`, `remark-gfm@4.0.1`, `remark-breaks@4.0.0`, `remark-rehype@11.1.2`, `remark-math@6.0.0`, `rehype-raw@7.0.0`, `rehype-sanitize@6.0.0`, `mdast-util-directive@3.1.0`, `micromark-extension-directive@4.0.0`, `micromark-util-character@2.1.1`; preserve the reached upstream math/table/micromark patches and overrides |
| Additional shared parser/crypto imports, when reached | `mdast-util-to-hast@13.2.1`, `property-information@7.2.0`, `micromark-util-types@2.0.2`, `@noble/curves@1.9.1`, `@noble/hashes@1.8.0`; do not install the full shared package's unrelated exports |
| Optional reached archive helpers | `stream-chain@4.2.5`, `stream-json@3.6.0`, `yauzl@3.4.0`; include only if the selected attachment/native-history closure reaches them |
| Workspace code | contracts version says `0.1.7`; shared/provider-core/effect-codex-app-server are private workspace source, all pinned to `25bf84ab…`, not fetched as similarly named npm libraries |
| Runtime/toolchain | server Node range `^22.16 || ^23.11 || >=24.10`; upstream root pins Node `26.12.1`, pnpm `12.14.0`; declarations use `@types/node@24.12.4` |

The executor currently uses pnpm `10.22.0`, TypeScript `^5.9.3`, Zod 3 and Node
20 declarations. Do not silently upgrade that workspace or assert its packaged
Node supports this engine. Independently qualify the chosen runtime's
`node:sqlite` operations and pinned Effect/declaration compilation. Upstream's
`UnsupportedNodeSqliteVersionError` is real, not a dependency to silence.
Preserve MIT attribution/license and applicable third-party patches/notices.

G09 additionally found the reached Muse SDK 1.4.6 raw-process-exit patch absent
from the original capsule selection. Inventory all reached dependency patches,
including original hashes, before qualifying that driver; version any added
source inputs without mutating the frozen capsule. Cursor requires adjacent SDK
chunks, native/platform packages and executable helpers with their resolution
layout bound to the release. Dynamic `createRequire` and in-process SDK execution
need an explicit manifest/containment seam beyond static import/spawner coverage.

## Mandatory source cuts, with exact ownership

Each row is a prerequisite patch family. These are implementation work, not
permission to provide successful dummy services.

| Family / symbols to change | Required cut and why existing layers do not solve it |
| --- | --- |
| Composition/lifecycle: `runtimeLayer.ts`, `serverRuntimeStartup.ts` (`runOrderedV2StartupPhases`, shutdown finalizer) | Export a session-only builder and real ordered lifecycle. `layer` and `layerProduction` construct services; neither starts `EffectWorker.runDaemon` or performs startup recovery. The server startup also owns HTTP readiness, cloud launchers, keybindings and welcome bootstrap; embedding it imports the product. |
| Configuration/identity: `config.ts`, `serverSettings.ts` (`ServerSettingsService`), `environment/ServerEnvironment.ts` (`ServerEnvironmentIdentity`) | Move service definitions from app implementations; introduce an explicit session path/settings/identity constructor backed by executor-owned state. Preserve ready/start, serialized snapshots, writes and buffered subscriptions. `layerTest` has empty change streams and is not a production settings implementation. Stable environment identity must come from executor mapping, never the current cwd or a new random ID at every open. |
| Provider directory: `ProviderInstanceRegistry`, `ProviderAdapterRegistry`, `RuntimePolicy`, `ProviderRegistry`, `Drivers/{CodexDriver,ClaudeDriver}` | Accept explicit drivers/instances with real metadata, auth and continuation identity; split session directory from status/update/usage catalog. Preserve `layerFromProviderInstanceRegistry`'s shared-binding `auth.withAccess` checks. Static `builtInDrivers`/hydration imports every provider; `layerFromAdapters` drops required auth and metadata. |
| Credentials: `ProviderHost`, `ProviderCredentials`, `ProviderAuthController`, `ProviderHostLive`, `ProviderCredentialStore`, `CodexChatGptAuth`, `CodexManagedRuntime`, `CodexManagedTokenBroker` | Separate provider-native sign-in/control from T3-owned byte-store auth. `ProviderCredentials.binding.owner` is fixed to `t3`; `ProviderAuthController` allows only `provider` or `t3`. Add a typed executor binding/error path, or remove byte-storage from the engine entirely in favor of opaque credential control. `ProviderHost.credentials` acquisition currently has no failure channel. Do not implement an executor profile as T3's raw `get/set/remove` token store. |
| Process factories: `CodexAppServerClientFactory`, `ClaudeAgentSdkQueryRunner`, `runClaudeWorker`, `spawnClaudeProcessGroup`, `CodexProvider.withCodexAppServerClient`, `ProcessRunner`, text-generation/probe/install helpers | Require the admitted child factory at every process boundary. Codex factory uses `ChildProcessSpawner.spawn`; Claude SDK open bypasses it with direct Node spawn. Its native fork/history worker also needs a fixed compiled executor child entry, not a sibling T3 server script. Make provider probes and automatic title generation use the same fence. Updates/installers must be explicit host operations, not engine startup work. |
| Provider callbacks: `McpSessionRegistry.makeWithOptions`, `ProviderSessionManager`, `McpProviderSessions`, `McpAppRequests`, `SecretRequests` | Export a constructor taking an actual callback endpoint and captured admitted authority. Current registry derives `HttpServer.address`/`ServerEnvironment`, has a global singleton and issues hash-indexed tokens. Replace transport/authority source, retaining lifetime/revocation and exact thread/provider scope. Replace `ServerSecretStore` with T13's required authorized canonical save/use port, then sealed owner/request delivery; one-shot expiry erases only transport material. C05 privacy/refusal is not this port. |
| Cleanup and terminal: `ResourceCleanupService`, `RunFinalizationObserver`, `terminal/Manager.makeWithOptions`, `P/shared/src/PtyAdapter.ts` | Require actual owners for attachments, terminals and retained scheduled tasks. Default `ResourceCleanupService` is successful no-op; default finalization observer drops workspace/PR refresh. Split app preview/schedule integration by resource ownership, preserving deletion/finalization outcomes. Terminal's process table is a safety dependency; replace the native telemetry service with the native process inspector, not an empty table. PTY spawn must be admitted separately from Effect process spawn. |
| Preview coupling: `RunExecutionService`, both SDK/client factory layers, `preview/{PreviewAgentActivity,PortScanner}.ts` | `PreviewAgentActivity` is a real small in-memory active-turn registry, not a browser. `PortDiscovery` mixes agent tracking with listener scan/kill. Extract the lifecycle tracking interface or remove preview observation at these call sites explicitly; do not supply a fake scanner. If preview/server controls are later exposed, use their real owner. |
| Instrumentation: `telemetry/ProviderUsageAnalytics.ts` (`ProviderTurnAnalytics`), `RunMetrics`, `observability/{Metrics,Attributes}.ts` | Separate declarations/hooks from exporters and app registries. Omit telemetry registration explicitly. These observers may be disabled without changing domain outcomes; event/receipt persistence and provider failure handling must remain. `RunMetrics.prepare` reads lineage inside the transaction solely for metrics and can be removed with its matching record call. |
| Import-only contamination: `RunFinalizationService.layerObserver`, `source-control-definitions/registry`, app settings/driver barrels | Patch the build entry/dependency seam so app observers live outside the engine and pure identities import directly. The canonicalizer import in `Orchestrator` currently reaches all source-control definitions through a registry re-export. Preserve PR link keys/canonicalization while avoiding unrelated live vendor drivers. Keep upstream decision files immutable in the capsule; no arbitrary size-driven splitting or lint exemption. |
| Writer ownership: `serverOwnership.acquireServerOwnership`, `serverRuntimeState` | Preserve the retained SQLite `BEGIN EXCLUSIVE` ownership handle, inode replacement check, runtime-generation publication and release ordering. Current `acquireServerOwnership(statePath)` also checks legacy/cloud boot services; isolate the ownership kernel from app service discovery through an extraction patch. An imported source needs T04's explicit handoff and a separate owned destination; never open its original live database as a new writer. |

Do not classify `UsageLimitRecoveryWorker` as telemetry: it changes run recovery
and retry behavior. Likewise, `ProviderContinuationService`, scheduled-run
cleanup, MCP app context, auth invalidation, terminal process inspection,
checkpoints and finalization are real dependencies. Retain the relevant behavior
or expose an explicit unsupported capability before accepting its commands.
Historical rows must remain readable regardless of current capability admission.

## Typed executor ports

The following interfaces are proposed additions, not existing exports. Alias
original schema/service method types where possible. Keep authority out of raw
wire commands: the executor gateway resolves a current owned grant before
calling these ports.

```ts
type LaunchKind = "provider" | "provider-probe" | "history-worker"
  | "text-generation" | "git" | "setup" | "terminal" | "document-parser"
  | "acp-tool-bridge" | "browser-resource" | "device-resource" | "speech-worker";

interface SessionLaunchContext {
  readonly environmentId: string; // original opaque source identity
  readonly threadId: ThreadId;
  readonly providerSessionId?: ProviderSessionId;
  readonly kind: LaunchKind;
  readonly grant: ExecutorSessionGrant; // opaque, executor-created, epoch bound
}

interface AdmittedProviderChild {
  readonly child: ChildProcess; // original Node streams/events for SDK callers
  readonly identity: CodingProcessIdentity;
  readonly stop: () => Promise<"stopped" | "unknown">;
}

interface SessionChildFactory {
  readonly open: (
    context: SessionLaunchContext,
    input: { command: string; args: readonly string[]; cwd: string;
      env: NodeJS.ProcessEnv },
  ) => Effect.Effect<AdmittedProviderChild, SessionCustodyError, Scope.Scope>;
}

interface SessionCredentialControl {
  readonly binding: { readonly owner: "nessie-executor"; readonly key: string };
  readonly status: Effect.Effect<ProviderAuthState, SessionCustodyError>;
  readonly withAccess: <A, E, R>(
    context: SessionLaunchContext, use: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | SessionCustodyError, R | Scope.Scope>;
  // Typed owner-bound start/respond/cancel/disconnect operations delegate to
  // the existing credential runtime. No get/set/refresh-token byte API here.
}
```

`ExecutorSessionGrant` and `SessionCustodyError` need executor-owned schemas;
they are not a type assertion over a browser-supplied object. Errors must retain
denied, revoked, incompatible-runtime and unknown-stop distinctions.

Creation/probe/resource contexts without an existing thread require an explicitly
admitted creation/resource scope in the final discriminated port; do not fabricate
a thread or turn absence into environment-wide authority. The kinds above name
ownership cuts, not permission to run raw commands. Document parsing, ACP bridge
and terminal fallback, SDK-owned Cursor/Muse execution, browser/device/speech
workers and auth PTYs need actual supported factory adapters. Fixed immutable
helper entries replace `bin.ts`, evaluated loaders and self-invocation of the
excluded app. Keep unsupported operations refused until their native boundary exists.

Map the child factory to existing executor code in this order:

1. Launch the session host/control child through
   `src/executor-child-command.ts:executorChildCommand`. Managed packages choose
   the fixed verified `nessie-executor-native managed-runtime -- …` entry.
   This proves that executor child; it does not certify an arbitrary CLI binary.
2. Resolve `createHostProcessControl(entry)` from
   `src/coding-session/agent-guard.ts`, and reject `control.refusal`.
3. Call `admitPersonalHostExecution(label, authority, guard)` from
   `src/personal-host-execution.ts` before any provider/probe/setup/PTY launch.
   Recheck `assertPersonalHostExecution` before sensitive follow-on operations.
4. Spawn with `CodingProcessControl.spawnAgent`; bind the pending identity,
   then the birth-checked result of `identifySpawned` or `identify`, to
   `PersonalHostExecutionLease.bindExecution`. Adapt the existing
   `startAgentProcess` lifetime algorithm into a byte-stream child owner; do not
   reuse its line parser as an SDK transport.
5. Bridge Node streams to Effect's `ChildProcessSpawner.make` and
   `makeHandle`. The handle must implement `pid`, `exitCode`, `isRunning`,
   `kill`, `unref`, `stdin`, `stdout`, `stderr`, `all`, `getInputFd` and
   `getOutputFd` with real behavior. Refuse unsupported commands, inherited
   stdio, shell/pipeline forms or extra FDs instead of silently delegating to
   NodeServices. Install the admitted tag at each consuming layer's boundary;
   never rely on the merge order of two spawner implementations.
6. For Claude, acquire admission asynchronously before `query`. Supply the
   SDK's synchronous `spawnClaudeCodeProcess` callback from that retained
   admitted scope. Each callback invocation must consume its own authorized
   launch; do not reuse a spent admission on SDK restart. Source changes are
   needed to attach birth evidence and reject late/repeated callback starts.
7. Interrupt/close through native process control. Release a host lease only
   when `stopTree(identity, snapshot)` positively returns `stopped`. Root exit,
   transport EOF, an Effect finalizer or `killTree(): Promise<void>` is not that
   proof. Preserve unresolved registrations and surface an unknown outcome.

`acquireNativeControlLease` retains a nonce-bound native inventory/barrier hold;
it is not a provider launch grant or permission to release personal protection.
Keep its actual native command vocabulary. Do not invent a generic bypass
command or pass the provider executable as the managed executor entrypoint.

### Existing personal protection blocks arbitrary provider execution

At executor pin `18f9051…`, `PersonalInferenceGuard.register` in
`src/personal-inference-guard.ts:199` unconditionally rejects
`kind === 'host_execution' && state.protection` with
`personal_inference_host_isolation_required`. The supplied authority is parsed
only after that check. A current owner/run grant does not bypass it.

`src/chatgpt-credential-store.ts:ChatgptCredentialStore.load` explicitly belongs
inside a registered credential process. `runChatgptCredentialRuntime` establishes
native/profile/generation custody before reading or rotating credentials.
Mapping it to `ProviderCredentials.get` would export token objects into an
arbitrary coding host, and T3's own managed token broker is not that authority.

Personal-provider eligibility therefore requires a separate coordinated native
and profile patch: `personal-inference-guard`, `personal-host-execution`,
`chatgpt-credential-runtime`, `chatgpt-managed-runtime`, profile access/authority,
native managed-release/admission and each platform's host/creation consumers.
It must define a real eligible provider execution boundary, preserve rotating
refresh ownership, exact source/consent/epoch binding and full-tree clearance.
Keep the current refusal until this is proven. A scripted credential-free
provider can prove engine execution now; it cannot prove personal login.
See [managed runtime custody](../../executor-protocol/managed-runtime-custody.md).

## Public API after extraction

Secret callback ports are required services above the canonical API broker, not
bindings to `ServerSecretStore`, its lifetime `SecretResolver`, or a low-level
random-reference put. T13 owns authorization, idempotent Infisical save,
reconciliation and narrowly scoped use/delivery; C04 supplies metadata authority.
The engine retains original request semantics using safe references/ordinals.
Cleanup erases delivery material while preserving the saved vault record. C05
source privacy and masked-question refusal do not implement that port.

Proposed package exports:

- `./persistence`: real SQLite builder, repositories, event/receipt/projection
  layers, versioned migration/import entry; no database inferred from HOME.
- `./core`: original service tags and schemas; `makeSessionEngineLayer(input)`
  providing `ThreadManagementService`, `ThreadLaunchService`, `ProjectService`,
  `CommandOutputHub` and a required `SessionEngineLifecycle` service.
- `./providers/codex` and `./providers/claude`: lower adapter factories and
  typed process/auth requirements, without status/update/usage aggregators.
- `./sync`: original wire projection, bounded snapshots, paged history,
  shell/thread stream helpers and command receipt result types. Nessie's
  transport consumes these shapes without importing server HTTP/auth routes.
- `./testing`: projection replay oracle and scripted protocol fixtures; no
  production export that selects test services from environment variables.

The sync subpath retains the real `ShellStream` exports
`loadSubscriberShellSnapshot`, `loadShellSnapshotParts`,
`loadOlderSettledThreadsPage`, `bufferShellLiveStream`,
`composeShellStreamWithEnrichment`, `skipUnchangedThreadShells`, and the snapshot
item builders. Retain `ThreadStream.buildBoundedThreadStreamSnapshot`,
`boundedSnapshotResponseFields` and `decideThreadResume`, together with
`ThreadManagementService` history/search/snapshot methods. These are constructors
and pure helpers, not an independently exported sync daemon. Wire them to the
existing transport's subscription and cancellation scope.

`SessionEngineLifecycle.start` must await settings readiness, reconcile legacy
shells, perform `ProviderRuntimeRecoveryService.recover`, recover delegated
tasks, and fork the real outbox worker before reporting command readiness.
Use the order in `serverRuntimeStartup.ts:424–440,535–559`. Start the shared
continuation consumer and import/background workers under the same scope.

Bind real continuation/resource owners, not successful `AgentScope`, cleanup or
finalization defaults. Functional demand leases, PR watch reactors and process
inspection are session dependencies despite looking like background telemetry.
History-only composition must quarantine schedule rows plus pending webhook
snapshots/replay journals and all executable queues; default parked activation
can start workers immediately. See [A05–A14](gap-audit.md) for exact source cuts
and required fault fixtures. A provider reporting interrupted or a released SQLite
lock never authorizes native custody release while descendants remain unproven.

`stop` first closes admission, interrupts effect claims, runs
`prepareForShutdown` ensuring `ProviderSessionManager.shutdown`, then
`reconcile('shutdown')` (`serverRuntimeStartup.ts:461–486`). Provider scopes and
native holds close in that order. A failure leaves durable recovery/custody
evidence; it does not manufacture a clean shutdown receipt.

## T01 source-contract seam before consumers start

T01 can establish the wire/schema foundation independently of executable engine
composition. Both must consume the **same immutable source capsule**. T01 must
not wait for a full server build, invent DTOs while waiting, or treat C02's source
preparation as a working operation dispatcher.

Agree one generated dependency entry, logically
`@nessie/t3-session-source/contracts`, with T01 owning first-party package/export
wiring and T02 owning the source/build adapter. The name is proposed; these are
the required exports and acceptance conditions regardless of its final name:

| Export family | Exact authoritative source, with no transcription |
| --- | --- |
| Source identity | Literal commit `25bf84ab07f53f141c20239c63e383823a9d5ea0`, capsule/archive digest, ordered extraction-patch digests, generated module/declaration digest and contract selection digest; independent engine/runtime generation |
| Entity IDs | `P/contracts/src/baseSchemas.ts`: `EnvironmentId`, `ProjectId`, `ThreadId`, `CommandId`, provider/session/turn/run/message/item/request/checkpoint IDs. These are branded trimmed nonblank strings, not UUID schemas. Retain original decoded and encoded types. |
| Operation schemas | `P/contracts/src/orchestrationV2.ts:3590,4228`: `ORCHESTRATION_V2_WS_METHODS`, `OrchestrationV2RpcSchemas`, all referenced schema values/types; source `rpc.ts` RPC descriptors for error and stream semantics |
| RPC constructors | `P/contracts/src/rpc.ts:2010`: `WsRpcGroup`; derive a selected group from the original `requests` entries and exact allowed tags, following the existing `ws.ts:670–682` `RpcGroup.Rpcs`/type-guard/`RpcGroup.make` pattern. Do not expose all group methods or use a prefix as an authorization rule. |
| HTTP constructors | `P/contracts/src/environmentHttp.ts:999`: `EnvironmentHttpApi.groups.orchestration` and explicitly selected descriptor/auth/config/file/resource groups from the ledger. This already exposes endpoint definitions; private query constants do not need to be rewritten or exported just to guess their shapes. |
| Protocol and capabilities | `P/contracts/src/environment.ts`: protocol version `2`, query/header constants, `ExecutionEnvironmentDescriptor` and `ExecutionEnvironmentCapabilities`; original config/provider capabilities and error schemas |
| Companion sync entry | `S/orchestration-v2/WireProjection.ts`: `projectThreadProjectionForWire`, `projectStoredEventForWire` and related transforms; `ThreadStream`, `ShellStream`, `threadHistoryPaging`; `P/contracts/src/orchestrationV2IdTable.ts` and reached compact/forward-compatible codecs. Engine-dependent transforms stay outside the contracts-only entry. |

The contracts entry's runtime import closure is schemas/Effect and pure source
helpers. It must not import `runtimeLayer`, `server.ts`, provider SDKs, native
credential stores, NodeServices, a process factory or an application startup
module. Runtime transforms with filesystem/native requirements belong to the
engine/sync entry, not this contracts-only entry.
Keep the wire `@t3tools/contracts.ServerConfig` distinct from the runtime
`S/config.ts:ServerConfig` Context service; an export alias can make this explicit.

A read-only static import/re-export walk from `P/contracts/src/index.ts` reached
**78 source files**, with no missing relative files and no external import other
than `effect` subpaths. This agrees with the pinned package manifest's sole
runtime dependency, `effect@4.1.2`. That 78-file schema closure is a concrete,
bounded first dependency for T01. It establishes source reachability, not a
compiled declaration bundle or a runtime codec test; those remain handoff gates.

### Derive the method relation, including the two dictionary exceptions

The source has **21** `ORCHESTRATION_V2_WS_METHODS` entries:

```text
dispatchCommand, getTurnDiff, getFullThreadDiff,
searchThreads, searchThread, searchThreadStream,
getArchivedShellSnapshot, getThreadFamily, getThreadTitles,
getWorktreeThreadIds, getOlderSettledThreads, getThreadProjection,
getWorkflowScript, getNativeChildWork, stopWorkflow, forceStopThread,
getTurnItem, launchThread, subscribeShell, subscribeThread,
subscribeCommandOutput
```

`OrchestrationV2RpcSchemas` contains 19 entries: **`searchThreads` and
`searchThreadStream` are absent**. Their real declarations are in
`rpc.ts:1761–1775`: streamed search uses `OrchestrationV2SearchThreadInput` /
`OrchestrationV2SearchThreadResult` with `stream:true`; cross-thread search uses
`OrchestrationV2SearchThreadsInput` / `OrchestrationV2SearchThreadsResult`.
Therefore the dictionary alone is not a complete transport manifest. Derive
input/output/error/stream relations from the actual selected `WsRpcGroup`
descriptors, using the dictionary only where it is authoritative. There is no
`orchestration.replayEvents` method in this revision's method constant; replay is
the existing shell/thread subscription behavior with `afterSequence`.

Use a mapped discriminated union for each method and its corresponding encoded
input/result/error, not `{method: AllowedMethod, input: Input<AllowedMethod>}`
with independent unions. The runtime validator must choose that method's
original codec and reject a different method's body. For TypeScript derivation,
the source's `P/client-runtime/src/rpc/protocol.ts` already demonstrates
`RpcClient.make(WsRpcGroup)` and extracting its client type. A selected group
gives the same relation without importing the entire client runtime. Preserve
whether the method returns an Effect result or Stream elements.

Generate a complete source method/endpoint/command ledger. Each selected row
must declare its original descriptor, finite/stream/byte kind, capability,
target extractor, authority level, result/error codec, receipt policy,
sensitivity and engine implementation slot. Every unselected row is explicitly
excluded or awaits its owning adapter. A source upgrade that introduces an
unclassified method/command fails generation. Do not use `unknown`, a broad JSON
record, arbitrary URL forwarding, or a type assertion as that implementation.

### Public wire operations need a real adapter above lower engine services

| Original public operation | Exact execution seam and mapping |
| --- | --- |
| `orchestration.dispatchCommand` | Original `OrchestrationV2Command` only. Wait for readiness; stamp trusted creation provenance with `ThreadManagementService.withCreationProvenance`; route `prepared-run.retry` to `ThreadLaunchService.retryPreparation`, other public commands through `ThreadMessageIntake.dispatchCommand`. Return original `{sequence}` only, not the engine's internal `storedEvents` or guessed provider completion. See `ws.ts:2043–2103`. |
| `orchestration.launchThread` | Original `OrchestrationV2ThreadLaunchInput`; add trusted `createdBy`/creation source inside the owner adapter and call `ThreadMessageIntake.launchThread`. This preserves attachment claims and ambiguous acceptance cleanup. Encode the result after `projectThreadProjectionForWire`; map actual errors to `OrchestrationV2ThreadLaunchError`. Do not expose the internal launch input's native-import/link/delegation fields to ordinary clients. |
| Shell HTTP and shell subscription | `ShellStream.loadShellSnapshotParts` with real project shells, thread shells and `OrchestrationEventStore.latestApplicationSequence` under the source transaction/snapshot ordering. A thread-only snapshot is not `OrchestrationV2ShellSnapshot`, which also has projects. Preserve subscriber family/older-settled negotiation and synchronized markers. |
| Thread HTTP and subscription | `ThreadManagementService` reads plus original bounded/detail/history codecs, `WireProjection` and `ThreadStream.decideThreadResume`. Extract the orchestration subscription functions from `ws.ts` into a generated engine/sync boundary; helpers alone do not implement live/replay handoff. Do not import the whole websocket application. |
| Command-output stream | `CommandOutputHub.subscribe(input)` with original `replace`/`append`, `truncated`, `running` frame schema and stream cancellation; this is not a persisted domain event cursor. |
| Turn diff, workflow/native-child work, resource methods | Require the actual checkpoint/workspace/native/tool owner named in the ledger. A schema export does not establish these implementations. Do not advertise or accept them through a generic dispatcher before their slots are bound. |

`ThreadMessageIntake.ts` and `AttachmentClaims.ts` are real closure additions,
not transport sugar: pending uploads are claimed before dispatch; question
attachments are remapped; cleanup depends on whether acceptance is known. Calling
`Orchestrator.dispatch` directly from the gateway skips that behavior.

The internal transport carries the source schema's **Encoded** values. Decode
at the receiving boundary and encode at the sending boundary with the original
Effect schemas. Decoded `DateTime` values, compact ID-table representations and
forward-compatible union handling cannot be sent by arbitrary `JSON.stringify`
and recovered with a cast. Preserve exact source error tags and completion
semantics; retain the broker's separate transport/custody error union.

For HTTP, preserve these five endpoint IDs from
`EnvironmentHttpApi.groups.orchestration`:
`shellSnapshot`, `threadSnapshot`, `threadTranscript`,
`threadBoundedSnapshot`, `threadHistoryPage` (`environmentHttp.ts:703–745`).
The source query flags are optional **strings**, including `deferWork`,
`compactIds`, `compactTurnItems` and `dedupeBodies`; RPC negotiation flags are
optional booleans. Derive each endpoint's params/query/success/error from its
original definition. Keep protocol headers and raw HTTP status/error bodies;
do not use Nessie's ordinary response wrapper.

### Source mapping, receipts and readiness handoff

The generated source-contract module supplies wire IDs, not private tenancy or
database rows. T01 separately owns product-specific mappings with unique
`(executorId, environmentId, threadId)` and `(executorId, sessionId)` constraints,
an environment-to-one-computer binding, original project/provider/native refs,
source storage key, import/handoff provenance and current writer generation.
Native aliases include canonical continuation/history home and reference
strength; never infer an alias from cwd, title, model, PID or timestamp.

An envelope routing `source.threadId` is not the whole authorization target set.
For example, fork/merge contain source and target threads, delegated commands
contain a parent, and thread creation has no existing target to read. T01's
exhaustive, schema-discriminated target extractor supplies every affected
existing resource and creation scope to the authority owner. UOA subject/team
and shares remain existing authority references, not copied identity rows.

Keep request correlation ID, command ID, source sequence, transport ordinal,
connection epoch and runtime generation as separate fields. Broker receipt
identity is `(executorId, environmentId, commandId)` with actor and canonical
request fingerprint; local engine receipts retain their original transaction.
Persist whether delivery is prepared, locally admitted, provider-observed or
unknown without promoting one state to another. Receipt replay must still work
when current enablement settings changed after original acceptance.

Before consumers start, T01/T02 must hand back the actual importable generated
entry and declaration paths, exact manifest/digest tuple, complete operation
ledger, correlated request/result/error schemas, source mapping schema and
target/receipt policy. Verify positive and negative schema examples using the
pinned codecs under scheduled resources. Runtime owners additionally bind each
advertised operation slot and pass the real-state proof. This design and the
source-preparation commit alone do not satisfy that handoff.

## Implementation order for C02

1. Keep the existing pinned capsule/provenance work. Add an explicit extracted
   source manifest and separate public entrypoints. Resolve catalog versions
   from the source lock. Do not install/build the original server workspace.
2. Extract tag/interface definitions from app settings, config, environment,
   provider directory, callback registry and observers. Keep original app
   implementations importing those tags so the upstream graph has one authority.
3. Build the real persistence layer first. Keep migrations byte-identical for
   compatibility; split app-only schema migration application from service
   activation. A dormant legacy auth table is not a new identity authority, but
   no T3/Clerk auth service may be activated or used by the executor.
4. Implement durable executor-owned settings and identity/callback providers.
   Replace the callback endpoint derivation, secret destination and global
   active-registry shortcut with a scoped instance; preserve actual MCP tokens,
   app context and revocation. No empty domain service satisfies this step.
5. Implement admitted byte-stream child ownership and the Effect/Claude/PTY
   adapters. Route probes, history workers, git/setup and text generation too.
   Keep raw profile stores and native homes inaccessible to the synthetic run.
6. Compose the unmodified decision/storage services using the exact constructors
   above, then apply the provider-directory and resource-owner cuts. Preserve
   one lock/outbox/continuation queue per runtime. Explicitly omit instrumentation
   and move preview observations out of the core call sites.
7. Extract ordered startup/shutdown into `SessionEngineLifecycle`. Wire real
   effect execution and callbacks before exposing mutation readiness.
8. Run the bounded real-state proof below on the scheduled host/resources.
   Diagnose unresolved service edges rather than replacing them with testkit
   layers, empty histories, fake receipts or successful lifecycle stubs.
9. Integrate the existing T3 remote-sync/client reducers against this engine and
   Nessie's scoped transport. Personal-provider eligibility remains separately
   blocked by its explicit native/profile prerequisite; report it accurately.

## Preservation requirements

- Retain opaque environment/thread/native/provider/run IDs as distinct values.
  Any Nessie UUID mapping is additional, scoped and stable across restart.
- `EventSink.commitCommand` must retain the atomic event, projection, position,
  receipt and outbox transaction, followed by publication. Preserve
  `unlessNativeThreadOwned`, attempt/ordinal ownership guards and rejected
  receipts. Same command ID replays the recorded result, not another launch;
  cross-thread reuse is an explicit conflict.
- An accepted command sequence proves local admission, not provider consumption
  or completion. Keep actual provider callbacks, active session ownership,
  background/subagent outcomes, pending requests and unknown transport outcomes.
- Preserve stored snapshots and full paged/inherited history: forks, side chats,
  children, empty/archived/settled threads and tombstones. Do not turn a bounded
  first page into a retention limit or a global 5000-row inventory cutoff.
- `initializeV2Database` copies `state.sqlite` using SQLite backup and publishes
  a complete destination without replacing an existing V2 database. Invoke
  migration on an explicit owned snapshot, never against an installed live home.
  Retain lazy `LegacyV1ThreadImporter.ensureTranscript` and shell reconciliation.
- Native history import (`AgentSessionScanner`/`AgentSessionImporter`) is distinct
  from V1 import. It needs authorized roots and custody-aware native ownership;
  discoverability must not silently adopt, fork or steal a live native session.
- Production `ProjectionMaintenance` prunes covered events after its retained
  tail while keeping projections authoritative. A stale cursor must resync from
  a snapshot. Do not rebuild an existing pruned database from the surviving tail.
  `testkit/ProjectionReplay` is expressly an oracle for an **unpruned** log.
- Preserve prompt-reference anchors, history cursors, wire redaction, row byte
  budgets and post-commit ordering. Retain checkpoint capture/rollback and real
  workspace/terminal cleanup. Metrics counters are not receipts.
- UOA/team/owner authorization is performed by Nessie's gateway and checked at
  executor admission and reconnect. No T3 login, local password, copied UOA
  profiles or mirrored organisation hierarchy enters this package.

## Minimal real functionality proof, after resource scheduling

This is a proposed executable acceptance recipe, not a test that ran here.
Use a fresh temporary synthetic state directory, empty synthetic provider home,
small synthetic Git repository, explicit environment ID and bounded child
timeouts. Keep total scratch/dependencies below 1.5 GiB. No browser/native UI
build, real provider binary, personal credentials or retained sessions are needed.

1. Open file-backed SQLite through the extracted `layerFromPath`, actual
   migrations and all real stores. Use real mutable settings/subscriptions and
   real resource owners. Start the extracted lifecycle; assert readiness only
   after recovery and effect-worker start. A layer-build success is insufficient.
2. Construct the source `makeCodexAdapterV2` with an admitted client factory,
   fixture paths, actual ID/digest/filesystem services and the shared continuation
   queue. The child is a small scripted Codex app-server protocol executable,
   derived from source schema/recorded synthetic fixtures. It must implement the
   requests the real adapter sends, not return generic `{}` for unknown methods.
   It handles initialize, thread creation/resume/read, turn start/interrupt and
   relevant model/config/approval callbacks with schema-valid frames.
3. Create a project through `ProjectService`, then an empty session through
   `ThreadLaunchService.launch` with root workspace and `generateTitle:false`.
   Inspect `ThreadManagementService.getThreadShell` and `getThreadSnapshot`.
   Rename/archive/unarchive through real commands and read back their state.
4. Send a synthetic prompt through `sendToThread`. Let the real outbox worker
   invoke the real turn-start/session manager/adapter chain. The script emits a
   started turn, one assistant delta and its final item/turn. Assert persisted
   message, run/attempt/provider identities, final checkpoint and no unfinished
   runnable effect. Confirm native admission and actual child birth/stop proof.
5. Repeat the exact command ID after simulating a lost response. Assert the
   original result sequence/receipt and no second scripted turn. Exercise a
   cross-thread command-ID conflict and an unknown provider transport outcome;
   do not infer that an unanswered turn never started.
6. Perform at least one real runtime approval/question round trip and interrupt
   a held turn. Verify callbacks carry the original request/session scope and
   late frames cannot mutate a newer attempt. Verify shared-binding revocation
   stops affected sessions and blocks new opens before cleanup is acknowledged.
7. Read a bounded snapshot, paginate older history, and resume events after a
   recorded sequence through the original wire helpers. Mutate during the
   subscribe/snapshot handoff and check no gap or duplicate. Fork a completed
   synthetic run and read inherited history without copying/truncating its IDs.
8. Stop and reopen the same fresh database. Check recovered run/outbox state,
   identical session identity, readable histories and no duplicate provider
   invocation. For this unpruned fixture only, use
   `testkit/ProjectionReplay.layer`: `verify`, `rebuild`, then compare projection
   payloads/history against saved expected values. Its `verify` alone checks
   metadata/thread readability, not full semantic equality. Never use its
   destructive rebuild on a retained or pruned database.
9. Import a separate synthetic V1 snapshot with a shell plus deferred transcript
   through the real importer. Assert lazy transcript hydration and second-read
   idempotence. Exercise a synthetic pruned-cursor boundary and expect snapshot
   recovery, not an empty successful replay.
10. In a separate synthetic guard fixture, publish a protected state through the
    supported guard seam and attempt a provider/probe/terminal launch. Assert
    `personal_inference_host_isolation_required` and zero child starts. Test
    unknown descendant clearance leaves the lease fenced; EOF is not release.
    This is rejection evidence, not a personal-login acceptance claim.

Do not use `ProviderReplayHarness` as the acceptance runtime: it provides
`ProviderTurnStartServiceTestkit`. Its protocol fixtures and projection oracle
are useful inputs, but the tested runtime must execute the real turn service.

Remaining proof gates are source-boundary refactors, dependency/toolchain
qualification, actual scoped runtime execution and the separately owned native
personal-provider custody contract. Packaging alone closes none of those gates.
