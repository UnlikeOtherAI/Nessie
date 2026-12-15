# Second-wave audit synthesis and owner actions

Status: implementation contract, 7 November 2026, at private integration
`ddb0cd1f381461c10b7fbddc293fac64d3def518`, executor pin
`d299129e499862fed79c8672dd53ed0b22df9055`. All G01–G20 reports were read.
R01–R20 remain the baseline recorded in [overview](overview.md#revisions-and-evidence).
This synthesis adds conditions to P01–P38; no finding requires P39 or a second
session, identity, vault, browser or navigation system.

The highest-priority work is T13's canonical save/use broker, C04 verification,
C06's legacy metadata boundary, and source/custody decisions needed before
import and execution. Source privacy, a receipt schema, or a refused capability
does not complete those deliveries.

## Evidence cutoff and resolved repetitions

`T` below means the immutable T3 source
`25bf84ab07f53f141c20239c63e383823a9d5ea0`, tree
`b0ba4dad62fa11e0a1fd21f5d351d75926d7559e`. `N0` and `E0` mean the reports'
private `f1f98f2d99a21833797594874020f6aa103c28b4` and public
`04c853ab79997a6ef20a8355aa6d6574ecd5bba1`. Paths in the action records use these
revisions unless a newer checkpoint is named. Line references describe those
revisions, not a moving checkout. The pinned source and exact committed objects
were used to check material contradictions; no dirty worker source was consumed.

| Checkpoint at this cutoff | Evidence and remaining obligation |
| --- | --- |
| C01 `d9a6ac83fe794ee5e470f44842a1473be8e18ed9`, integrated | Session admission/sharing/audiences repaired; reported 19 checks, including five PostgreSQL cases. Do not reopen its old mirror-reader finding. Live UOA/browser proof remains open; A02 covers different legacy management readers. |
| C04 `1d8bc75539` migration and `021c3d903d` + `a18fcd1e11` authority source, integrated | Stable UUID-plus-subject bindings and UOA-backed canonical vault metadata authority replace the repeated N0 membership-reader defect. Source/syntax/diff inspection only for the authority source; V02 owns focused package/type/DB/interface proof. T01 separately reported the subject-migration SQL fixture pass. No T13 broker is supplied. |
| T01 public `0f53775b804df5558e5a3be6b8a6d6c6f830f638`, private `f59f1c7cd65a291cd2d91fbaf63ee96c2f776cbc`, pushed/fetched, not integrated | Reported 17 codec/type checks, two HMAC/evidence checks and one PostgreSQL foundation proof. Ledger covers 212 RPC, 53 HTTP, 20 raw routes, 73 commands, eight resources and 76 settings fields. All implementation slots remain unbound. Field-aware settings, multi-target extraction, conditional refresh receipts and sensitive-lane classification supersede requests to invent that inventory; actual adapters remain open. |
| T02 `6dbf5e39ef1289e8fab76d09ca4052efbd855274`, pushed/fetched, not integrated | Higher engine/read/port extraction and strict portable declaration consumer reported passed. The later reported file-backed proof covers 80 migrations, 162 threads, 360 messages, replay/future/pruned/synchronized/reopen/legacy hydration and no executed effects; its follow-up was not pushed at assignment, so it is not committed acceptance evidence here. Full lifecycle/providers/native/Node 22 remain open. |
| C05 `db4bd5972777bcfae2df4f00f0292581bc17fb97`, pushed/fetched, not integrated | 26 patches across five original files; 18 actual-source checks and a 169-operation combined-manifest proof reported passed. Exact strings and structured tool/log privacy are source-covered. Masked questions are refused pending T13. No engine co-build, SDK/native/prior-paste erasure, canonical save or P17 delivery is proved. |
| T19 `aa778cee5a14b248345e2d277768f18d95381e30`, integrated | Eleven actual Effect HTTP/auth fixtures and ten pure checks supersede G19's earlier “Effect checks pending” wording. Synthetic fetch/401 fixtures still do not prove successful readiness/snapshot/history/stream through the final gateway. |

These are separate evidence layers: source inspection, pure/codec tests,
synthetic engine tests, installed mock-provider execution, and real provider or
device use. Counts in one layer never discharge another. This docs tranche ran
none of the product checks above. Runtime consumers wait for coordinator-sent
integrated prerequisites, not merely a fetched object or this table.

## Prioritized owner-action table

Priority **0** blocks sensitive admission or can disclose/execute outside the
admitted resource. **1** blocks correct session behavior/recovery. **2** completes
platform-specific reachability and presentation. Action IDs below group duplicate
reports; they are not new parity criteria. “Defect” identifies existing pinned
source behavior; “concern” still needs reproduction.

| Action | Classification / priority | Accountable owner and prerequisites | Required result / criterion |
| --- | --- | --- | --- |
| A01 Canonical Save/use | Missing implementation with newly mapped ingresses / 0 | T13 after verified C04, T01 schema and T07 claims; T12/T14/T15 consumers | One authorized recoverable Infisical save and scoped use across every admitted ingress; independent immutable save/delivery evidence. P15–P17/P34/P36/P37. |
| A02 Legacy metadata privacy | Existing N0 defect / 0 | C06 within T03; C01 admission reused | Both management endpoints filter each session by canonical entitlement. P30/P36. |
| A03 Sources and native aliases | New mapping conditions / 0 | T01 mapping refinement before T04/T07; T08 directory; T10/T11 handoff | Explicit source roots/conflicts, overlay aliases and tombstones; no history merge or passive takeover. P03–P06. |
| A04 Request validation and consent | Pinned defects plus acceptance refinements / 0 | T13 with T10/T11; T01 schemas; T18/T19 capture | Structural sensitivity, validation before resolution, visible exact permission payload and explicit grant choices. P15–P17. |
| A05 Provider/dependency custody | Newly mapped launch/asset conditions / 0 | T02 closure, T05 native owner, T11 provider adapters | Required dependency patches/sidecars, SDK and tool children admitted; positive tree stop, durable unknowns. P06/P13/P27/P38. |
| A06 Files and resource authority | New boundary conditions / 0 | T14 with T13/T05/T10/T11; T01 targets; T09 gateway | Prepublication secret admission, exact claims and provider filesystem scope, fixed parser child and authenticated bytes. P17/P24/P25/P36/P38. |
| A07 Remote work recovery | Pinned hazards and new durable-intent condition / 0 | T12 after T07/T08/T05 | Intent before remote launch; unresolved stop survives denied/revoked links and crashes. P28/P29/P37/P38. |
| A08 Interactive compatibility | New resource correlation and acceptance refinements / 0 | T16 with T01/T05/T09/T14; canonical browser changes returned to coordinator | Original stream/control matrix, threadless device binding, no install/kill bypass, truthful optional support. P27/P32/P33/P36/P38. |
| A09 Encoded wire and recovery | New intermediary/liveness conditions / 1 | T01/T02/T06/T07/T09; T04 continuity contract | Preserve encoded bytes, cursor domains and generation semantics; recover downstream loss behind a healthy public socket. P02/P08–P10/P23/P37. |
| A10 Queue, modes and retries | Pinned defects plus contract decision / 1 | T12/T19 with T01/T07/T09/T10/T11; T18 consumer | Stable web/Continue identity, explicit empty-context replacement, tested queued-edit policy; coordinator resolves mode guarantee. P11–P14/P24/P37. |
| A11 History and handoff | Source-derived concern and acceptance refinements / 1 | T02/T12/T10/T11 with T09/T15/T20 | Stable fork-context boundary, supported agent history recovery, native cursor and checkpoint partial-failure reconciliation. P08/P18–P21/P23/P37. |
| A12 Workspace and linked PRs | Newly mapped controls and pinned rewind hazard / 1 | T15 with T12 reactors/T14/T05; T01/T09 registration | Scratch promotion/prelaunch replay, exact workspace scope, review context, PR watches; conversation-only rewind performs no file mutation. P07/P11/P21/P22/P26/P37. |
| A13 Schedules/workflows | Pinned defects and admission/quarantine refinements / 0 | T12 after T13 use port, T07/T08 authority; T02/T04 startup/import | Stable run-now identity, canonical HMAC use, occurrence authority, all executable journals quarantined, workflow-file binding. P17/P29/P34/P36/P37. |
| A14 Discovery/configuration | Already classified, binding and acceptance still open / 1 | T02/T09 with T01 ledger and T10/T11 probes | Only three model preference fields; demand leases/config ordering and cwd catalogs without usage or secret unlock. P02/P09/P14/P26/P35/P36. |
| A15 Shared UI and cold links | Existing N0 defects plus acceptance refinements / 1 | T17 attention/index; T18 session state; T19 unavailable route | Preserve draft/action identity on transient reads, exact off-page notification lookup/retry, truthful saved/delivery state and denied/offline distinction. P11/P17/P23/P30/P31/P37. |
| A16 Client authority/exclusions | Pinned withdrawal hazard and inventory refinement / 0 | T19 after T08/T09; T17 attention; T18 rendering | Fail usable authority immediately and retry cleanup; complete account/notification inventory; native goals without excluded usage. P01/P13/P14/P30/P35/P36. |
| A17 Cross-boundary evidence | Acceptance gap, already planned / 1 | T20 after each integrated owner; V02 solely owns current primary heavy slot | Successful original-client sync and same-ID loss recovery; separate installed, real-provider, phone and ACL evidence. P01–P38. |

### A01–A04: secret authority, request fidelity and source identity

**A01.** The old sealed lane (`N0/packages/executor-manage/src/executor-session-actions.ts`,
`requestExecutorSessionAction`/`exchangeSessionActions`) and
`E0/src/coding-session/session-answer.ts:138–172` report host delivery, not vault
save. T13 covers those existing entry points as well as the new gateway.
`N0/api/src/services/secret-vault-write.ts`, `putSecretInVault`, allocates random
references; `api/src/routes/secrets.ts:203–235` spans vault, metadata and audit.
The current Infisical adapter has no authorized read/use broker. C04 repairs
authority but does not add one. [Request security](request-security.md) defines
the ingress, crash, conflict, confidentiality and cleanup matrix once, including
reference/masked/cardless/app/link/webhook/repository credentials.

**A02.** `N0/api/src/services/executor-coding-session-reads.ts:41–97`,
`listExecutorCodingSessions`, and `packages/executor-manage/src/executor-records.ts:397–426`,
`getExecutorAccessView`, expose managed-session summaries through computer
management. `executor-view-projections.ts:76`, `localMcpFor`, only strips external
sessions. C06 must test pairing owner, explicit computer admin without shares,
org admin without machine access, and one-session reader against both endpoints.
This proves neither transcript disclosure nor control; preserve unrelated
management facts. C06 source was pending at the cutoff.

**A03.** T `apps/server/src/cli/config.ts:333–345`, `config.ts:138–169` and
`apps/desktop/src/app/DesktopStatePaths.ts:13–31` permit multiple homes. The T01
foundation's environment uniqueness does not yet represent divergent same-computer
clones. Record physical source identity separately from wire environment identity;
symlink aliases converge, divergent roots conflict, unavailable captures remain
incomplete. An admitted-source manifest replaces arbitrary filesystem crawling.
T `EventSink.ts:451–463`'s provider-instance guard is weaker than canonical-home
equivalence in `provider/Drivers/CodexHomeLayout.ts`. Converge external discovery
aliases across overlays, including deleted owners; retain several pre-existing
authoritative app threads and flag ambiguous continuation instead of merging them.

Import completeness comes from projections/legacy data, not
`project/AgentSessionScanner.ts:783–823,1410–1428`: managed worktrees, base/home/temp,
Downloads, Documents/Codex and disabled instances are excluded from suggestions.
`threadTagFilter.ts`, `archivedThreads.ts` and `threadListV2.ts` are presentation
filters. Preserve `delegatedFrom`, `remoteChild`, local lineage and nondeleted
orphans without granting parent access. Refresh capture generations must invalidate
`LegacyV1ThreadImporter.confirmedTranscriptThreadIds` and completion markers when
source history advances; existing v2 stays authoritative. Test interrupted
hydration, missing workspaces, inaccessible roots, hidden tags and archived/deleted
parents. T `state/olderSettledThreads.ts:105–115` uses JS ID order while
`ProjectionStore.ts:7350–7363` uses SQLite order: G06 reproduced a supplementary
Unicode frontier mismatch. T02/T19 must align tied-cursor ordering without rewriting IDs.

**A04.** T `state/pendingUserInput.ts:160–175` ignores `required`;
`provider-acp/src/server/elicitationForm.ts` loses requiredness and validates typed
answers later; Muse validates counts/custom length only in its response adapter.
Validate permitted type/count/custom/optional/empty distinctions before durable
resolution, preserving option values and T3's custom-text replacement semantics.
Test attachments-only, initial then cleared, duplicate labels, `__proto__`, native
expiry and correction after invalid input. Unknown sensitive ACP formats must
be secured or refused structurally. C05's masked-question refusal prevents one
unsafe ordinary path but leaves the authorized capability open.

T `CodexMcpElicitation.ts:63–148,201–215` derives consent from prose and unseen
defaults; Claude strips defaults. Use documented native identifiers and visible
choices, never prose/regex intent or implicit broad grants. Codex
`item/permissions/requestApproval` projects a reason but returns original permission
bytes (`CodexAdapterV2.ts:5457`, `:623`): show actual filesystem/network scope and
command, not only the reason. Test misleading/translatable text, distinct roots
under the same reason, unoffered permanent grants and callback-session mismatch.
General MCP forms/URL auth and Cursor interactive requests retain their explicit
unsupported boundaries. Live callback, message response and dismissal are distinct;
secret fields never recover as ordinary message text.

### A05–A08: executable and resource boundaries

**A05.** T `pnpm-workspace.yaml:263` requires the Muse 1.4.6 raw-process-exit
dependency patch; E0 `packaging/session-engine/source-lock.json` omits it. T02
must inventory reached dependency patches, preserving the original capsule and
versioning additions. Cursor's `CursorAgentSdk.ts:405` executes SDK create/resume
in process; Muse's `sdk.ts:166` spawns through its SDK. Effect spawner injection
alone cannot cover either. Cursor's adjacent chunks/native/platform helpers
(`provider-cursor/src/server/sdk.ts`, workspace lines 295–299) need immutable layout
and resolution proof, including modified/missing sidecars in an installed candidate.

Map ACP `clientTerminals.ts:217–247`, registry auth PTYs, `acp-mcp-bridge` and
terminal-invoked `acp-mcp-call` (`provider-acp/src/server/adapter.ts:847–882`,
`provider-core/src/server/orchestrationInstructions.ts:58–60`) to fixed admitted
entries and captured authority. Include probe/title/history/fork launches and
provider-specific no-login/no-update behavior. Native reads such as Cursor
`readThreadSnapshot` execute resume; Pi uses a session-file path; OpenCode may use
an external backend. Passive import cannot invoke them.

`shared/src/AgentScope.ts:46–53` has successful no-op defaults; Cursor timeout,
Pi taskkill and OpenCode teardown ignore or outlive cleanup. Bind real executor
scope ownership. Root exit, pipe EOF, cleared runtime state or released SQLite
lock never proves descendants stopped. Test retained pipes, detached children,
PID reuse, failed inspection, lock inode replacement and restart; keep unresolved
custody durable and refuse replacement until positive clearance. Each offered
driver keeps its actual capability set; no Codex-equivalence claim for all eleven.

**A06.** T `AttachmentUpload.ts:204–250`, `DocumentText.ensure`,
`userInputAttachments.ts` and snapshot `accessibleText`/node values can publish
secret material before a secret card. Define structural secure intake or rejection
before ordinary storage/sidecars; existing Nessie upload scanning is not supplied
by FileService alone and is not a natural-language intent classifier.
`AttachmentClaims.ts:81–94` passes already-claimed IDs, asset attachment IDs omit
thread, sanitized filename prefixes collide, and Claude grants the entire
attachment directory (`ClaudeAdapterV2.ts:1902–1908`). Bind exact creator/claim/source
ownership and stage only provider-readable admitted files. Test foreign IDs,
colliding prefixes, inherited assets and neighboring-file denial.

`DocumentText.ts:45–82` directly starts `__document-text` through the original app
entry; use a fixed admitted parser child with original bounds. Test valid DOCX,
corrupt/oversized archive, cancellation and zero spawn on denial. Bind conditional
`assets.persistChatAttachments` as well as raw uploads, or prove the capability
configuration makes its inline-image path unreachable. Classify all eight asset
variants. Electron-only local-media fallback needs separate local-machine authority;
mobile has no fallback. Preserve ZIP entry preview/save/reattach, inert HTML/SVG,
scoped document subresources, actual revision/Range and revoked reads. Nessie's
64 MiB native export cap remains a stated compatibility limit, not full large-file
parity; test both sides and actual OS destination persistence.

**A07.** T `peer/RemoteDelegation.ts:259–326` launches before parent registration,
leaving a documented crash orphan. Persist destination-bound intent before I/O,
then reconcile the same destination receipt. Lines 514–575 and 704–725 can settle
stopped after denied/unreachable Stop; `stopThere` discards acknowledgement.
Retain generation-based stop debt independently of result delivery, permission
loss and command acceptance. Test crash between child acceptance and parent record,
slow Stop, revoked link, newer Stop and late completion across restart.
`McpSessionRegistry` tokens contain no Nessie grant; local tools bypass the public
gateway. Re-admit captured authority for every referenced local/remote target,
callback and wait. `task_status` acknowledges before returning; notification
acceptance is not provider consumption. Preserve the original continuation queue,
result IDs and generations; never re-steer accepted input.

**A08.** T `preview/serverBrowserStream.ts` and `preview/ServerBrowserStream.ts`
define live frames, control owner/generation, navigation/input, dialogs, clipboard,
download and file-chooser protocols. Current Nessie observed-element browser control
does not supply that contract. T16 returns a supported/refused mapping for every
union member and `/api/preview-stream/{ws,download,upload}`, using canonical browser
authority; screenshots alone do not close it. Do not start excluded T3 preview services.

Device actions/hub URLs often lack thread IDs (`contracts/device.ts`,
`DeviceHubProxy.ts:181`); persist admitted thread/host/device association and filter
environment-wide subscriptions server-side. Separate read signalling from input,
shutdown/retry/install; `device.list` flags can install/restart. Browser/device/speech
children need fixed ownership beyond the original launch-kind union. Terminal
attach lost-response retry, deliberately closed state, ended history after a grant
change, sequence overlap/overflow, smallest shared grid and busy-on-settle checks
must survive reuse. Unknown writes never cause keystroke replay.

Voice has distinct on-phone, host buffered, web streaming and optional cleanup
paths. Preserve an explicitly selected transcription computer B while coding on A;
no fallback after B fails/revokes. Preserve PCM framing, ACK bounds, cancellation,
retry-owned recording and late-result suppression after draft change. Mobile stream
support is not inferred from web. Captured terminal lines retain structured
terminal/line/context identity, not a generic attachment.

### A09–A12: continuity, commands and workspace effects

**A09.** T `rpc/client.ts:325–378` waits for a new session after transport failure.
A healthy gateway probe cannot strand a dead executor subscription: invalidate
the public session or return original-compatible retryable failure. Test downstream
loss with public pings alive and automatic convergence after recovery. Source
replacement with equal/higher high-water needs a continuity generation/authoritative
snapshot; replica replacement alone does not reset source cursors. Hold old reads
across replacement and reject them, even when cursor strings coincide.

`orchestrationV2IdTable.ts` mutates decoded compact objects; unknown-event and
forward-compatible variants are decode-only. Validate isolated material and forward
the retained original encoding; never require a client decoder to re-encode a
discarded payload. Test known/unknown/known events and malformed known frames.
Only definitive source absence becomes `EnvironmentResourceNotFoundError`;
offline/recovering/capacity failure must recover the same retained thread.
Metadata-only shell enrichment must not replace structure or advance sequence;
preserve generation fences against stale family queries. Keep per-subscription
32-record body deduplication, omitted detail versus deferred history, ACK-held
budgets, partial-frame connection scope and CommandOutputHub replace/append/truncate/
running/lost-stream semantics. Byte offsets, agent text offsets, source ordinals,
history/shelf cursors and transport ordinals are separate domains.

**A10.** T `operations/commands.ts:735–785` dispatches captured model selection but
omits runtime/interaction modes. `ProviderTurnStartService` uses current thread
policy. T01's newer foundation documents that upstream behavior. P12/P14 must
not promise immutable captured modes silently. Coordinator must explicitly choose
whether stronger per-turn policy is required; if so, T01/T02/T12 supply a coordinated
source patch. Until decided, test and describe current modes/availability/ceilings
at execution without claiming the stronger promise fulfilled.

Web `useComposerSend.ts:1363–1499` and `useComposerResume.ts` generate fresh IDs after
ambiguous failure; gateway reconciliation alone cannot recover identity lost on
browser reload. Preserve pending identity before clearing content, distinguish
genuine rejection and retain attachments. Mobile's v2 error classification is a
separate narrow patch. `queued-run-edit.ts:159–186` emits undefined for the last
removed context record while the server preserves omitted context: send explicit
empty replacement for full edits. Still-queued competing edits use arrival order;
replaying an old receipt must not overwrite a newer edit. Queue reorder/restart
input are shared/backend capabilities, not demonstrated mobile/web composer doors.
Force Stop has killed/released/releasing/shared outcomes and stale run protection;
its non-command RPC needs its own operation identity and native-stop reconciliation.

**A11.** T `ProjectionStore.ts:5787` preserves inherited pre-rewind rows;
`ContextHandoffService.ts:133–166` filters current rolled-back source runs.
Fork B, rewind parent to A, restart, then first portable child send is an unresolved
consistency concern, not a reproduced defect. Compare displayed and injected
eligible IDs, including nested ancestors; distinguish discarded-before-fork rows.
Portable history budgets require real `t3_thread_read` activity/item/text-offset
recovery and surrogate-safe paging. Pending injection after uncertain I/O is not
safe to repeat. Test long turns beyond 500 rows, oversized single rows, agent-only
children, multiple user segments/attempts, live/rewind races and inherited detail.

Native fork/rollback uses exact provider turn/message cursors, including several
native turns per attempt, Codex inclusive boundaries/legacy refusal and Claude
fork-head semantics. Fresh context takes effect only when started; test A→B→A,
cancelled queued fresh context and pending merge-back. Old plan bodies may live
only in turn detail; supported reasoning fragments retain stream/index ordering
and never become portable private reasoning. Web Find/progressive results and
saved citations differ from mobile search-to-message/plain citations. Checkpoint
native rollback, file restoration and projection commit need separate partial-failure
reconciliation, with no repeated destructive rollback after lost acknowledgement.

**A12.** T `project/ScratchThreadPromotion.ts` adopts active and archived siblings,
moves schedules and retries partial promotion; unfinished work refuses. Bind
`projects.ensureScratch/createNew/createFromThread`, clone start/cancel/retry and
original ws composition hooks before thread launch. New folder/project allocation
precedes orchestration receipts and needs its own stable operation identity.
`KnownWorkspaces.contains` is path validity, not entitlement; reconcile approved
managed destinations with executor roots without exposing every known repository.
Credential-bearing Git URLs and source-control sign-in join A01, not route/argv/
Git-config persistence. SSH usernames alone are not secret intent.

Branch checkout and metadata changes have distinct outcomes; reconcile actual
branch/worktree on loss, preserving alias leases and occupancy checks. Review
line/range/image comments are composer context, not PR comment writes; preserve
progressive diff invalidation and offline drafts. T12 starts scoped PR sync/watch
reactors; T15 supplies host access/finalization hooks, including late-read refusal
after unlink/stop/revocation. `CheckpointRollbackService.ts:218–233` recreates a
missing worktree before checking `restoreFiles`: narrow patch required so
conversation-only rewind performs zero prune/create/restore operations.

### A13–A17: delayed work, clients and acceptance

**A13.** T `ScheduledTaskService.ts:625–718,1337–1371` stores webhook HMAC bytes;
use canonical reference/use instead. `runNow` accepts only ID and mints new fire IDs;
bind an admitted operation identity before dispatch. Capture/re-admit human/team/
computer/grant for every due, manual, queued and restarted occurrence, not just
save time. Store actor labels and bound thread IDs are not authority. History-only
startup quarantines tasks plus pending webhook task/request snapshots, dedupe/relay
journals, queued inputs and effect outbox; default `forkParked` activation starts
immediately without an activation barrier. Test zero dispatch through construction,
import and restart, then admitted readiness.

T `mcp/toolkits/orchestrator/handlers.ts:103–116` drops update `freshSession`;
`rescheduleMissedRun` overwrites by ID from stale due-list state. Fix both with
actual-handler/race fixtures. `ws.ts:2096–2097` drops workflow script `threadId`;
validate persisted workflow-file ownership before the bounded read. Bind one live
continuation queue; failed background probe is unknown, not safe idle release
(`ProviderSessionManager.ts:1143–1149`). Preserve host-zone fixed time versus
elapsed intervals/DST, ten-minute late fixed-time skip, paused manual execution,
one-time future occurrence after manual run, and dispatch-success versus provider
completion. Pause/delete/wait cancellation never claims dispatched work stopped.
Webhook HTTP coding ingress remains a required T12/T09 design, not permission
to import T3 relay or general automation administration.

**A14.** T01 already selects only `setModelFavorites`, `setModelsHidden`,
`setProviderModelOrder`, denies mixed provider/settings changes, withholds
`reloadSecrets`, and requires receipts for session-opening `refreshModels`.
Implement these policies at T09/T02; do not mark field classification absent.
Preserve ephemeral `server.reportClientActivity` demand for VCS/provider refresh
without diagnostics/analytics. Original no-instance refresh invokes usage services;
cut that side effect explicitly. Cwd skills/options scans preserve pending/failure/
TTL and provider-basis fencing; config buffers changes before its first snapshot.
Test provider replacement mid-scan, deleted roots and failed preference writes.
Native effort/instructions/settings reload has different apply timing from catalog
refresh; absent policy services must not select upstream permissive browser access.

**A15.** N0 `ExecutorSessionWatch`/`QueryState` unmounts conversation on polling
error; local draft/action identity can disappear. Keep state through transient
failure, while definitive denial retires protected content. `findDevTask` only
fetches the newest page, and `DevSessionNotificationBridge` marks heard before
lookup succeeds. Resolve exact authorized metadata and retry failed lookup before
acknowledging one notice. Test old uncached targets and one transient lookup failure.
T `ThreadRouteScreen.tsx:313` may replace an unavailable thread with a new draft;
preserve retained-offline/denied/deleted/unregistered states and exact cold identity.

Resolved cards must continue showing failed/unknown delivery; saved copy must
describe canonical retention in all seven locales. Inspect actual mutation-cache
variables/errors as well as DOM clearing. Local headless rendered checks cover
keyboard/focus/live announcements, 390 px, long cards, attachments, native bottom
clearance and recovery. A narrow browser viewport is not real phone keyboard evidence.

**A16.** T `connection/registry.ts:761–848` may retain a live scope after PR-permission
cleanup fails, or forget failed credential/cache deletion. Withdraw usable authority
immediately; retain retryable cleanup separately. Test each failed persistence
operation and repeat reconciliation before reintroduction. Future client auth
inventory includes Settings/auth/notifications and `remoteRegistration.ts`, not
only CloudAuthProvider. Do not revive Clerk or import guest-link identity.
Web auto environment routing calls excluded `getHostResources`; selected-computer
creation must work without fake resource data. Preserve native goal objective/status
and supported web Resume/Clear, never invent mobile buttons. Stop/reconnect must
not restart goal work unexpectedly. Exclude saved-preference context meters,
goal usage text, details/usage panels, slash usage commands and Watch summaries;
turning off RPCs alone is insufficient. Account registration/renewal is separate
from native Live Activities support, which needs an explicit compatibility decision.

**A17.** T20 requires one successful actual-client readiness/config/snapshot/history/
stream journey through the final gateway, then response loss at client→broker,
engine commit, provider write and visible confirmation with the same IDs and one
effect. Existing host-file “saved”, replace-after-unknown/expiry and secret-omitting
fingerprint oracles cannot certify P17/P37. Use original codecs/reducers/intake,
not look-alike clients. Test Windows DACL before writing synthetic bytes and actual
non-owner refusal on the final artifact; mocked ACL helpers are source evidence.
Keep provider/device/phone and installed Node 22 proof separate. English/Czech/slang/
misspelled fixtures assert bytes/IDs/outcomes, never keyword-defined meaning.

## Source navigation

Links below are pinned code, not claims about an installed binary. In the action
prose, unqualified orchestration modules live under `apps/server/src/orchestration-v2/`;
`state/` and `rpc/` client modules live under `packages/client-runtime/src/`;
provider package names are under `packages/`. Explicit app/host paths override
those abbreviations. Original reports retain the fuller call-chain inventory.

| Action / exact symbol | Pinned source entry |
| --- | --- |
| A01 `putSecretInVault`; `SecretRequests.answer/savePasted` | [N0 canonical writer](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/f1f98f2d99a21833797594874020f6aa103c28b4/api/src/services/secret-vault-write.ts#L329), [T secret requests](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/secrets/SecretRequests.ts) |
| A02 `listExecutorCodingSessions`; `getExecutorAccessView` | [N0 management read](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/f1f98f2d99a21833797594874020f6aa103c28b4/api/src/services/executor-coding-session-reads.ts#L41), [N0 access projection](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/f1f98f2d99a21833797594874020f6aa103c28b4/packages/executor-manage/src/executor-records.ts#L397) |
| A03 native import guard; legacy hydration | [T EventSink](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/EventSink.ts#L451), [T LegacyV1ThreadImporter](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/legacy/LegacyV1ThreadImporter.ts#L680) |
| A04 MCP consent / typed form | [T provider/CodexMcpElicitation.ts](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/provider/CodexMcpElicitation.ts#L63), [T ACP elicitationForm.ts](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/provider-acp/src/server/elicitationForm.ts) |
| A05 SDK launch / dependency patch | [T CursorAgentSdk](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/provider-cursor/src/server/CursorAgentSdk.ts#L405), [T Muse SDK](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/provider-muse/src/server/sdk.ts#L166), [T workspace patches](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/pnpm-workspace.yaml#L263) |
| A06 claims / parser | [T AttachmentClaims](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/AttachmentClaims.ts#L81), [T provider/DocumentText.ts](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/provider/DocumentText.ts#L45) |
| A07 remote launch / stop | [T peer/RemoteDelegation.ts](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/peer/RemoteDelegation.ts#L259) |
| A08 browser protocol / device targets | [T client browser stream](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/client-runtime/src/preview/serverBrowserStream.ts), [T device contract](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/contracts/src/device.ts#L330) |
| A09 RPC retry / encoded ID tables | [T rpc/client.ts](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/client-runtime/src/rpc/client.ts#L325), [T orchestrationV2IdTable](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/contracts/src/orchestrationV2IdTable.ts) |
| A10 dispatch / full queued edit | [T commands](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/client-runtime/src/operations/commands.ts#L735), [T mobile queued-run-edit](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/mobile/src/state/queued-run-edit.ts#L159) |
| A11 inherited portable context | [T ContextHandoffService](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/ContextHandoffService.ts#L133) |
| A12 scratch promotion / rewind | [T ScratchThreadPromotion](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/project/ScratchThreadPromotion.ts), [T CheckpointRollbackService](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/CheckpointRollbackService.ts#L218) |
| A13 schedules / update forwarding | [T ScheduledTaskService](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/scheduledTasks/ScheduledTaskService.ts), [T orchestrator handlers](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/mcp/toolkits/orchestrator/handlers.ts#L103) |
| A14 settings fields / activity demand | [T settings contract](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/contracts/src/settings.ts#L1706), [T BackgroundPolicy](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/background/BackgroundPolicy.ts) |
| A15 Watch / notice lookup | [N0 ExecutorSessionWatch](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/f1f98f2d99a21833797594874020f6aa103c28b4/admin/src/components/features/executors/ExecutorSessionWatch.tsx), [N0 notification bridge](https://build1.unlikeotherai.com/UnlikeOtherAI/Nessie/src/commit/f1f98f2d99a21833797594874020f6aa103c28b4/admin/src/components/features/dev/DevSessionNotificationBridge.tsx#L62) |
| A16 platform withdrawal | [T connection/registry.ts](https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/client-runtime/src/connection/registry.ts#L761) |
| A17 transport-only save oracle | [E0 session-answer](https://github.com/UnlikeOtherAI/nessie-executor/blob/04c853ab79997a6ef20a8355aa6d6574ecd5bba1/src/coding-session/session-answer.ts#L138) |

## Report disposition register

All immutable inputs are under the coordinator's
`.artifacts/t3-session-gap-audit/G01.md`–`G20.md`; these paths are historical
evidence, never runtime/build prerequisites. SHA-256 prefixes identify the exact
read report. “Superseded” below closes an old factual description at source level,
not its remaining verification. Repeated vault findings converge on A01/C04.

| Report / SHA-256 prefix | Disposition and canonical actions |
| --- | --- |
| G01 / `711d85b614b2` | Open A01/A04; duplicate A16 link intake and A17 evidence; old vault readers superseded by integrated C04 source. |
| G02 / `82821969ea3f` | Open A01/A04/A13; canonical save/use remains missing. Exact bytes/tool privacy source-covered by fetched C05, unintegrated; authority description superseded by C04 source. |
| G03 / `e182539f372d` | Open A04/A06; MCP apps included in A01/A04/A09 targets. Optionality and arbitrary-form claims corrected. C05 refusal is containment, not delivery. |
| G04 / `6804242811a0` | Open A10/A12/A15/A16; settings inventory superseded by T01 classification, runtime binding remains A14. Broad existing controls remain covered. |
| G05 / `3ce6ef6bd40f` | Open A01/A08/A09/A12–A14; ledger omissions largely superseded by T01, all adapters still unbound. Functional demand and webhook ingress remain open. |
| G06 / `33db8e6ca114` | Open A03/A09; Unicode defect reproduced only in a pure synthetic source check, no runtime retention-loss claim. |
| G07 / `2e844c11e0ee` | Open A09/A17; lower-state/outbox and URL boundaries already covered. No integrated-runtime regression established. |
| G08 / `f4641abf3d42` | Open A10; mode semantics need coordinator resolution despite newer T01 wording. Duplicate A01/A17; mobile context defect remains open. |
| G09 / `93bfbf899d55` | Open A05/A06; provider credential refusal already covered. Dependency/SDK/stop proof is not discharged by extraction. |
| G10 / `fa9a549a6f86` | Open A11/A12; fork/rewind context is an unexecuted concern. Full-history intent already covered; distinct cursor/control tests retained. |
| G11 / `a82ae247ab95` | Open A05/A07/A16; duplicate A01. Existing generation/continuation behavior remains required, not newly invented. |
| G12 / `b68d9a17fe43` | Open A06/A08; conditional inline asset operation classified by T01 but unbound. No T19 URL regression established. |
| G13 / `d80713cdd67b` | Open A12; duplicate A01/A06. Conversation-only rewind filesystem hazard remains pinned-source work. |
| G14 / `bf296339b58d` | Open A15/A16/A17; duplicate A01. Polling/notification defects are existing Nessie source findings; UI/accessibility not rendered here. |
| G15 / `61ecaa15bbc8` | Open A08; launch/resource/voice/terminal refinements retained. T19 mounted URLs already covered, no resource compatibility proved. |
| G16 / `1bd31e005427` | Open A13/A07; duplicate A01/A05. New schedule defects and journal quarantine retained; general waits already covered. |
| G17 / `ff314eb12da8` | Open A04/A06/A10/A14; nested settings classification superseded by T01, binding pending. Duplicate authority superseded by C04 source. |
| G18 / `53d39e8fd48e` | Open A02 (C06 assigned), A16/A17; C01 repair confirmed/already covered. Old vault-reader description superseded by C04 source. |
| G19 / `05a580ef82cc` | Open A17/A01/A09/A10. “Effect pending” superseded by aa778cee's 11+10 fixtures; successful final sync and full-path evidence still open. Gate registration must be reconciled with newer T01. |
| G20 / `21c5d4b4eb25` | Open A01/A04/A16/A17; MCP apps fit existing P08/P25/P36, native goals fit P13/P14. Duplicate authority superseded by C04 source. |

## Coordinator decisions and next integration gate

1. Resolve A10's per-turn policy promise explicitly. Preserving upstream dynamic
   thread modes and introducing captured immutable modes are different contracts;
   T01's source wording alone does not resolve the earlier stronger P12/P14 brief.
2. Resolve source-root/cloned-environment representation before T04/T07 consume
   T01's schema. A second mapping dimension may be needed for conflict records;
   preserve wire IDs and never automatically merge authoritative histories.
3. Choose canonical UOA directory linking for entitled machines and define any
   remaining supplied-code compatibility path. It must not import T3's peer vault.
   A hidden/disabled authorized operation remains an open parity criterion.
4. Agree T16's browser/device/voice mapping with canonical owners and T12/T09's
   coding webhook ingress. Do not expose an unbound generic proxy, silently omit
   these capabilities or activate excluded full-product services.
5. Integrate reviewed T01/T02/C05 checkpoints in one recorded patch order, then
   co-build/contracts-check the actual combined source with one resolver/Effect
   root. Obtain a pushed identity for T02's reported later history proof. V02
   verifies integrated C04 under its existing primary resource reservation;
   this synthesis grants no extra heavy lane or service authority.

Root should use the action table to assign each remaining owner its exact scoped
files and integrated prerequisite SHA. [Delivery](delivery.md) retains disjoint
implementation ownership; this audit does not authorize a worker to edit another
owner's source or claim a live test. P01–P38 completion still requires criterion-linked
evidence through the existing Dev/Computers and compatible-client entry points.
