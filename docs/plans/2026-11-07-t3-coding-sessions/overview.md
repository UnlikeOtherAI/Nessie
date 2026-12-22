# T3 coding sessions through Nessie

Status: implementation contract, 7 November 2026. Nothing in this plan establishes
shipped parity. Read [the wire and ownership contract](protocol.md),
[acceptance criteria](parity.md), and [delivery dependencies](delivery.md) together.
Superseded for Dev by [Dev on T3 Code](../2026-12-07-dev-on-t3/overview.md), which connects
to each developer's own T3 Code instead; this plan's code is retired in a later change.

Nessie will provide the whole coding-session experience on the selected computer:
create and continue work, read complete retained history, direct running work,
answer requests, use files and tools, review changes, and follow related work.
Nessie clients and compatible T3 clients use one session service. Statistics,
token counts, quotas, telemetry, billing, and unrelated product administration
are outside this work.

## Session sources

The 8 November scope includes three sources: **T3**, **native Codex**, and
**native Claude**. Source describes the application that owns the conversation;
provider describes the engine running a turn. A T3 thread using Codex or Claude
remains a T3 thread. Provider selection cannot classify its source.

Dev and each computer's Sessions entry reuse one list and detail surface, with
an explicit All / T3 / Codex / Claude source filter. The T3 selection preserves
the original mobile catalog's membership, sections and order for the same
computer/project/filter state, including pinned, working, settled, archived and
nested doorways. Native discovery cannot substitute for this catalog.

All includes each entitled source identity and labels its source. Keep each
source's ordering within explicit source sections; there is no original common
chronology across the three applications. The T3 section retains T3's own groups.
Equal IDs, titles, folders or provider names never merge rows. Exact admitted
associations may link a T3 thread to native conversations, without removing
either identity or granting access to the linked conversation.

The current Dev facade reads native executor reports from
`/api/executor-sessions`; the retained T3 capture is not yet connected to that
user flow. Three-source listing and live T3 parity remain implementation work,
not delivered behavior. The [acceptance criteria](parity.md#three-source-acceptance)
define the required comparison.

## Page-assistant and agent access

Every delivered session capability must be reachable through WebMCP for the
page assistant and MCP for internal and external agents, as explicitly requested
on 8 November. This includes discovery and source filters, full history,
creation, lifecycle, queue and run control, structured requests, secret delivery,
files, review, lineage and supported interactive resources. UI, WebMCP and MCP
must call the same admitted operations; no surface may bypass selected-team,
source, ownership, sharing, custody or revocation checks.

Reuse the existing site-agent capability registry and MCP tool-group machinery.
Preserve original identities, operation IDs, receipts, paging, cancellation and
uncertain outcomes across all callers. Sensitive input uses the canonical secret
reference/file path; neither tool arguments nor results may expose raw secrets.
Streaming resources need bounded supported resource handles, not unbounded JSON
tool results. Unavailable capabilities return their real prerequisite state.

Acceptance requires a capability-to-UI/WebMCP/MCP coverage inventory and actual
execution through each applicable surface, including denied, revoked, retry and
reconnect cases. Tool registration alone is not delivery. Follow the existing
[site-agent toolbox](../../site-agent-toolbox.md) and
[capability verification](../../testing/site-agent-capabilities.md).

## Table of Contents

- [Codex MVP handover](codex-mvp-handover.md)

- [Protocol and ownership](protocol.md)
- [Parity criteria and platform boundaries](parity.md)
- [Delivery and ownership](delivery.md)
- [Engine extraction and custody ports](engine-extraction.md)
- [Question and secret acceptance](request-security.md)
- [Second-wave synthesis and owner actions](gap-audit.md)
- [Machine-only foundation](foundation.md)
- [Admitted roots, native associations and capture completeness](source-mapping.md)
- [Retained-session import and privacy qualification](retained-import.md)
- [Integrated checkpoints and blocking review findings](review-closure.md)
- [Integration and qualification](integration.md)
- [Runtime composition](runtime-composition.md)
- [Environment admission](environment-admission.md)
- [Broker intake and reconciliation](broker-intake.md)
- [Gateway transport](gateway.md)
- [Coding-session MCP tools](mcp-tools.md)
- [Composition decisions](composition-decisions.md)
- [Session files](files.md)
- [Session controls](session-control.md)
- [Session answers](session-answers.md)
- [Workspace ownership](workspace.md)
- [Retained import authority](retained-import-authority.md)
- [Retained original-owner admission](retained-owner-admission.md)
- [Native execution authority](native-execution-authority.md)
- [Native Codex source](native-codex-source.md)
- [Native Claude source](native-claude-source.md)
- [Interactive custody checkpoint](t16-interactive-checkpoint.md)

Coding-session questions retain their structured forms and delivery semantics.
Every supplied secret goes through Nessie's existing internal security secret
storage before scoped host delivery, with no parallel T3 vault or secret values
in session history. Independent G01–G03 source traces cover the complete question
and secret paths. Their storage-failure/retry/revocation/deletion acceptance
obligations remain open until the integrated implementation is exercised.

The [second-wave synthesis](gap-audit.md) accounts for all G01–G20 reports and
reconciles duplicates against newer source checkpoints. Its owner-action table
refines P01–P38, including the [request security contract](request-security.md).
Actual save/use/delivery remains gated on verified canonical authority and the
still-missing T13 broker. Source privacy patches do not supply that broker.

## Architecture decision

Use the pinned MIT T3 session engine as an executor-owned, immutable child, with
Nessie admission and routing in front of it. Preserve protocol 2, Effect RPC,
HTTP/history/snapshot schemas, source identities, and shared client reducers.
The executor starts, supervises, upgrades and stops that child through its
existing trusted runtime machinery. A person does not install or keep a separate
T3 server running. The Nessie API never starts a coding provider in the cloud.

```mermaid
flowchart LR
  N[Nessie Dev and Admin session screen] --> G[Nessie session admission and gateway]
  T[Compatible T3 desktop and mobile clients] --> G
  G --> B[Executor broker: signed and epoch fenced]
  B --> E[Immutable executor-owned T3 session engine]
  E --> S[Local single-writer state and session files]
  E --> P[Admitted local providers and session tools]
```

This is a decision to reuse session behavior, with an implementation gate for
the source closure and custody integration. It is not a decision to copy the
T3 application wholesale. Its large `Orchestrator`, provider adapters, event
store, projection store and recovery services encode coupled behavior. Rebuilding
those from today's bounded Nessie conversation snapshots would require inventing
queue races, inherited histories, checkpoint behavior and replay rules again.
Keep that logic together; add narrow host services and security boundaries.

C02's later source inspection found no exported standalone session library.
The existing `server.ts`/`orchestration-v2/runtimeLayer.ts` composition reaches
provider credential persistence and Effect child spawns outside Nessie's native
creator. Wrapping `runServer` starts excluded auth/usage/telemetry services and
unscoped preview services. That wrapper is ruled out. The foundational extraction
must separate `layerEventInfrastructure`, stores and `layerEventSink` from
provider execution, supply the `ProviderHost` Context service through Nessie
credential ports, and replace Effect `ChildProcessSpawner` paths with admitted
native creation. Preserve actual session logic; no placeholder lifecycle or
empty provider implementation satisfies this gate. The coordinator's independent
source-only extraction/ports proof remains a D01 input.

| Candidate | Decision and consequence |
| --- | --- |
| Pinned session engine bundled as an immutable executor child | Selected. Reuse the cohesive session dependency closure and native behavior; prove admission, packaged dependencies and lifetime custody before execution. |
| Embedding the same extracted engine as an executor library | Acceptable implementation variant only if it retains one local writer and equivalent isolation, startup/recovery and custody. Do not move its in-process locks into a replicated API. |
| Rebuilding orchestration on Nessie's current native drivers | Rejected as the default. Those drivers omit T3 projections and many control semantics. A demonstrated unsupported host seam may be implemented without replacing orchestration. |
| Forwarding to an existing installed T3 server | Temporary, explicitly selected compatibility probe or read source. It is not the final execution dependency. |
| Depending on npm `t3@0.1.7` | Rejected. Coordinator C02 reports an 8,178-byte executable downloader with release-origin/home overrides, not the required source engine. |

## Revisions and evidence

The 8 November integration includes T01's contract/receipt source, T02's corrected
producer through `1ef64807`, V02's authority fixes through `6229d691`, C06's
metadata filter and the second-wave synthesis. The public source pin is
`2bc2a8411c68908586c6df5d3352fb82506a6d60`. Integration supplies one base for the
next coding tranches; it does not approve the outstanding contract and privacy
findings or enable a runtime capability. [Review closure](review-closure.md)
records the exact checkpoints and blockers. The older
[synthesis cutoff](gap-audit.md#evidence-cutoff-and-resolved-repetitions) remains
a historical evidence record, not the current integration status.

The design baseline is Nessie `edfd19611e5fc4f5a8ca204300c59ac8f636d802`, public
executor `18f9051fbad098de9f39a99696b58ff88c334729`, and T3
`25bf84ab07f53f141c20239c63e383823a9d5ea0`. A package or installed binary saying
`0.1.7` does not prove that source identity. Coordinator C02 reports published
v0.1.7 source as `322f6544dfad0a3c8a0c8cbecf2c7f7874b14268`; do not substitute it.

The executor integration now includes C02's
[`65ab712` lower-state checkpoint](https://github.com/UnlikeOtherAI/nessie-executor/commit/65ab712ee864620e88ff092c2fa701831c5c36dd).
It supplies verified source preparation, importable build helpers and the real
event/receipt/projection/outbox layers. Nine source checks and a synthetic
SQLite proof passed on Maxis with Node 24.19.0. The proof covers atomic commit,
same-command replay, rollback without publication, shared outbox wakeups and
sequence resume. The current capsule digest is
`6ec4dc60aa5b92dabbf69c55b408b1db87d77d0a132cbc1fbca61daa0b4f7096`.
It does not establish higher orchestration, lifecycle, retained-session import,
provider execution, packaged Node 22 support or mobile compatibility. Contracts
and engine must share one resolver, dependency root and Effect singleton in the
final runtime; independently bundled proof modules are not runtime payloads.

C01's canonical UOA session admission and sharing repair is integrated from
`d9a6ac83fe794ee5e470f44842a1473be8e18ed9`. Its 19 focused checks included five
PostgreSQL cases with no skips. Full API typecheck and live UOA/browser/provider
verification remain open. Neither foundation advertises T3 session parity.

T19A's source-only mounted-URL patch is integrated from public commits
`8946c753087357ef66e33433bf8b91fb1731c791` and
`22bd1496404df3d8661c9b132904f2f1adff5b0f`. Ten actual-source Node checks passed.
Nine upstream files change at shared URL/connection boundaries; no session
screen, reducer, queue or command semantics changed. Public checkpoint
`aa778cee5a14b248345e2d277768f18d95381e30` adds verified actual Effect HTTP/auth
fixtures: 11 checks passed with no skips, alongside the ten pure source checks,
on Maxis with Node 24.19.0. Credential destination rejection, proof/fetch URL
agreement, typed failures, retry and cancellation are covered. Account/bootstrap
integration, real readiness, gateway, packaged Node 22 and installed mobile
acceptance remain open; these fixtures use synthetic fetch responses.

All R01–R20 reports were read, after `coordinator-decisions.md`. Their read-only
location is
`C:\Users\ondre\.t3\worktrees\Nessie\t3-7a4698a9\.artifacts\t3-session-research`.
They are research records, not prerequisites at machine-specific paths for
future builds. The source links below make this plan portable.

| Reports | Incorporated evidence |
| --- | --- |
| R01, R03, R04 | Existing remote sync, raw HTTP responses, discovery, Clerk adapters, DPoP/tickets, origin normalization and peer forwarding. |
| R02 | Opaque app identity, v2 versus legacy storage, archives, empty threads, provider mappings, native aliases and complete enumeration. |
| R05 | Transactional snapshots, commit/publication order, replay/live race, compact bodies, multipart frames, bounded backpressure and recovery. |
| R06, R07 | Codex and Claude native IDs, resume/fork/stop/modes, live callbacks, cross-runtime writer limitations and custody. |
| R08 | Durable outbox versus server queue, steer/restart, queue edit/reorder, receipts and ambiguous v2 dispatch errors. |
| R09 | Request options, response capability, plan implementation, secret delivery and resolution-before-provider-delivery. |
| R10 | Inherited and deferred history, fork boundaries, side chats, merge, fresh context, compaction and web-only rewind. |
| R11 | Raw attachment uploads, local claiming, byte identities, asset expiry, file boundaries and native export. |
| R12 | Full lifecycle, ordering, search, archive/settled/family doorways, links and platform catalog reconciliation. |
| R13 | Workspace preparation, review/checkpoints, linked PRs and interactive terminal contracts. |
| R14 | App-owned/native/remote children, background completion and stop generations, attention and notification routes. |
| R15, R16 | Public/private ownership, canonical executor services, transport gaps, UOA reader debt and environment/session grant separation. |
| R17 | Shared Nessie session screen, missing creation door, rollout, composite keys, phone layout and excluded displays. |
| R18 | Method-level authorization, receipts, single writers, custody, secret/path boundaries and revocation. |
| R19, R20 | Focused gates, actual-device/provider evidence, deployment limits and end-to-end criteria. |

Recommendations in earlier reports that retain a mandatory T3 server are
superseded by this architecture. Their source observations remain useful.
Reports calling the root licence absent describe an incomplete working-tree
view. The pinned [MIT licence][t-license] is verified, including by read-only
GitHub content retrieval for this plan; it names Copyright (c) 2026 T3 Tools Inc.
No personal transcript bodies or credentials belong in reports or evidence.

## Source inclusion, build and licence boundary

The public `UnlikeOtherAI/nessie-executor` repository owns local execution,
contracts, the reused source, client runtime exports and release inputs. The
Nessie platform repository owns UOA admission, its metadata index, broker, gateway,
notifications and Nessie presentation. The platform repository advances the
executor gitlink after public integration. No Prisma/private dependency enters
the public build; no second editable executor implementation enters Nessie.

The planned public source layout is `vendor/t3-session/` retaining upstream
relative paths, plus first-party `src/t3-session/` host adapters. Its inclusion
manifest must list each included file, upstream SHA-256, source revision, licence,
dependency and explicit patch. Keep existing `@t3tools/*` imports within this
closure rather than renaming every upstream symbol. Publish browser-safe exports
without pulling Node, SQLite, provider SDKs or credentials into a client bundle.
These paths are proposed ownership boundaries, not directories already shipped.

Include these cohesive source families and their proven transitive dependencies:

- `packages/contracts`, `shared`, `client-runtime`, `provider-core`,
  `effect-codex-app-server`, `effect-acp`, and the provider packages required by
  offered drivers. Preserve actual provider-instance/driver identity; T3 is not
  a fourth provider beside Codex, Claude and terminal.
- `apps/server/src/orchestration-v2`, `persistence` and its migrations,
  `environment`, session-relevant `provider`, `project`, `vcs`, `review`,
  `terminal`, `assets`, `secrets`, `background`, `mcp`, and `peer` services.
  Include attachment storage/path modules and the session startup/recovery
  dependency closure. Keep the upstream event/effect transaction intact.
- Session-scoped device, voice and scheduled-coding dependencies identified by
  the coverage ledger in [parity](parity.md#capability-criteria). Existing session
  preview doors need a narrow adapter to Nessie's authorized browser/output
  services; C02's excluded T3 preview-service composition is not imported or
  started. Resolve that adapter's actual byte/resource contract before claiming
  compatible preview behavior. These dependencies do not justify importing
  unrelated T3 product pages.
- Source-control and secret-provider packages actually required by session
  operations, without importing an account-management product or secret vault.

Do not use `bin.ts`, the full `server.ts` product composition or the downloader
as the delivered entrypoint. Build a session composition that binds the original
services to executor host policy, trusted process creation, state paths and
Nessie tool endpoints. `serverRuntimeStartup.ts` currently imports analytics and
cloud services: that proves composition work is necessary, not that session
reuse is infeasible. Add no network exporters, usage polling, quota checks,
pricing, update/download controllers, T3 Connect/Clerk service or managed tunnel.
Do not copy T3 web/mobile/desktop application trees into the executor.

Keep the complete MIT copyright/permission/disclaimer with the included source
and packaged notices; update `THIRD_PARTY_NOTICES.md` to this exact revision.
Keep [Nessie Computer licence](../../../executor/LICENSE) notices and third-party licences distinct. Pin the
resolved dependency graph, native assets and toolchain; audit SDK redistribution
and native modules (`node-pty`, SQLite/Effect platform bindings, provider SDKs,
optional browser/device/speech libraries). An upstream dependency range alone
does not identify the packaged binary. Every release manifest binds the engine,
Node, adapters, dependency payloads and patches by digest. Release-origin,
mutable module-path and home overrides cannot select executable code.

First-party adapters stay under the repository's 500-line code limit. The
foundation must explicitly establish how unchanged, attributed upstream source
is consumed under that rule: a pinned dependency or a narrowly reviewed vendor
classification. Do not split the 15k-line orchestration into arbitrary helper
files or quietly disable repository-wide lint to make reuse pass.

## One service, two client presentations

The executor engine is the only durable authority for session projections,
history, command receipts, queue/run state and provider references. Nessie's
existing executor catalog and session metadata index remain the product's
discovery surface. Extend their source mapping; do not build a parallel T3
computer directory or a cloud transcript authority. A refreshed index is not
proof of provider completion.

Nessie Dev and Admin continue rendering `ExecutorSessionWatch` at both existing
addresses. Its session facade uses the same pinned client runtime and gateway
as compatible T3 clients. Shared shell/thread reducers and history controllers
are reused; Nessie-specific components present the resulting state. Existing
non-T3 bounded viewers remain valid for their own sources. They must not become
another authority for an engine-owned session, including new managed sessions
created through the existing coding bridge.

The home is the existing Computers/Dev navigation family (`/dev`); doorways are
its global session list, each computer's Sessions tab, New task, parent/child
links, requests/alerts, and cold links. The existing Dev rollout is superuser-only.
Admission for ordinary entitled owners and the header/computer-to-Sessions door
must be delivered deliberately through the current navigation framework.
Do not route a coding task through the computer monitor to make it reachable.

Scope all reads by the selected UOA-backed team and actual session entitlement.
Computer-use/admin rights do not grant another person's private coding history.
Owner control, session read sharing, provider identity and ticket provenance
remain separate. [Protocol](protocol.md#authority-and-security) makes the current
legacy identity-reader repair a prerequisite.

## History import and future ownership are different deliveries

Initial import is observational. Preserve v2 and legacy history, archived and
older-settled threads, inherited fork prefixes, children, empty threads and
tombstones, with exact source provenance. A read-only installed-T3 API probe may
help validate compatibility; offline import uses a consistent local read/snapshot
and the reused legacy/projector code in a non-executing process. Never migrate
the live source database in place or copy its executable effect outbox.

Future executor-owned sessions use the bundled engine from creation. Continuing
an imported native session requires explicit admitted handoff, stopped-owner
proof and a successful provider-specific ownership acquisition. An idle-looking
T3 window, a native ID or an imported pending card is insufficient. Until then,
history is readable and control is unavailable with its reason. The migration
and handoff state machine is in [protocol](protocol.md#import-and-handoff).

## Open implementation gates

Both research waves are complete. No design dependency remains labelled as
waiting for a report. These proofs still gate coding or availability claims:

| Gate | Required result before dependent work proceeds |
| --- | --- |
| D01 Exact engine/source closure | Review/integrate T02 `6dbf5e39`, then qualify the combined manifest/source closure and session-only runtime. Higher/read extraction is source progress, not completed lifecycle. Include reached dependency patches/SDK sidecars and every admitted child path; obtain the pushed identity for the later reported history proof. |
| D02 Foundation contract/storage | Integrate reviewed T01 contracts/storage, refine source-root/conflict mapping before T04/T07, and co-build with T02/C05 under one source resolver/Effect root. The generated ledger's classified but unbound slots are not runtime capability delivery. |
| D03 Custody eligibility | Native launch/stop/inventory proof for the final child on each offered OS; protected credentials still refuse arbitrary coding/terminal execution. Immutable packaging alone does not authorize those operations. |
| D04 Import and handoff | Consistent read-only v2/legacy capture, no live-source writes, no executable import, provider-specific stopped-owner proof and stable replay/sequence cutover. |
| D05 UOA authority repair | C01 session authority is integrated. Verify C04's integrated vault-authority source and migration without duplicate UOA mirrors; C06 still owes legacy management-view metadata filtering. T13 separately implements authorized idempotent save/use. |
| D06 Root URL/client admission | Prefix-preserving URL layer, descriptor/config identity, tickets and public-URL DPoP proof pass against the existing T3 runtime. No unapproved DNS topology. |
| D07 Verification environment | V01 prepared PostgreSQL 16.15 with pgvector 0.8.7, pgcrypto and pg_trgm on Maxis, with authenticated vector and negative-auth/isolation checks. Each consuming revision must still migrate its separate API/worker targets before database checks; preparation is not product-test coverage. |
| D08 Delivered evidence | Real phone/desktop/native provider flows, signed installed artifact/revision, matching changed-state screenshots and exact-SHA server deployment. Source tests cannot discharge this gate. |

## Source evidence

Pinned source paths are evidence for this design, not a promise that installed
T3 0.1.7 implements the same build. Nessie paths refer to the baseline above.

| Evidence | Source |
| --- | --- |
| V2 types, commands and streams | [orchestrationV2.ts][t-v2], [Effect RPC group][t-rpc], [HTTP API][t-http] |
| Existing clients | [mobile runtime][t-mobile], [shared thread state][t-client], [shell state][t-shell], [mobile routes][t-stack] |
| Durability and projection | [EventSink][t-sink], [ProjectionStore][t-store], [ThreadStream][t-stream], [ownership lock][t-lock] |
| Runtime composition | [server.ts][t-server], [startup/recovery][t-startup], [provider source][t-providers] |
| Extraction ports | [runtime layers][t-layers], [ProviderHost service][t-host], [current live host][t-host-live] |
| Nessie authority and storage | [session access](../../../packages/executor-manage/src/executor-session-access.ts), [session actions](../../../packages/executor-manage/src/executor-session-actions.ts), [Prisma schema](../../../api/prisma/schema.prisma) |
| Product constraints | [Dev](../../standards/dev-section.md), [navigation](../../navigation/overview.md), [local state](../../standards/local-state.md), [custody](../../executor-protocol/managed-runtime-custody.md), [public extraction](../2026-11-05-executor-public-repository.md) |

[t-license]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/LICENSE
[t-v2]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/contracts/src/orchestrationV2.ts
[t-rpc]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/contracts/src/rpc.ts
[t-http]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/contracts/src/environmentHttp.ts
[t-mobile]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/mobile/src/connection/runtime.ts
[t-client]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/client-runtime/src/state/threads.ts
[t-shell]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/client-runtime/src/state/shell.ts
[t-stack]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/mobile/src/Stack.tsx
[t-sink]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/EventSink.ts
[t-store]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/ProjectionStore.ts
[t-stream]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/ThreadStream.ts
[t-lock]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/serverOwnership.ts
[t-server]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/server.ts
[t-startup]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/serverRuntimeStartup.ts
[t-providers]: https://github.com/pingdotgg/t3code/tree/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/provider
[t-layers]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/orchestration-v2/runtimeLayer.ts
[t-host]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/packages/provider-core/src/server/ProviderHost.ts
[t-host-live]: https://github.com/pingdotgg/t3code/blob/25bf84ab07f53f141c20239c63e383823a9d5ea0/apps/server/src/provider/ProviderHostLive.ts
