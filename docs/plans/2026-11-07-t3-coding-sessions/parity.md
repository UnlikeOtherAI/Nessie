# Criteria for coding-session parity

Every row is an acceptance obligation, not a completed claim. Research is source
evidence at the [pinned revisions](overview.md#revisions-and-evidence). The design
assignment ran no product tests or device/provider journeys. A disabled feature
may be reported honestly, but does not discharge an authorized capability's
criterion. [Delivery](delivery.md) assigns each row to coding ownership.

## Capability criteria

`M` below identifies an observed existing T3 mobile doorway; `W` identifies
web/shared behavior without a demonstrated current mobile control. Nessie's
shared session surface must make delivered capabilities reachable at phone and
desktop sizes. Reusing server methods alone is insufficient.

| ID and capability | Source evidence and existing entry | Required observable result and recovery |
| --- | --- | --- |
| P01 Computer discovery and sign-in | R01/R03/R12/R16; mobile Settings → Environments, `connection/platform.ts`, `relay.ts`; [mobile runtime][runtime] | UOA sign-in supplies all entitled personal computers in the selected team, including offline entries, through the existing catalog. No ambient project filter, Clerk authority, or manual Connect per computer is required for automatic registration. Explicit disabled choices survive refresh. |
| P02 Bootstrap and route identity | R01/R03/R04/R18; [HTTP contract][http], [URL normalization][endpoint] | Descriptor/config IDs match the expected computer before credential consumption. Protocol 2, raw HTTP and Effect RPC connect through the mounted Nessie endpoint. Wrong environment/version, stale/replayed ticket, proof key and cross-team substitution fail. |
| P03 Complete retained catalog | R02/R12/R19; M Home, Settled shelf Show more, Settings → Archive, Agents/family; [shell][shell], [family/history types][v2] | Reach every nondeleted retained app thread: empty, active, idle, settled, old, archived and nested. Exercise >5,000 threads, >30-day history and >25 settled rows with ties. Interrupted inventory/paging cannot delete unseen records; tombstones never resurrect. |
| P04 Exact IDs and native aliases | R02/R06/R16; [base IDs][ids], [Codex home][codex-home] | Same titles, folders and local IDs on different computers remain distinct. Non-UUID IDs open and survive rename/restart. Exact native aliases converge without losing multiple provider threads or account-overlay lineage. |
| P05 History import | R02/R10/R20; [legacy importer][legacy], [projection store][store] | Import v2 and v1 history read-only, with full lazy legacy transcripts, inherited rows, original source IDs and provenance. Repeat/import-interrupt produces no duplicate graph or executable work. Source database, live input and credential homes remain untouched. |
| P06 Ownership handoff | R06/R07/R18; [state lock][lock], [Codex adapter][codex], [Claude adapter][claude] | Import alone launches nothing. Explicit admitted handoff proves old owner stopped, acquires the native writer and resumes the same native session. Active/idle-loaded T3 owner, missing Claude stop proof and Codex writer refusal remain blocked without lock deletion, stealth fork or replacement conversation. |
| P07 Creation and project/workspace selection | R12/R13; M New task, Add project; [launch service][launch] | Start on the chosen computer/provider/model/root, existing worktree or new worktree. Retry creates one app thread, worktree and initial message. Missing branch, failed setup, cancellation and safe reuse have recoverable states. Existing coding bridge entry points join the same session writer. |
| P08 Full transcript and work log | R05/R10; M Load earlier activity, old-message jump, deferred work; [history paging][paging], [shared state][threads] | Reach history beyond 200 messages/tail byte limits, including tools, command output, reasoning summaries, plans, images and context markers. Page while output arrives, retain reading position, retry failures and reject a non-advancing cursor. No raw/private model reasoning beyond provider-supported output is invented. |
| P09 Live sync and reconnect | R03/R05/R19; shared [thread state][threads] and [thread stream][stream] | Snapshot/replay/live race delivers each committed change once. Duplicate replay, future/pruned/large cursors, body compaction, unknown types and empty catch-up converge. API replica/executor reconnect, Wi-Fi → cellular, short/long background and silent socket recovery use existing client machinery. |
| P10 Backpressure and command output | R05; `LiveStreamBudget.ts`, `WireProjection.ts`, `socketFrameParts.ts`; M expanded tool/command rows | Slow/paused readers and concurrent viewers remain bounded and fair. Overflow recovers from the last applied source sequence. Large frames preserve liveness; replace/append terminal-output semantics and explicit truncation remain accurate. |
| P11 Send and offline drafts | R08/R17; M composer, durable outbox; [commands][commands], [outbox][outbox] | Draft/content/settings persist before send. Offline restart and response loss reuse command/message IDs; acknowledged input remains visible until source confirmation. Attachment-only and Czech/slang/misspelled input follow structural commands without meaning heuristics. |
| P12 Server queue | R08; M queue sheet; [command union][v2] | Queue distinct runs; edit, reorder, cancel, start now, promote to steer and resume held queue. Race edit/cancel against start, reconnect and restart; preserve original message/settings/attachments and recover drafts without concatenating work. |
| P13 Steer, restart, stop and continue | R06/R07/R08; M send long-press, Stop, Resume; [provider control][control] | Correct run receives steer/restart. Turn-end races follow original `auto` semantics. Stop before start acknowledgement and during tools stops the intended work and descendants, holds queue and verifies native outcome. Interrupt timeout stays uncertain; Continue records manual continuation then releases queue. |
| P14 Provider/model/modes/skills | R06/R07/R08; M Thread settings and composer command menu; [model selection][model], [transitions][transitions] | Keep provider-instance/model/options, Plan/Default and runtime policy per turn. Plan → Default resets native mode. Compatible model switch/resume and blocked background-work transitions behave honestly. Skills/slash commands and file/thread context references resolve in the selected workspace; no provider account export or usage UI. |
| P15 Approval and permission requests | R09/R18; M PendingApprovalCard, child approvals; [runtime requests][v2] | Owner sees exact command/files/diffs/choices/warnings and can approve, decline with supported feedback or cancel. Competing devices settle once. Stale callback, another-client ownership and restart produce actual live/message/non-resumable state. Grant scope never widens custody/roots. |
| P16 Structured questions | R09; M PendingUserInputCard; `threadRequests.ts`, `RuntimeRequestService.ts` | Preserve native IDs, option values, initial/optional/multiple answers, custom text, attachments and supported dismissal. Another device/restart clears stale drafts. Resolution and unconfirmed provider delivery remain separate; no secret is persisted as an ordinary answer. |
| P17 Dedicated secrets | R09/R18; M SecretRequestCard; [secret service][secrets] | Every supplied session secret is saved through Nessie's canonical internal security secret storage; no parallel T3 vault. Save, decline, storage failure, cancellation, timeout and one-use reference/file delivery target the correct computer/destination. Vault persistence and provider delivery reconcile separately without duplicate saves. Value disappears from UI and is absent from history/logs/cache/receipts outside the canonical vault. Windows DACL and delivery-material erasure are proven, not inferred from POSIX mode; erasure does not delete the saved vault record. |
| P18 Plans | R09/R10; M ProposedPlanCard copy/save; W [plan send][plan-send] | Render/copy/save proposed plan and implement an active plan with normal default-mode `sourcePlanRef` dispatch from its supported doorway. Stale/cross-project plan fails. Current mobile copy/save is preserved; do not claim it already has web's implementation control. Nessie may expose the action in its existing plan card. |
| P19 Fork, side chat, merge | R10/R14; M Fork from this response, Side chat, Merge back; [fork service][fork] | Selected original source thread/run defines the boundary, including nested inherited responses. Native supported fork or explicit portable context transfer retains provenance. Parent later continuation/rewind cannot change inherited history. Side chat displays its own rows; merge validates relationship and target availability. |
| P20 Fresh context and compaction | R06/R07/R10; M fresh-session action/notice, compaction rows | Fresh context changes the next provider context within the same app thread while old history remains readable. Compaction and handoffs remain typed work-log items. Pending transfers/background work enforce their original guards. |
| P21 Checkpoints and rewind | R10/R13; M turn-diff Review; W sent-message rewind; [checkpoint rollback][rollback] | Capture/query ready/missing/error checkpoints. Supported conversation-only rewind leaves files; file restore coordinates native rollback and scoped checkpoints, rejects shared workspaces and preserves audit/fork history. Current mobile has no conversation rewind action; retain server support for compatible web/future clients. |
| P22 Lifecycle and catalog organization | R12; M row/archive actions; [commands][commands] | Rename; pin/unpin/order; tags; snooze/unsnooze; settle/unsettle and supported auto-settle; visited/unread state preserve IDs and converge. Settle guards work/requests/queues. Archive detaches/cancels according to original rules. Delete confirms and tombstones; restore means unarchive, no invented undelete. |
| P23 Search, filters and links | R10/R12; M All environments/projects, search, linked-thread action; [thread links][links] | Search spans permitted connected environments and retained older work within stated limits. Explicit filters never become hidden project defaults. Cold/deep links open old/archived exact IDs independent of first-page cache; wrong environment is not guessed. |
| P24 Attachments and question files | R11; M Photo Library, Choose Files, paste/drop; [upload][upload], [claims][claims] | Raw byte upload, eager staging, retry/cancel, identical/conflicting bytes, expiry and length/hash checks work for send, queue edit and question response. Provider receives local bytes/path. Draft changes and environment switches never misattach content. Test iOS and Android native pick/drop paths. |
| P25 Generated assets, files and export | R11; M image/file pills and share sheet; [asset access][assets] | Open/download generated images, workspace/media files, tool images and PDFs on the correct computer. Preserve file identity, paths with spaces/encoding, expiry/Range/cancel and native export. Reject traversal, symlink swap, internal paths and unauthorized UNC access; revoke between mint and bytes. |
| P26 Workspace/VCS/review and linked PRs | R13; M Git menu, Review changes, turn files, linked PR sheet; [review][review] | Provider, terminal and review use the same root/worktree. Working-tree/branch/commit comparisons, deferred patches, rename/delete/truncation and retries work. Session-linked PR open/link/unlink/watch, checks and existing session Git actions retain original behavior and authorization; no separate generic PR product is required. |
| P27 Interactive terminals | R13; M thread terminal menu/route; [terminal manager][terminal] | Open multiple admitted PTYs, execute exact input, resize, clear, close, reconnect/resume and inspect status/history. Read-only users cannot create/write. Existing externally discovered raw terminal viewer stays observation-only. Terminal acceptance is not command completion. |
| P28 Children, native descendants and remote delegation | R14; M Agents, background sheet, child request door; [remote delegation][remote] | Parent → child → grandchild and entitled remote child remain reachable through family recovery. App-owned children retain supported input; provider-native ones keep their read-only/provider controls. Parent share does not grant descendants. Remote individual Stop is not falsely claimed as an existing mobile row action. |
| P29 Completion, waits and background work | R14; `DelegatedCompletionDelivery.test.ts`, `orchestrationV2PendingBackgroundWork.ts` | Preserve task/run provenance, pending/claimed/acknowledged/delivered/disposed generations, awaited-work rules and restart recovery. Nested completion is delivered once; parent Stop/completion race retains any owed remote stop and never re-steers accepted input. Session agent tools use executor endpoints, not saved T3 bearer URLs. |
| P30 Attention and sharing | R14/R16/R17; M notifications, Nessie bell/toast/request cards | Exact owner/session alert opens from foreground or cold start once; unavailable/revoked target discloses no content. Explicit read shares use UOA roster/displays. Anonymous T3 guest-share authority is not imported as a parallel identity system; any human invitations use UOA. No private environment credential goes to one-session viewers. |
| P31 Nessie reachability and phone layout | R17; [Dev standard](../../standards/dev-section.md), `ExecutorSessionWatch.tsx` | Ordinary admitted owner reaches New task and all delivered actions from Dev and computer Sessions, direct links and alerts. One detail component/facade across addresses. Composite computer/session draft/selection keys, Back/reload, keyboard, long request cards and native bottom chrome work at 390 px and desktop. |
| P32 Session preview/browser and device output | Additional pinned [mobile routes][stack], `state/preview.ts`, `state/device.ts`, `rpc.ts`, `apps/server/src/device/DeviceService.ts` | Preserve existing ThreadBrowserPreview and ThreadDevicePreview doors and necessary output/input streams under exact session/computer grants. Prove host/native dependencies, reconnect, close and access refusal. No arbitrary URL tunnel, browser profile theft, device install or hardware-support claim follows from route registration. These flows are not covered by R13's terminal proof. |
| P33 Voice and composer input aids | Additional pinned `features/voice-input/`, `ThreadComposer.tsx`, `use-composer-command-menu.ts`; `environment.ts` voice flags | Existing supported dictation/composer context paths remain usable when the host supplies them; unavailable hardware/model gives the original capability state. Scope local transcription and bytes to the session; do not silently adopt a cloud speech/billing service. Keep `/usage-limits` and usage panels out of this integration. Native speech support needs its own evidence. |
| P34 Scheduled coding and session workflows | Additional pinned mobile `SettingsScheduledTasksRouteScreen.tsx`, `rpc.ts`; `scheduledTasks/ScheduledTaskService.ts`, orchestration workflow contracts | Preserve coding-session launch/continuation schedules, workflow output/stop and agent-side waits/monitors where the session contract exposes them. Use the same admitted writer and captured/rechecked authority. Never activate imported schedules/effects automatically or build another general automation product. Map/allowlist their exact methods before claiming full session coverage. |
| P35 No excluded surface or service | Coordinator decisions; R17/R19; `environment.ts`, `use-composer-command-menu.ts` | Coding-session pages contain no stats, token/cost/quota/telemetry/billing displays, including the existing watch-screen cost/turn summary where it is changed. No usage polling/exporters or related RPC access are introduced. Do not change unrelated monitoring/billing pages or rebuild their native shells. |
| P36 UOA/team/revocation boundaries | R16/R18; [protocol authority](protocol.md#authority-and-security) | UOA is sole human/profile/membership authority; selected team scopes every index/read/target/asset. Owner/admin and computer-use grants cannot widen personal access. Repair local membership/profile readers. Revoke active streams, delayed commands and byte URLs; offline stop is reported only with proof. |
| P37 Durable semantics and uncertainty | R05/R08/R18; [event sink][sink], `RuntimeRequestService.ts` | Same command/actor/body returns the same application result; conflicting reuse fails. Crash after write before receipt preserves unknown outcome. Application acceptance, provider queue/write, consumption and completion remain separately evidenced. No transport success substitutes for execution. |
| P38 Installed/runtime/deployment integrity | R15/R19 and coordinator C02/V01; [custody](../../executor-protocol/managed-runtime-custody.md) | Final signed/admitted executor serves a disposable real-provider session with T3 serving process absent. Record exact source, payload, host and provider identities. Modified binary/loader, unproven descendant or protected-profile arbitrary execution fails. DB gates require migrated pgvector/pgcrypto/pg_trgm; package version and bare DB health prove neither runtime nor deployment acceptance. |

P32–P34 are explicit source-discovered session dependencies, rather than evidence
of tested parity. The foundation's generated method ledger must enumerate their
actual host routes, resource streams and capability prerequisites. They cannot
be silently dropped because the initial twenty reports concentrated on core
thread flows. Unavailable hardware/provider support is reported per capability;
a full-platform/full-feature claim waits for that evidence.

## Current mobile boundaries

Preserve current mobile controls and backend compatibility for web/future forks.
Do not add new mobile UI simply because a shared method exists:

| Current mobile | Current web/shared-only or constrained behavior |
| --- | --- |
| Plan copy/save | Explicit Implement plan uses web's source-plan send flow. |
| Pending outbox and queued-message edit | Sent-message rewind/file restoration has no demonstrated mobile caller. |
| Checkpoint/turn diff review | Conversation checkpoint rollback is a separate operation. |
| Child navigation, supported local/native Stop, parent Stop | Remote app-owned child rows currently lack that individual Stop resolver. |
| Existing workspace/review/terminal/browser/device routes | Native session import/settings operations may remain web-only; do not invent mobile import screens. |
| Unarchive | No undelete command is evidenced. |

The Nessie phone surface may expose a delivered, authorized action through its
existing controls where necessary for the user's full scope. That does not
retroactively make it an existing T3 mobile feature, or require rewriting the
future fork's screens.

## Acceptance evidence and gates

Each implementation record names criterion IDs, source SHA, public executor SHA,
upstream engine SHA, exact installed artifact digest/version, host/OS/provider,
entry point, sanitized command/run identities, steps, observed state and failures.
Use disposable conversations/workspaces. Never input into retained personal
sessions or dump their contents to prove compatibility.

Verification has four distinct layers:

1. **Source contract:** run the real pinned T3 client runtime against the Nessie
   endpoint, not a hand-written look-alike client. Compare schema encoding,
   method coverage, command receipts, snapshots, paging, framing and reducers.
   Include deterministic protocol fixtures, clock/connection faults and a
   >5,000-session graph without personal data.
2. **Backend/executor integration:** use Turbo on changed packages, a dedicated
   migrated database, exported `DATABASE_URL` and appropriate bounded settings.
   Extend `test:executor-sessions`, `test:computer-data`,
   `test:conversation-control` and the public `test:live-sessions` where relevant.
   Add the proposed focused `test:t3-session-sync` gate; it does not exist at the
   baseline. Mock-provider evidence remains labelled as such.
3. **Rendered/user flows:** run relevant local headless Playwright journeys
   through Dev and Computers → Sessions at desktop and 390 px, including error,
   denied, offline/reconnect and long-content states. Existing `test:e2e:dev`,
   `test:e2e:executor-coding-sessions` and attachment/native-export journeys are
   starting points. Browser, component-rendering and native UI tests stay out
   of CI. Screenshots cover only visibly changed pages/states, with matching
   base/final, theme, viewport and device; embed side-by-side in the final PR,
   never commit screenshots to the repository.
4. **Real native/provider/device:** on an admitted installed executor, create a
   fresh disposable Codex and Claude session through the final gateway; send,
   queue, steer/stop, answer a request, use a file, reconnect and resume, inspect
   the actual result. Exercise a safe disposable import/handoff fixture, fork,
   terminal, review/checkpoint and descendant recovery. Real phone iOS/Android
   attachment/background/input journeys and supported desktop/native clients
   are separate from a browser's narrow viewport. Record unsupported providers,
   missing hardware/certificates/credentials or blocked custody explicitly.

Maxis is the default development/build/check host, after checking load and
resource reservations. macOS work uses dictator only where Apple tooling is
required; Android-specific work uses its appropriate SDK host; Fedora is for
bounded Linux/Wayland/RPM verification, never normal development services.
Read [testing scope](../../standards/testing.md#verification-scope) and
[release standards](../../standards/build-and-release.md) before native work.
No unchanged native app is built, installed or released because these docs exist.

Required CI checks, green merges, exact-SHA server promotion, signed executor
publication/installation and future fork/wrapper release are separate milestones.
An unavailable environment, database extension or native signing identity blocks
that evidence; it is not a successful skip of the affected criterion. The design
assignment itself needs only link/source-path/scope validation.

[runtime]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/mobile/src/connection/runtime.ts
[http]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/contracts/src/environmentHttp.ts
[endpoint]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/client-runtime/src/environment/endpoint.ts
[shell]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/client-runtime/src/state/shell.ts
[v2]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/contracts/src/orchestrationV2.ts
[ids]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/contracts/src/baseSchemas.ts
[codex-home]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/provider/Drivers/CodexHomeLayout.ts
[legacy]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/legacy/LegacyV1ThreadImporter.ts
[store]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/ProjectionStore.ts
[lock]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/serverOwnership.ts
[codex]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts
[claude]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts
[launch]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/ThreadLaunchService.ts
[paging]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/threadHistoryPaging.ts
[threads]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/client-runtime/src/state/threads.ts
[stream]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/ThreadStream.ts
[commands]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/client-runtime/src/operations/commands.ts
[outbox]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/mobile/src/state/threadOutboxDelivery.ts
[control]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/ProviderTurnControlService.ts
[model]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/contracts/src/modelSelection.ts
[transitions]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/ProviderSessionTransitionPolicy.ts
[secrets]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/secrets/SecretRequests.ts
[plan-send]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/web/src/components/chat/useProposedPlanSend.ts
[fork]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/ThreadForkService.ts
[rollback]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/CheckpointRollbackService.ts
[links]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/shared/src/threadLinks.ts
[upload]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/assets/AttachmentUpload.ts
[claims]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/AttachmentClaims.ts
[assets]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/assets/AssetAccess.ts
[review]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/review/ReviewService.ts
[terminal]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/terminal/Manager.ts
[remote]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/peer/RemoteDelegation.ts
[sink]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/EventSink.ts
[stack]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/mobile/src/Stack.tsx
