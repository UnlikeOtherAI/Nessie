# Runtime composition handoff

## Windows termination correction, 9 November 2026

Public `bea7978ff1c04cd1b9fba421120a7c21e91d7f85` is committed and pushed.
The deadline branch had separated PowerShell `else` with a semicolon. The
enclosing catch swallowed the resulting command error and emitted completion
without killing the child. Keeping it in the same statement restores actual
termination while expired input still leaves its target alive.

The six public build tasks and all five selected Windows behavior cases passed.
All four previously failing containment cases now pass, including the actual
Job descendant. The full Windows session-start gate was not rerun; original
authority remains unavailable, and production `open` still refuses. The
private executor pin remains unchanged. See [qualification](../../testing/t3-integration-qualification.md#windows-termination-follow-up-9-november-2026).

## Completion review and whole shutdown boundary, 9 November 2026

Public `71d5ab58b40fc9aa029c1d9da1be7b03221139a1` is committed and pushed.

The pending shutdown work is now connected to the actual lifecycle: it prepares
the full original candidate, invokes a required whole-plan authority owner, and
consumes that owner's finite deadline through the conditional original writer.
Readonly planning and writer acquisition cannot strand masked shutdown cleanup.
The original selection, continuation IDs and eventless writer are shared rather
than reconstructed. Windows SQLite and ACL-helper opens now keep long state
paths usable, including SQLite's own sidecars.

Six public build tasks and all 229 focused tests passed on Maxis. The broader
Windows source gate is red, including unavailable original session authority
and four containment failures. A direct session-start probe returns
`coding_session_authority_unavailable`. This is an implementation blocker, not
release readiness. See [qualification](../../testing/t3-integration-qualification.md#whole-shutdown-and-windows-paths-9-november-2026)
and the [completion order](integration.md#completion-review-9-november-2026).

No positive lifecycle owner, full host activation or post-association writer is
supplied by these fixes. The goal remains unfinished and the indexed executor
pin remains `7bfc7da24ecc5908004c367e6f21121ad3c83bd8`. Screenshots are waived
for this work by the requester; functional verification remains required.

## Root recovery failure checkpoint, 9 November 2026

Public `3af14d53064a2928d392b29206eaf04007aa5f09` preserves protected
original settings-read and restart-preparation failures. Unavailable settings
cannot mean empty work. Selected projection/enqueue errors and defects cannot
become successful shutdown preparation. Original selection, IDs and concurrency
remain; an in-flight transaction is interrupted and joined before failure
returns. Already committed continuations remain durable. Provider shutdown
still runs and subsequent reconciliation is skipped after preparation failure.

Six public build tasks and 214 focused tests passed on Maxis, including eight
new actual recovery cases. The ordinary package-interface probe refused
unavailable inputs before projection selection and preserved all physical rows.
See [qualification](../../testing/t3-integration-qualification.md#recovery-failures-remain-failures-9-november-2026)
and [the lifecycle contract](../../../executor/docs/t3-lifecycle-authority.md).

This correction supplies no lifecycle authority or production activation.
Complete original mutation planning, current permission for every affected
target, remaining real hosts and installed journeys remain required. Production
`open` still refuses. The indexed executor remains
`7bfc7da24ecc5908004c367e6f21121ad3c83bd8`; earlier checkpoint limits remain.

## Root process-loss evidence checkpoint, 9 November 2026

Public `d50d7244acd58261e56761cd646290a0300b9c3d` now supplies the scoped
original global outbox plan, exact conditional transaction and independent held
native row observation. The existing inspection context matches both through
the same original outbox, SQL destination and memo/scope owner, without activating
hosts. Incoming foreign keys and writer-local TEMP triggers cannot cause
unplanned mutations in either prepared recovery or existing pending claims.

Six public build tasks, 206 focused JavaScript tests, five common and 13 service
reader Cargo tests passed on Maxis. Service/native checks passed with the
existing launch-home warnings. See [qualification](../../testing/t3-integration-qualification.md#observed-process-loss-row-plans-9-november-2026)
and [the public contract](../../../executor/docs/t3-process-loss-plans.md).

These unsigned facts supply no lifecycle permission. The whole original
startup/recovery/shutdown authority producer, other real activation hosts and
installed journeys remain required. Production `open` still refuses. The indexed
executor remains `7bfc7da24ecc5908004c367e6f21121ad3c83bd8`. Earlier tranche
reports below keep their historical source-only verification limits.

## Selected original registry and Codex host checkpoint

Public `bb50ed0a8e6c266bf9c3b81dabcaeb45de2f0cec` is pushed on
`t3/session-runtime-composition`, after exact approved public
`62cd198830189692db8eec6fdb03b2873043bf39`. Private parent is exactly
`2ce5fc6437c66c2c2a065af35d80bddb55686ff9`; indexed executor remains
`7bfc7da24ecc5908004c367e6f21121ad3c83bd8`.

The source tranche shares original `ProviderInstanceRegistry.buildEntry` and
`registryView` with a single-entry constructor. Global creation retains its
original reader; selected creation starts no reconciliation, prefetch, cache or
resolver. `createSessionSelectedProvider(plan, launch)` stays beside the private
slot owner, rechecks the same target/source/settings, accepts empty plans only,
and gives the original constructor its private literal environment. There is no
value getter or installer callback. Construction is single-attempt; the original
child scope closes its driver and the registry view drops retired instances.

`SelectedCodexDriver` uses the original execution adapter and shares final
instance assembly with `CodexDriver.create`. `SelectedCodexServices` deliberately
requires actual original `ManagedServerProvider`, `ProviderTextGeneration` and
installation compatibility implementations. No replacement snapshot, text
generator, maintenance success or no-op host is provided. Managed/default homes
and shadow-home setup refuse. Original FileSystem/config/MCP/allocator services
are also required, not synthesized.

The existing original `CodexAppServerClientFactory` tag is shared with the
application. `makeSessionCodexClientFactory(launch)` is scoped and bound once to
the captured reserved operation; it preserves the adapter's providerSessionId,
original launch arguments/environment, and original implicit host cwd. Only
explicit absolute Windows EXEs are supported. Native holds/canonicalizes the
actual image/home before signing. The client uses the existing immutable
before-Queue serializer with native preparation context. It joins its parser
before returning from the native callback and awaiting positive Job clearance.
Closed factories cannot escape their owner scope; failed preparation cannot
retry. Production open remains refused.

Root integration seams:

- Extraction now has 260 operations. `selected-provider.mjs` changes the original
  registry and its derived live implementation; `codex-host.mjs` shares the client
  factory tag, protocol identity/home-selection helpers and instance assembly,
  and derives `CodexAdapterV2.session-live.ts` without raw process construction.
- The first ten-family replay mismatch is request-privacy
  `codex-request-privacy-import` on original `CodexAdapterV2.ts`. Root must
  regenerate downstream hashes **and apply the same privacy transformations to
  the derived `CodexAdapterV2.session-live.ts`** before qualification. Merely
  updating the original file's hashes would leave the derived adapter unpatched.
- The adapter's generated-image Markdown path imports upstream `remark-math`
  6.0.0. Both package manifests declare that exact version. Root owns resolution
  of `packaging/session-engine/pnpm-lock.yaml` and public root `pnpm-lock.yaml`;
  no install or lock generation ran here. No sibling family file was changed.
- Real host services above, TurnStart/MCP/workspace and attachment authority,
  actual parent-to-child command capture, association placement/post-association
  writing and admission-bound recovery remain unbound. Claude immutable SDK and
  separately admitted history/fork remain unfinished. No permission is inferred
  from reserve, FRAME, selected construction or launchThread reuse.

Source-only verification on local Node 24.19.0: nine derived and eight authored
modules parsed without linking/evaluation; the static runtime dependency walk
visited 170 modules with no forbidden application host or global secret resolver.
Document sidecar lookup uses the existing extracted path module, not its parser
process host. Changed authored code respects 500-line caps; diff checks passed.
Five regression fixtures are authored UNRUN (selected original codec/disable and
scope behavior, factory selection/resolution refusal, terminal preparation and
escaped-factory refusal). No compiler, suite, DB, native/helper, installation or
manual user flow ran. Root owns those qualification lanes; no execution-ready or
positive native claim is made.

## Current finite secretRead relay checkpoint

Public `349e0367980439339d04c4783837fc44405002c0` is pushed on
`t3/session-runtime-composition` after approved public
`05587843f958d929b5ca3fb5baa966e1fc9031e1` and private
`c109a209172e518de46579d31e83d8034c2af17e` were merged. The indexed executor
gitlink remains `7bfc7da24ecc5908004c367e6f21121ad3c83bd8`.

`protected-native-relay.ts` explicitly dispatches `execution.secretRead` to
the operation's captured transport, and the protected child port exposes the
required `secretRead(input, signal)` method. Only the canonical preparation
receipt input crosses this port. Operation/call correlation, exact signed payload
strings, one-use calls and parent lifetime retain their existing semantics.
Refusal retires the operation; close aborts and joins its original HTTP demand.
No retry, renewed observation, value transport or positive native producer was
added. Existing test doubles include the required method. Three added fixtures
cover exact payload/port capture and raw-selector refusal, terminal refusal
without retry, and cancellation with joined demand; they are authored UNRUN.

Two non-evaluating Node syntax probes, line caps and diff checks passed. No
compiler, suites or native jobs ran here. Root owns the reported drain-Promise
compiler correction in provider-secret-plan.ts; this checkpoint does not touch
that file or widen the configured library. Native observation remains unavailable.
Original activation and the concrete host/lineage/Claude work described below
remain unfinished; registering this finite method does not advertise readiness.

## Current private receiver checkpoint

Public `322c7ba0ed378cd9cb5197c1ebff3d826799670b` (receiver
`0f6082e89c5afda63d4cc12f24a38a597e5839c9` plus lifetime follow-up) is pushed on
`t3/session-runtime-composition`, descending from approved public
`bb529f3e8006b35dd555eacc624419d11a2ee44f`. Approved private
`af54c52b7e14fe022b2ff4101a27e34408279047` is merged. Indexed executor remains
`7bfc7da24ecc5908004c367e6f21121ad3c83bd8`.

`beginSessionProviderSecretRead(plan, target, attempts, index, delivery)` now
captures the original offered graph/nonce/payload digest in an opaque read slot.
Its only getter returns a cloned nonsecret native candidate.
`receiveSessionProviderSecretRead(read, preparationReceipt, exactSignedAdmission,
valueInput, ackOutput, parentSignal)` consumes separate one-way channels; it does
not start a process or return a value. It compares the complete observation and
original binding, enforces the unchanged five-second total deadline, buffers only
bounded raw bytes and requires framing EOF before authenticating with a68a.
Authentication, shared original environment conversion and exact private slot
installation are synchronous. Buffers are wiped before token ACK. Error, abort,
late or unknown outcomes clear installed references and remain terminal. Owner
scope aborts and joins active receivers. No raw getter or installer registration
exists. JavaScript strings cannot be physically zeroed; raw buffers are wiped.
The operation/source abort listeners remain live after ACK, so installed values
are revoked even after the receiver finishes. One additional non-evaluating
source parse and line-cap check passed for that follow-up; no tests ran.

The original registry and sink share the same extracted environment-variable
conversion. Literal fields need no read; nonempty secret values preserve
whitespace, and whitespace-only/absent values refuse without ambient fallback.
This changes extraction to 218 operations. Committed-family source replay and
five non-evaluating parses passed; final three source parses, line caps and diff
checks passed. Two additional fixtures are authored UNRUN. No compiler, tests,
native execution or installed qualification ran in this worker.

Native16's actual output-channel creator and reviewed op noninteractive behavior
remain absent. T07 secretRead route/client `0679901` is reported but not yet
parent-integrated here; runtime owns its finite relay registration after that
merge. The private resolved environment is not yet consumed by an activated
driver. Empty plans do not require a receiver, but activation still needs the
concrete original host services listed in executor/docs/session-runtime.md under
Remaining original activation bindings: selected registry/driver construction,
ProviderTurnStart and MCP session owners, actual command-edge capture and
admission-bound recovery. These remain runtime-owned implementation, not external
ownerless prerequisites. Claude serialization/history composition is unfinished;
reuseExistingThread grants no fork authority. Production open still refuses.

## Current secret slot lifetime checkpoint

Public `3183b121766b83b35f95bf1d214a5de577df46a0` is pushed on
`t3/session-runtime-composition`, after approved public
`bff19521dba7153c06acf561eef14ed04a2ec160` and private
`82fbbb1aaeb24ac550e65609f332d17c1cd625e4` were merged. The indexed executor
gitlink remains `7bfc7da24ecc5908004c367e6f21121ad3c83bd8`.

The recognized original provider plan now emits the integrated native candidate
schema exactly. Empty plans need no secret read. Nonempty plans retain full
environment-array indices, including literal gaps and duplicate reference slots.
`beginSessionProviderSecretRead` rechecks that plan and exact selected target
before claiming an index. Each accepted graph lease owns a terminal attempted
set across plan/open lifetimes; ACK replay cannot replace it. Concurrent claims,
escaped callbacks, expiry and cancellation refuse. This local state only rejects
replays: it is not a native read permit, value sink or preparation authority.

Pinned original audit found repeated reads in startup prefetch, reconcile
prefetch and `readInstanceSecrets`, all relying on the global resolver cache.
`reloadSecrets` explicitly invalidates and repeats. None requires a separately
admitted repeat for initial selected-instance hydration. The finite path must
bypass these flows and consume each original index once. Native/backend must
enforce the same terminal key independently. Five-second TOTAL begins at native
preparation observation; graph resource retention cannot renew that deadline.

Five modules passed non-evaluating Node syntax and line-cap checks; diff checks
passed. Four regression fixtures are authored and UNRUN. No compiler, suites,
native/read execution, installation or user-facing qualification ran here.
Native receiver checkpoint `a68a8dbc31a89f0bf26f2eadd19e8389ef407e68` is reported
but not yet parent-integrated in this checkout. Its dedicated authenticated
receiver, actual service output producer and private original-slot installation
remain necessary; ordinary `SecretResolver` and production `open` stay disabled.

## Current serialization and native transport checkpoint

Public `6d23342af942255f6222d218b690522cdfd8f7b3` is pushed on
`t3/session-runtime-composition`, descending from approved
`90297a95e6ba3795c1bd4e27578fa3fbebb28583`. Private approved parent
`f8cdcaeea39198a0b7bd450ba1371020120d3364` is merged. The indexed executor
gitlink remains `7bfc7da24ecc5908004c367e6f21121ad3c83bd8`.

The original Codex encoder now captures exact NDJSON before its queue. The
queued capture owns the original command/correlation/HMAC/session identity,
waits for actual native frame commit and discards on interruption/termination.
The protected adapter uses service frame preparation plus a fresh backend FRAME
for each write; generic stdin and arbitrary reply JSON remain denied. The
original client, request allocator, codec, stderr tail and exit handling are
reused. Bootstrap permanently closes before native association.

`withReservedSessionLaunch` implements the service/backend reserve, preparation,
launch and association lifetime over the same held selection. It accepts only an
original adapter's already allocated provider session ID and actual prepared
process descriptor; it does not derive either from launchThread input. Cleanup
joins writes and association, then positive provider Job clearance. This is an
internal source adapter, not yet an activated original command path.

The finite native relay implements correlated phase/frame/receipt endpoints on
the existing protected pipe, with replay/cross-operation refusal, bounded pending
calls and joined shutdown. Production `open` still refuses and registers no
native operation port: complete original host activation and preparation-effect
authority remain unbound. Importing these producers is not readiness.

Shared original `planProviderInstanceSecrets` now supplies both registry reads
and the protected non-hydrating held plan. At pinned25bf84ab, Codex/Claude have
no config secret slots; environment refs retain full array indices, including
duplicate references at distinct slots. Original encoded instance/secret-provider
digests, actual settings/resource identities, HOME reference and recipient
custody accompany the candidate plan. Values never leave graph memory.

Dependency audit sent directly to authority/native owners: only 1Password is
registered, and its ordinary resolver caches/deduplicates, spawns `op`, writes a
batch template and may fall back. Their new per-slot contract therefore needs a
trusted fixed `op read` child, one-use consumption and absolute five-second total
lifetime through private delivery. No resolver, cache, retry, workspace/git,
attachment copy, shadow-home mutation or Claude fork is enabled by existing
reserve/launch/frame authority. Native/backend schemas and sink are pending.

SOURCE/TINY validation: source manifest regeneration/replay without application
evaluation, 16 changed TS/MJS builtin parse probes plus four generated/original
module parse probes, JSON parsing and diff checks. Five regression fixtures are
authored and UNRUN. No compiler, suites, SQL/native launch, signing/install or
manual qualification. Remaining owned work includes full original host activation,
daemon open registration, immutable Claude SDK integration and admitted lifecycle
recovery. Coordinator owns combined qualification and the final PR.

## Earlier protected inspection checkpoint

Public `ce78af2fbdb4abf141496e5199ecdc07fa3e5193` is pushed on
`t3/session-runtime-composition`, based on approved parent
`a8c282ad3d8666396262c2383391c6ce60eae88c`. Private prerequisite
`6742eccd3124c6a2345372dc1d28da1a13002f49` is merged in this owned checkout.
The indexed executor pin remains `7bfc7da24ecc5908004c367e6f21121ad3c83bd8`.

The fixed `t3-session-runtime` entry now consumes the private SYSTEM startup,
then only bounded typed source/inspection control frames. The existing daemon
registry selects registered roots; actual native execution resources own config,
settings and the one source snapshot. The original importer creates/reopens a
separate destination journal/writer with the existing privacy and frozen-legacy
checks. `withHeldSessionInspectionRuntime` holds the same cold original graph.
There is no second daemon, source connection or SQL graph.

The exact lifecycle methods now use the parent-integrated contract. Independent
resource deadlines survive receipt acceptance-window expiry; canonical ACKs
match the complete request/receipt/source/epoch and can only shorten retention.
`withRecognized` holds the entire callback and supplies the frozen canonical ACK
for its reserve graph selector. Retention metadata grants no execution authority.
Source/epoch loss and shutdown withdraw announcements and join positive native
clearance. Startup and decoder errors are withheld from CLI diagnostics.

The daemon reaches this inspection path through its existing signed lane.
Command `open` still refuses. Actual original engine activation, provider/SDK
serialization, operation-bound phase relay, immutable history execution and
installed qualification remain unfinished implementation work. Native producer
availability is not evidence that those adapters are connected. T07's newly
committed phase transport still awaits coordinator integration before imports.

Verification here was SOURCE/TINY: bounded builtin Node parsing only, without
application linking/evaluation, and Git whitespace/line-cap inspection. Six lease
and four control-channel fixtures are authored and UNRUN. No compiler, package
suite, SQLite/native execution, signing/install, browser or manual journey ran.
The coordinator owns combined qualification and the single final PR.

## Earlier source checkpoints

The runtime worker owns private worktree
`C:/Users/ondre/.t3/worktrees/Nessie/t3-0fca51f3`, branch
`t3/t3-session-runtime`, from private
`426cafa72642f6addd72712779e3da639bb26084` and public
`7bfc7da24ecc5908004c367e6f21121ad3c83bd8`. Public source is on
`t3/session-runtime-composition`. The coordinator owns integration and the
executor gitlink; this worker does not advance it.

Public source checkpoint: `d91ebd88f6d09507a3076da810b5627907db0c37`,
pushed immediately on `t3/session-runtime-composition`. The private commit
records documentation and registration only; its gitlink remains the base pin.

The [public runtime guide](../../../executor/docs/session-runtime.md) describes
the runtime factory, original recovery/worker/teardown ordering, required
ProviderHost/native tags, durable state resolver and SQLite writer. These are
authored internal building blocks, not a runnable immutable executor child.
No runtime operation slot, UI, WebMCP or MCP capability is enabled.

Missing bindings are the admitted native generation/lifetime/clearance producer;
the opaque ProviderHost reference producer and Codex/Claude child,
SDK and history adapters; original provider session, turn start, settings,
project/checkpoint and resource/finalization owners. Managed-start evidence alone cannot establish safe recovery or
release. Execution waits for coordinator-integrated prerequisites rather than
consuming isolated sibling branches.

Shared registration hunks are public `package.json` (one test command),
`scripts/turbo.public.json` (its root build prerequisite),
`packaging/session-engine/core/Engine.ts` and `library-inputs.json` (three exact
core exports), plus private `turbo.json` (the equivalent package gate).
Existing packaging globs cover new core files; executor source remains an
ordinary generated-package consumer. The continuation below adds exact source
extraction. No source pin, privacy patch, compiler configuration or dependency
version changes.

Builtin Node 24.19.0 syntax checks at 384 MiB and Git diff checks ran. No install,
compiler, test suite, SQLite fixture, server/browser, native build, provider or
retained source ran. The public guide gives exact qualification commands.
Full startup/shutdown/recovery and the user journey remain unverified and blocked
on real provider/native composition.

## Composition continuation

Public continuation commit: `eaed432cbe7337f9726a1c0fdef8fbf1dccc3fe4`,
pushed immediately on `t3/session-runtime-composition`. Private gitlink remains
unchanged. The parent is integrating other source families separately.

Following `composition-decisions.md` at private `fcb48edae6`, the runtime now
selects and composes original turn-control and request-response live layers,
preserving their tags, projection checks and errors. Original resource cleanup
is selected with concrete terminal/preview/schedule owner targets. The extracted
ProviderHost preserves settings/attachment/background behavior and replaces
raw credential bytes with opaque native association references. No reference
producer, generic Node spawner or reduced Codex/Claude projection is substituted
for protected native custody.

The three native prerequisites sent to the coordinator are concrete:

- A signed original T3 operation to `SessionEffectAuthority` producer, bound to
  exact executor/environment/thread/provider-session and explicit native
  association. Existing native `session_*` / managed-start evidence cannot do it.
- An awaited automatic protocol reply on the admitted `startAgentProcess`
  transport, suitable beneath original `CodexAppServerClient.make(Stdio)` and
  the Claude SDK/query/history transport.
- Mandatory positive child-tree clearance for every provider process, with
  retained custody through failure and recovery. Optional personal-protection
  cleanup cannot stand for this.

`executor/src/t3-session/runtime/slots.ts` supplies
`bindSessionControlSlots(originalRequest, provenance)` and
`bindRetainedCatalogSlots(service)` to the broker's one signed operations lane.
These return original `ExecutorT3ImplementationSlots` inside a held Effect
scope. Control maps bind one exact admitted request and receive the same decoded
`request.input`. Their import of `executeSessionControl` and the retained
catalog service requires parent integration of those owner files; they are not
present in this worker's base. No alternate transport or queue was added.

`sessionOperationScope<R>()` captures the existing Context, attaches and joins each
operation to the owning scope, closes operation finalizers on caller abort,
and refuses later work after lifetime closure. The broker still performs current
canonical admission; the native creator consumes each finite effect. Neither
slot registration nor scope capture confers authority.

Additional shared registration hunks: public `Engine.ts`, `EngineLayers.ts`,
`RuntimeLayers.ts`, `library-inputs.json`, extraction `generate.mjs` and its
generated `boundary-patches.json`, and the normal package fixture runner.
The authored ordered manifest digest at this checkpoint is
`695959fe23f69b945b42291e8a6262be48f0f9de9cf8b940467e79ffe899ee02`.
It is not qualified provenance for the final combined graph. Runtime owns final
source-family/export assembly after the coordinator integrates owner patches.

Source-only checks: pinned Git capsule identity; 150 exact extraction operations;
builtin parsing of six selected roots; a bounded static 160-file source closure
through the existing resolver/aggregate exclusion gate; builtin syntax and diff
checks. No install, typecheck, test execution, SQLite fixture, native process,
server or browser was started. Authored fixtures add original request refusals,
resource error propagation, opaque reference resolution, held graph identity,
abort and closed-scope refusal. All remain unrun.

Qualification is one coordinator-integrated producer install/build and focused
engine/runtime gates. The earlier independent worker install proposal is
superseded. No heavy lane was granted. Actual T3 plus native Codex/Claude,
WebMCP/internal/external MCP and shutdown/recovery journeys remain pending.

## Native reference dependency correction

The pinned call-site audit found no legitimate mapping from the provisional
`ProviderCredentialReferences.resolve(namespace, bindingId)` tuple to a native
association. Cursor uses the original host credential method with `"cursor"`
and `ProviderInstanceId`; Codex ChatGPT auth uses the excluded T3 credential
store directly. Native Codex/Claude transports do not call that method. A
provider instance ID, T3 storage hash, native session ID and native auth grouping
key are distinct. Custody and the coordinator received this correction directly;
the provisional resolver stays unbound rather than inventing a mapping.

T07 public `14d3958334208a6c632554767c34326cc9c22d9a` supplies the verified
finite-grant client/schema. T03C is composing
`requestT3EffectAuthority(directory, grant: VerifiedT3EffectGrant, signal?)`.
Native admission must check the protected enrolled issuer origin, and runtime
selection must carry the backend offer's signed HMAC request digest. Neither
can be substituted with a local hash or raw DTO. The parent integrates these
prerequisites before final runtime composition; no sibling branch was adopted.

## Held runtime announcement dependency

Public `f845c7f928e26a1865448874a6319c44794e80d4` adds the real local
incarnation producer: `withOwnedSessionState` supplies `SessionStateOwner`
with `runtimeGeneration` and `assertCurrent`. Each actual exclusive writer and
database-file acquisition mints one UUID; a successor gets another. Observed
lock/database loss is sticky, and the closed owner refuses currentness checks.
The UUID changes no original source/capture/provider identity and grants no
execution or native authority. Publish only after the full graph acquires.

The remaining exact `describe()` prerequisite is the producer binding that
same held graph to its recognized physical source, original environment,
current source-owner lease and journal-published capture generation. Current
interfaces supplying those facts are `source.withReadonlySource` and its exact
recheck, the canonical source-owner read scope, and
`T3CaptureJournal.requirePublished(physicalRootKey, captureGeneration)`.
Executing readiness also checks `SessionEngineLifecycle.phase` and
`SessionStateOwner.assertCurrent`. They are not instantiated together on this
worker's base. No guessed `ready` announcement or source tuple was added.

T07 receives at most 64 actual held announcements through its sole signed lane;
its 60-second readiness lease is not effect authority. `open` receives the
backend offer's request digest as its third argument. T03C's now-committed
`requestT3EffectAuthority` consumes that already-selected runtime identity; it
cannot create the missing graph/source binding. These dependency details were
sent directly to T07 and the coordinator.

Three builtin syntax checks and diff checks passed for the incarnation change.
The authored real writer fixture remains unrun. It requires an approved private
`T3_RUNTIME_FIXTURE_ROOT` outside checkout and durable user state, actual SQLite
and existing native permission support. No heavy/native lane was granted.

## Integrated source callback and lane demand

The runtime worker merged authorized parent public `c02b036a9f49058d4bcb4def352288515072d604`
into its existing branch at `ca4bc6b8162e2377d506b71319ffc2d1940ffe28` and pushed.
The private indexed executor pin remains `7bfc7da24ecc5908004c367e6f21121ad3c83bd8`.
This includes local-consent consumption and T07's updated lane interface.

`withRetainedRuntimeSource` calls `withRetainedImportLocally` directly and
keeps its exact database/source/recheck callback held. It rechecks every 20
seconds during waits and before/after dependent awaits, aborts on first failure,
and joins the callback before source release. Hard consent/server lease expiry
does not slide. This is prospective local import/read composition, not writer,
execution, historical ownership or native-association proof.

`dispatchSessionRpc`, `dispatchRetainedHttp`, `bindRetainedCatalogHttp` and
`sessionDispatchScope` provide original-codec dispatch and joined iterator
cleanup for the one signed lane. There is no second transport or tool bypass.
Original receipts remain with the engine/broker; an uncertain outcome must
reconcile under the same command ID. Cancellation removes demand only.

Final read composition awaits parent integration of the catalog owner's
`withHeldRetainedCatalogGraph`, which acquires the captured stage/read graph
once and supplies a fresh per-request authority service over those same
services. Current public `c02b036` references
`RetainedCatalogPublicationAuthorityPort` before its owning catalog definition
has landed. The runtime worker does not invent that contract.

Original control provenance is exactly `createdBy: user | agent | system`
and `creationSource: web | mobile | mcp | provider | server`. T07 confirmed the
current offer has no authenticated producer for those values. The admission
owner must derive and persist them from the initiating principal/trusted
entrypoint, bound to the same signed request digest. Controls and native
associations remain unbound until that producer integrates.

Nine focused fixtures are authored and unrun. Seven builtin syntax parses and
diff checks passed; no imports were linked. No install, compiler, test suite,
database, browser, provider or native launch ran. Actual retained, T3, Codex,
Claude and WebMCP/MCP journeys remain pending combined qualification.

## Held capture storage and combined read graph

Parent public `15611588af2ffe71b426b3989a7cee0fd66a04d8` was merged into the
same runtime branch and pushed. Runtime source checkpoint
`e41552df7729d8f1d459db40b44684afa2a33d26` is pushed on
`t3/session-runtime-composition`. The private indexed executor pin remains
`7bfc7da24ecc5908004c367e6f21121ad3c83bd8`.

Public `src/t3-session/runtime/capture-workspace.ts` now supplies
`withRetainedCaptureWorkspace(stateDirectory, physicalRootKey, use, signal)`.
It acquires one actual exclusive writer outside the checkout, opens the capture
journal and holds each original SQLite layer once. Opaque generation references
cannot choose paths. Capture, hydration and held reads reuse the same SQL service.
The callback drains before SQL, journal and writer close; failures remain errors.
Partial stages are preserved for original journal recovery. Shared database file
shape, permission and identity checks moved to `database-file.ts`, also consumed
by `state.ts`.

`retained-capture.ts` supplies `withCapturedRetainedRuntime`, composing the
actual held local source/database/recheck, original capture or resume, and
the integrated `withHeldRetainedCatalogGraph`. No duplicate source/destination
open or executing readiness is introduced. `runtime/index.ts` exports the two
composition entry points. No shared package, extraction or Turbo manifest edits
are needed: the existing runtime test glob includes the new fixture.

The current internal handoff takes a validated capture lease. Production
bootstrap must instead obtain authority after actual signed `consent.commit`
inside that held callback. Owner1 has specified, but the parent has not yet
integrated, `local.bootstrapAuthority('capture' | 'publish')`. Runtime will bind
`ports.importRead` to its capture authority and publication to its separate
publish authority. It will not issue a lease locally or reuse a recipient read
lease as bootstrap authority.

Owner1/T07's upcoming read handoff separately carries operation-bound
`catalogLeases` on the authenticated offer. Runtime will call
`retainedImportOperationBinding(lease, actualDecodedRequest, delivery.requestDigest)`
and `local.authority(lease, binding)` for the same graph. Canonical request digest,
relay HMAC, correlation/scope and actual local grant/consent must match. Unsupported
multi-grant composition will refuse atomically; no union grants or partial
original results. Fixed expiry never renews on retry. No current read-ready
announcement, tray consumer, command execution or native association is claimed.

Two new actual-SQL fixtures cover service reuse, persisted reopen, competing
writer refusal, malformed/duplicate stage references, escaped acquisition and
cancellation/drain. They are UNRUN. Six files passed builtin syntax parsing with
Node's 192 MiB heap; diff and 500-line-cap checks passed. No import linking,
compiler, SQL/test execution, install, native process, server or browser ran.
Qualification remains the combined normal package graph under the parent's
serial window, using the documented external `T3_RUNTIME_FIXTURE_ROOT`.

The remaining native serializer correlation and fixed immutable Claude history
entry remain absent. T03C's byte-process checkpoint is not assumed integrated.
Actual retained publication/read, T3 execution, native Codex/Claude and
WebMCP/internal/external MCP journeys remain pending and unclaimed.

## Activation bootstrap integration

Exact admitted parent public `646df693c28df61a920336b83f620e8b8cf27f6e`
was fast-forwarded and pushed in this worker's public branch. It includes
Owner1's actual bootstrap authority and operation-binding producer. Public
runtime checkpoint `d8a33b7b49d816f633103a95a1d980542c1dde52` is pushed.

`withCapturedRetainedRuntime` now accepts only `{ challenge, receipt }`.
Inside the actual held callback, after signed consent activation, it obtains
`local.bootstrapAuthority('capture')` and verifies the authority's generation
matches the held local generation. Caller-supplied cold `captureLease` input is
removed. The same original capture/resume and held graph consume that authority.
The exact source/database/recheck, single destination SQL and teardown are retained.

Selected-thread consent refuses before destination storage opens. Its pending
bootstrap read+publish correction proves only the finite approved selection;
it cannot authorize whole-source capture or inherited/shared closure. The
existing reader closure gate remains unchanged. Publication must consume the
separate local publish bootstrap authority inside the same callback.

Signed T07 `catalogLeases` delivery is still not parent-integrated, so no
`describe/open` admission or ready announcement is installed. Native byte
transport source is integrated but serializer correlation and Claude history
entry remain unbound; no native execution follows from bootstrap consent.

Changed only public `src/t3-session/runtime/retained-capture.ts` and
`docs/session-runtime.md`, plus this private report. One builtin syntax parse
at 192 MiB and diff/line-cap checks passed; no imports were linked. No tests,
compiler, install, database, native or browser execution ran. Existing fixtures
and all actual user/tool journeys remain unrun. The private indexed executor
pin remains `7bfc7da24ecc5908004c367e6f21121ad3c83bd8`.

## Held describe/open adapter

Runtime public `ae405140140d6e4c238de0cf3006351d36472593` is pushed on
`t3/session-runtime-composition`, based on exact admitted public parent
`0d92328de464355d6ef676db0230047edb5e1bdc`. Private parents through
`bf4eaab52301d7d4e5de172b36fab7bb047e20a1` were merged and pushed in the
same assigned worktree. The indexed executor pin remains unchanged.

`withCapturedRetainedRuntime` now passes `{ held, graph, storage, lane, signal }`
to its callback. `lane` implements the existing `T3SessionLaneRuntime`:
`describe(): Promise<readonly T3RuntimeAnnouncement[]>` and
`open(request, signal, delivery): AsyncIterable<ExecutorT3LaneReply>`.
The subsequent daemon handoff below attaches this port to the existing daemon's
transient registry inside the callback. It replaces the pre-start
`options.t3Sessions` injection, which could not acquire the already-registered
source owner. No second transport or runtime graph is introduced.

Public `runtime/retained-lane.ts` creates the incarnation only after the actual
writer, original captured read graph, source and enrolled executor/epoch are held.
`describe` rechecks source, local consent, journal, writer and enrollment before
announcing finite retained readiness. Closed or lost ownership returns no
announcement; the incarnation cannot revive. This does not claim original live
streams, native association or executing lifecycle readiness.

`open` enforces the integrated `isRetainedT3LaneOperation` ceiling: eight finite
RPC reads and five HTTP reads with original contracts and receipt-none semantics.
It snapshots the signed delivery, atomically requires exactly one lease, checks
full original digest, spool HMAC, correlation, routing and capture, and consumes
`local.authority(lease, retainedImportOperationBinding(...))` for that same actual
local native grant. Fresh per-request read services share the held SQL/read graph.
The original decoded request is preserved and rechecked after dependent awaits.
Controls, streams and native effects refuse; no partial multi-grant answer exists.

Fixed operation deadlines close idle/pending demand without sliding on credits
or retries. At most 64 deadline owners exist. Finite iterators finish and scoped
slots close before a result is exposed; final currentness checks still apply.
Demand and in-flight descriptions drain before the catalog graph drains its
authority promises, SQL and source close. `runSessionEffect` now centralizes the
existing cancellation/error mapping. `sessionDispatchScope` preserves enclosing
abort reasons without hiding failed finalizers.

Public files: `runtime/retained-lane.ts`, `runtime/retained-capture.ts`,
`runtime/dispatch.ts`, `runtime/dispatch-scope.ts`, `runtime/operation-scope.ts`,
`test/t3-session-runtime/retained-lane.test.mjs`,
`test/t3-session-runtime/dispatch-scope.test.mjs`, and `docs/session-runtime.md`.
No shared root/package/source manifests or tool registrations changed; the
existing runtime test glob includes the new fixtures. WebMCP/internal/external
MCP keep their existing narrower actor/target/projector gates and canonical lane.

Four new fixtures cover graph substitution/retirement refusal, actual Effect
finalizer cancellation and teardown defects. Refusal fixtures do not claim
positive native authority. All fixtures remain UNRUN. Seven changed modules
passed builtin syntax parsing at 192 MiB; the final currentness edit received
one repeated parse. Diff and line-cap checks passed. No imports were evaluated;
no install, compiler, test/SQL execution, server, native or browser launch ran.

The private issuer/replay spool is now integrated as source, per the parent,
but no end-to-end availability is qualified. Remaining manual journeys include
real local consent -> capture -> ordered publication -> finite signed read;
multigrant refusal, expiry, changed enrollment/source, replay and drained release
through UI/WebMCP/MCP. Native serializer correlation, actual execution authority
and immutable Claude history entry remain separate unmet prerequisites.

## Tray approval and existing daemon handoff

Public checkpoint `4f2b7108ad24308178b6a26ecf05d41e2d40c95d` is pushed on
`t3/session-runtime-composition`, descending from exact authorized parent
`5adb1c19361d6302b3e601b29dfafe378e0488db`. Private parent
`eb66e16820f35ea3fdb5752cf5df55315a64300e` was merged and pushed in the
same assigned worktree. The private indexed executor pin remains
`7bfc7da24ecc5908004c367e6f21121ad3c83bd8`.

The Windows Settings approval now forwards the actual native-held snapshot to
the already-running daemon owned by this tray. The existing verified
`managed-runtime -- serve` launch inherits stdin/stdout through the protected
Windows launcher. The new opt-in `--parent-retained-stdio` requires
`--parent-liveness-stdin`; no socket, generic command pipe, second daemon or
persisted approval is introduced. Service-owned/external daemons and selected
thread grants refuse this doorway. Receipt transport supplies no authority.

`createRetainedDaemonRuntime(stateDirectory, state, wake, report)` owns one
transient import in `serveExecutor`, after claim and machine-source registration.
It invokes the real `withCapturedRetainedRuntime`, publishes through
`graph.publish(local.bootstrapAuthority('publish'), state, runtime.signal)`
inside the held callback, then attaches its exact lane and wakes the existing
signed cadence. The same source, destination writer and original SQL/read graph
remain held. Each read still consumes its own canonical operation lease and
matching local native consent. The ceiling remains eight finite RPC/five HTTP
reads; streams, execution/native authority and partial multi-grant replies refuse.

`attachRetainedParentHandoff(input, output, accept, retire)` accepts only bounded
version-1 `retained-import.begin` and `retained-import.cancel` JSON lines. Begin
contains the exact challenge/receipt and finite expiry; cancel contains its
challenge ID. Status frames contain no credentials. `ready` is channel readiness,
`accepted` is scheduling, `published` follows publication, and `closed` follows
complete producer teardown. `failed` does not prove native release. Exact retries
observe the same operation; changed input cannot replace it or manufacture a
terminal refusal. WebMCP/internal/external MCP continue through their existing
canonical gateway and grants; no new local-approval tool bypass is registered.

Cancellation withdraws intake immediately, joins capture/publication/read scope
and source/native/server withdrawal, then acknowledges closure. The tray waits
for correlated closure before releasing its native issuer pipe. Deadline/loss
and failed cleanup remain explicit uncertainty; a failed producer refuses a
replacement in that daemon. Neither old ceremony cleanup nor a queued acceptance
can replace a newer review or undo cancellation. Daemon startup observes an EOF
already consumed by the handoff. Shutdown drains retained work before global API
cancellation/source release; automatic updates wait while it is busy.

The tray requires nonblocking mode on its inherited write handle, refuses the
doorway if that mode is unavailable, and retires an uncertain partial write
without replay or false clearance. This Windows handle behavior is authored,
not native-qualified. The existing `t3-retained` proposal/status CLI now returns
its JSON to the tray runner instead of being discarded as Null.

Public runtime/daemon/CLI files: `src/t3-session/runtime/{daemon-handoff,parent-handoff,retained-capture}.ts`,
`src/{daemon-server,daemon,cli-arguments,executor-cli-command,cli}.ts`.
Tray files: `tray-windows/src-tauri/src/{retained_parent,retained_import,user_connections,user_runtime,main}.rs`.
Fixtures: `test/t3-session-runtime/parent-handoff.test.mjs`,
`test/{daemon-liveness,index}.test.ts`, plus Rust fixtures in `retained_parent.rs`.
Documentation: `docs/{retained-runtime-handoff,session-runtime,t3-source-consent}.md`
and the public `AGENTS.md` signpost. No shared package/root/source manifests
changed; CLI flag and tray module registration are the necessary scoped hooks.

Source checks passed: eleven TS/MJS modules parsed using Node builtin
`stripTypeScriptTypes`/`vm.SourceTextModule` at 192 MiB, without linking or
evaluation; sixteen changed code files satisfy the 500-line cap; whitespace
checks passed. Rust was counted, not parsed/compiled. Fixtures are authored and
UNRUN. No install, compiler, Cargo, tests, SQL, server/browser/native launch,
service change, signing or installation ran.

The coordinator's combined qualification must include the existing public
`pnpm exec turbo run test:t3-session-runtime --root-turbo-json=scripts/turbo.public.json --concurrency=1`
gate, executor CLI/liveness fixtures and tray Rust checks. This report grants no
heavy window. The signed isolated Windows journey remains pending: actual local
consent -> capture -> ordered publication -> finite read through Sessions and
WebMCP/MCP; stop during capture/publication/read; expiry, changed source/epoch,
partial write/parent loss, rejected retries and failed-cleanup recovery. Verify
one source/destination acquisition and no stale readiness. Source integration
is not installed availability. Native SDK serialization/operation correlation,
actual executing association authority and immutable Claude history entry remain
separate unmet prerequisites.

The final public follow-up preserves offer/enrollment issuer lifetime through
the actual server submission: `NativeReview` releases only its exact original
ceremony when that action returns. Approval continues to use the held handoff
lifetime. This corrects the earlier checkpoint
`a2f60adac138991d6494c5e2e002e772f5967747` without changing the daemon ABI.
The Rust follow-up received line-count and whitespace checks only; compilation
and its native journey remain unrun.

## Executing source continuation, 8 November

Public branch `t3/session-runtime-composition` now refactors the original
`ThreadLaunchService.prepareTarget` and `SessionControl.prepareLaunchTarget`.
The same original service holds selected IDs through inspection and actual
launch; workspace allocation and original command acceptance remain later.
The runtime's opaque target retains the original request, current writer and
configured provider selection. Original Codex/Claude codecs run against held
settings without constructing drivers or hydrating secrets. Retained graph
readiness is not reused for execution.

This is source implementation, not an executing runtime. The native16 inspection
challenge/resource/signing producer and physical owner's protected settings
resource are being coordinated. The fixed process entry, original live provider
composition, operation-correlated SDK bytes and immutable history worker remain
unbound. There is no fabricated native/home identity or positive authority
callback. Reserve omits native/provider session IDs; launchDigest belongs only
to the later service-signed actual process preparation receipt.

Changed public source: extraction `prelaunch.mjs`, `provider-live.mjs`, generator
and generated extraction manifest; session-control generator and manifest;
runtime `configured-provider.ts`, `launch-target.ts` and index; one four-case
runtime fixture and `docs/session-runtime.md`. The new provider live source
modules are selected but not yet exported into the executing graph. Shared
root/package manifests are untouched. Generated families composed successfully;
thirteen TS/MJS modules passed builtin syntax parsing without linking/evaluation
(maximum 256 MiB). Fixture execution, compiler, SQL, native/provider processes,
browser, install and the real manual journey are UNRUN. Root retains the serial
qualification lane. The private indexed executor pin stays `7bfc7da`.

The next public checkpoint, `a55fd95` (merged with authorized `e6f0353` as
`b3de7491bd093231ee531ac6d3bdc118d7570271`), composes the actual original provider
session manager, event ingestor, checkpoint capture and finalization over the
same state/allocator/adapter/output layers. Original provider directory and
native/resource owners remain required. Only telemetry decorators/completion
analytics are removed. Two more original-layer fixtures trap project enrichment,
Scratch probing and transcript-dependent reuse; they also cover retained ID and
escaped-scope refusal. The fixtures are UNRUN. Ten changed source modules parsed
without evaluation; a bounded static import inventory parsed 204 modules with
no excluded application/telemetry inputs. These are not compiler/runtime checks.

Inspection now reads `ProjectStore.getShell`; it does not call the original
`ProjectService.getById`, which queues enrichment. Scratch normalization remains
inside authorized launch because its original helper invokes Git. Empty-thread
reuse without an accepted receipt refuses inspection because original validation
may hydrate a legacy transcript. This closes hidden target effects before any
inspection binding is exposed. The cold inspection layer still needs isolation
from higher engine construction; the fixed protected process entry is unbound.

The authorized private parent `cad27e9` was merged as
`a8b892b411ccebbd8b7c0c35a23a8344131ddcd9`, preserving indexed `7bfc7da`.
Git merged the public generated manifests cleanly, but bounded replay exposed a
semantic conflict in `session-control/boundary-patches.json`, operation
`control-share-launch-input`. Its old before-hash no longer matches the parent's
explicit original control return types. Earlier families replayed. The coordinator
has the exact mismatch and owns serial regeneration; no generator was run here
after that prerequisite merge and no merged build is claimed.

The original app `providerSessionId` is allocated or derived by
`Orchestrator.providerSessionIdFor` before `ProviderTurnStartService` forwards it
through `ProviderSessionManager.open` into the original adapter's `openSession`.
Native16 and Auth3 were given this exact ordering for service-signed preparation.
The native ID remains separately observed from provider stdout. Credential
references bind admitted home directory objects, never credential contents.

Pending integrated producers are the physical owner's
`withT3ExecutionResources` / `recognizeT3ExecutionResource` and native16's real
SYSTEM creator, protected startup descriptor and `createT3ExecutionNativeClient`.
The fixed graph CLI takes only `t3-session-runtime`; the protected descriptor must
supply the actual enrolled state directory/executor, while an opaque configured
root selector is checked by the resource producer. No generic command pipe or
second daemon is proposed. Native16 also received the exact original immutable
Claude history companion requirements. Actual SDK serialization, full executing
entry/inspect/open, recovery/clearance and the installed user/tool journeys remain
unqualified and incomplete; no native launch, upgrade or installation ran here.

## Cold graph and held receipt checkpoint

Public `83b6b94` separates original target selection from full launch construction.
`ThreadLaunchSelectionInput` contains only command/thread/reuse/project/model
selection. `SessionControl.prepareLaunchTarget(input)` has no provenance argument;
`toAdmittedLaunchInput(input, provenance)` retains the original full authorized
conversion. Inspection cannot invent an origin. Original launch still creates its
full command with authenticated provenance and original receipt/digest semantics.
It uses the same scope-owned target selection; the runtime opaque selection also
rechecks the full original request and configured settings.

`makeSessionEngineGraph` uses one Effect memo map and scope for cold inspection
and later existing runtime activation. Separate phase builds share original
stores/outbox/IDs/selection instead of constructing a second engine. Cold
inspection builds no provider, orchestrator, thread-management live constructor,
workspace probe or worker. Consumer fixtures retain actual SQL/settings needs
and check absent provider/session/cleanup requirements. Three new runtime
fixtures cover shared ID selection, scope retirement and provenance separation.

Authorized public `7b7ad417588be5472179eb5e1474b76cececc528` was merged and pushed
as `18343a936f73f42fab6b6b12cf9bf3790aec30c0`; private
`a804e6103d648a3811d7b79d3c67867f633a05cf` was fast-forwarded and pushed.
Shared extraction/files/control JSON manifests were regenerated from the combined
original source. The coordinator retains serial manifest integration/qualification.

Public `47e02b5` adds `prepareSessionExecutionGraph` and
`recognizeSessionExecutionGraph`. The first consumes an actual physical
`T3ExecutionResourceScope`, decodes original settings, selects exact issued HOME
references and calls the concrete native graph-signing client. No signer callback
or daemon DTO supplies proof. The exact verified receipt is held with the original
selection in a scope-only opaque record; the second checks later admitted delivery
against it and rechecks the source/configuration. Neither function grants reserve,
workspace, provider, credential or launch effects. Two additional fixtures reject
forged graph records and callback-asserted physical scopes.

Source-only verification: 123 composed patched modules and 11 local modules parsed
with builtin Node facilities at 256 MiB for the cold split; four more modules
parsed for the resource/receipt binding. Whitespace and local line caps passed.
No module linking/application evaluation, compiler, test suite, SQL, native
process, browser, upgrade/install or user/tool journey ran. All new fixtures are
UNRUN. The executor indexed pin remains exactly `7bfc7da24ecc5908004c367e6f21121ad3c83bd8`.

Physical source is adding `withReadonlySourceSnapshot` on the same execution
resource scope, owning the source transaction and fixed named reads; runtime owns
the subsequent original privacy projection, destination baseline journal and
isolated executing writer. It will not reopen the source, nest a source transaction
or activate passive retained state. The protected startup parser/creator and
corrected resource loader still need parent integration. Fixed entry, full
inspect/open registration, admitted SDK serialization, immutable history child,
recovery/clearance and installed manual flows remain incomplete.

Final public head for this source checkpoint:
`171843aba08fe691287ce78700595e4cf7037b36` on `t3/session-runtime-composition`.
`bd95514024845012e08db7641607c45a4bc92330` registers `core/EngineGraph.ts`
in `packaging/session-engine/library-inputs.json`; that one authored-input entry
is the additional shared manifest hunk. The last commit withholds original
settings/provider decoder diagnostic values behind fixed refusal errors and
adds one unrun fixture. Three modules passed another builtin syntax parse.

A final source-only replay included both request-privacy and workspace families:
148 patched TS/MJS/JS modules parsed without linking or evaluation at 256 MiB.
Composed manifest SHA-256:
`531d2fc2d9b85ff463620d044174dccaa75689e0d114251d1874ff6c73a92793`.
This is source inventory, not compiler/runtime qualification. The source owner
has pushed the agreed snapshot method at `9b71dc9844ee26b8a7cb758f8417c9db8b33097e`;
runtime awaits its parent-integrated checkpoint together with the protected
creator/parser before dependent entry and importer composition.
