# What stays broken

## Verdict

Accepting every safety finding from the first adversarial review kept the proposal's contracts from leaking data or breaking wire clients, while quietly hollowing out the unifications its overview still promises. Implemented faithfully through Phase 7, the plan leaves Nessie with fourteen reference schemes instead of thirteen, four event vocabularies instead of three, five schemas or adapters per shared verb instead of four, six field vocabularies instead of five, eager card-refetch requests beside unchanged board invalidations, and fifty-plus files to add a kind across two releases. In a repository where single-sweep UI replacements finish in two days and incremental dual-path catalogues stall for months, Phases 1–7 build a permanent half-migration gated on domain owners who do not exist.

## Problem by problem

Every row from `overview.md` → `What is wrong today, with numbers` (`:42-57`), `What changes for whom` (`:193-203`), and `Measurements the work is held to` (`:228-238`), traced against Phases 0–7.

| Problem (`overview.md`) | What the plan does | Verdict | Why | What would have to be true for it to be fixed |
| --- | --- | --- | --- | --- |
| **No shared way to name a thing** (`What is wrong today`, `:44`) | Adds `EntityRef { kind, id, version? }` (`kernel.md:51-58`) while retaining alert columns, attachment arms, realtime scopes, receipts, `buildNessieResourcePath`, and per-kind composite IDs (`kernel.md:74-101`). | **RELOCATED** | Ten of fourteen rows in `kernel.md:88-101` keep their storage or contract and add translation to/from `EntityRef` (`api/prisma/schema.prisma:3662,11354,16927`; `packages/runtime/src/consumed-source-sink.ts:46-61`). | Retire competing wire/storage schemes rather than wrapping them, which authority and FK rules rightly forbid for alerts, receipts, and attachments. |
| **An id does not address a thing** (`What is wrong today`, `:45`) | Server `resolveEntities` resolves parent IDs onto cards; adds `useOpenEntity` beside `useOpenRoute` (`kernel.md:68-73`, `surfaces.md:74-84`). | **REDUCED** | Removes `nessie_link` parent-juggling (`packages/runtime/src/builtin-navigation-tools.ts:51-74`), but leaves `buildNessieResourcePath` (`packages/schemas/src/resource-links.ts:6-37`), 181 synchronous `…Path` builders, and cold `openEntity` waiting on `POST /api/entities/resolve`. | Routes themselves would have to accept parentless paths (or synchronous redirects) so client callers need no async pre-resolve round trip. |
| **Links go one way** (`What is wrong today`, `:46`) | Adds `TaskDocumentLink` inverse (P0), `entity_links` for content refs (P1), `comms_conversation_tickets` on contacts (P1), file `used in` (P7); defers asserted and cross-DB Table edges (`kernel.md:202,221`, `surfaces.md:271-280`). | **REDUCED** | Fixes `document → tickets` and `ticket → presenting messages`; company/deal→tickets crosses unconfirmed DeepCRM relations, Table backlinks are deferred, and file copies mint new `Attachment` UUIDs (`api/src/services/knowledge-attachment-save.ts:107-125`). | DeepCRM batch relation admission, a cross-DB Table outbox/tombstone protocol, and copy-lineage tracking across `FileService.copy`. |
| **Agents search worse than people** (`What is wrong today`, `:47`) | Routes agent `find`, `message_search`, and `ticket_search` through `searchEntities` with shared two-arm RRF and `simple` lexical config (`retrieval.md:124-156`, `phases.md:76-82`). | **FIXED** | Replaces agent English-only message SQL (`worker/src/run/pa-tools/agent-messages.ts:85-105`) and ticket substring search (`worker/src/run/pa-tools/ticket-search.ts:88`) with the human hybrid path. | Hold the P2 multilingual precision/recall gate without regressing English exact-term hits under `simple` stemming loss. |
| **Related things cost round trips** (`What is wrong today`, `:48`) | P3 adds descriptors-first `find`, `open`, `related` (`contextPack`), disables automatic packs by default, and omits un-admittable remote groups (`retrieval.md:88-90,213-221,250-296`). | **REDUCED** | Cuts metadata listing calls for warm large-window runs, but descriptors-first (`25–40` tokens, `retrieval.md:216`) still forces a follow-up `open` round trip whenever full bodies are needed, and 8k local runs keep `find` only (`:308-309`). | Preload `related` on all lanes and inline bounded body excerpts for top-ranked single-seed neighbours within budget. |
| **Memory is not about anything** (`What is wrong today`, `:49`) | P3 adds `aboutRefs: EntityRef[]` from structured conversation refs plus an "in play" keyed recall arm, pending a `remember.ninja` tranche (`retrieval.md:331-358`, `phases.md:263`). | **UNCHANGED** | Prose chat has no structured mention pills and `kernel.md:255` bans model-suggested links (`packages/memory/src/consolidation-candidates.ts:18-22`); every subject wake skips recall (`worker/src/run/execute/run-setup.ts:203-214`). | Allow verified entity resolution during post-run consolidation (with audience checks) and define bounded keyed recall for non-chat runs. |
| **Loading a tool is expensive** (`What is wrong today`, `:50`) | P3 adds `find`, `open`, `related` (~650–800 tokens) + 400-token map to the prefix where repaid; keeps writes behind `tool_catalog`; tests `act` in harness (`retrieval.md:285-309,391`, `actions-and-events.md:164-171`). | **REDUCED** | Avoids catalog loads for covered read-only turns on large windows, but taxes every opening prompt by ~1,050–1,200 tokens while leaving all ~430 write/domain builtins behind cache-voiding `tool_catalog` loads (`packages/runtime/src/tool-catalog-room.ts:11-25`). | Prove `act` (or object-scoped write bundles) on 4–8B models so write turns stop mutating the active tool array mid-run. |
| **A smaller prompt alone did not make replies faster** (`What is wrong today`, `:51`) | Spends ~1,050–1,200 extra prefix tokens plus tail packs to cut round trips, gated by P3 latency (`retrieval.md:301-309`, `phases.md:227-230`). | **UNCHANGED** | This row is an observation from `docs/testing/tool-routing-benchmark/base-prompt.md:7-27`, not a defect fixed by code; descriptors-first `related` followed by `open` keeps request count flat while growing prompt size. | Demonstrate lower median wall-clock time to visible reply in P3 on identical hardware and concurrency. |
| **One verb, several declarations** (`What is wrong today`, `:52`) | P4 shares command/parser, adds `defineAction`, keeps per-surface names, descriptions, limits, and legacy input/output parsers, and excludes 3 tool families (`actions-and-events.md:86-107,185-193`). | **RELOCATED** | Flagship `ticket.create` has incompatible surface contracts (`packages/runtime/src/builtin-ticket-tools.ts:104`, `api/src/mcp/tools/boards.ts:334-344`, `api/src/contracts/tasks-board.ts:36-61`), turning 4 schemas into `defineAction` + 4 surface/command adapters; only 34 tool families span builtin and MCP. | Version and deprecate divergent builtin/HTTP inputs instead of preserving per-surface wire shapes forever. |
| **Three event vocabularies** (`What is wrong today`, `:53`) | P5 adds `defineEvent` and maps realtime/audit entries only as each action migrates, with no backfill (`actions-and-events.md:218-248`). | **WORSE** | Creates a fourth event declaration layer alongside `INTERNAL_EVENTS` (3, `packages/schemas/src/internal-events.ts:32-36`), `WsEventMap` (44, `packages/schemas/src/realtime-ws-event-map.ts:13`), and `AuditActionSchema` (319, `packages/schemas/src/audit-actions.ts:5`), while ~270 non-tool audit actions never migrate. | Migrate one complete vocabulary (e.g. `WsEventMap` 45/44) to one source in a single sweep and delete the separate enum. |
| **Screens refetch instead of patch** (`What is wrong today`, `:54`) | P1/P5 add `entityKeys.card(kind,id,version,operation)` and a shell subscriber that calls `POST /api/entities/resolve` on content-free hints; lists stay facade-owned (`surfaces.md:172-208`). | **RELOCATED** | Content-free realtime (`docs/standards/ticket-activity.md:390-408`) forbids payload patching; the shell subscriber eagerly fires HTTP `resolve` for cached cards even on inactive tabs, while boards still refetch `BoardTaskRecord` (`admin/src/facades/agents/realtime.ts:216-248`). | Scope realtime card re-resolution strictly to mounted observers and separate comment/activity counters from full board-task refetches. |
| **"A team adds a field" is built six ways** (`What is wrong today`, `:55`) | P6 adds `PropertyType` read adapters over 5 unchanged stores, adds `reference` to ticket fields, and defers cross-DB Table references (`surfaces.md:240-280`). | **RELOCATED** | Storage, validation, and creation rules remain six separate mechanisms; `PropertyType` becomes a sixth type vocabulary plus five translation adapters, and Tables still lack reverse-indexed references. | Consolidate new custom structured data onto one engine instead of wrapping five stores in a sixth schema (`AGENTS.md:231`). |
| **Adding a kind is expensive and incomplete** (`What is wrong today`, `:56`) | Requires registry file, owner reader, search generator, link files, 7 admin + 41 web locales, rules test, eslint ratchet, and two-release deploy (`kernel.md:9-22,298-322`, `surfaces.md:310-315`). | **RELOCATED** | Rules tests prevent forgetting search/labels, but ~40 of Tables' ≥47–70 cross-cutting files (`432ff24487`) are routes, nav manifests, worker queues, and config untouched by the registry, while ontology adds 15+ files across two releases. | Generate route/MCP/navigation boilerplate or narrow the claim to "completeness gate" rather than "fewer files". |
| **Disclosure is stamped too early in places** (`What is wrong today`, `:57`) | P3 enforces inside-query admission before limits and stamps `ConsumedSourceSink` after selection, fixing `attachment_list` and thought recall (`retrieval.md:376-378`, `phases.md:102`). | **FIXED** | Directly repairs candidate over-stamping in `worker/src/run/pa-tools/attachments.ts:99-121` and `worker/src/run/execute/memory.ts:436-454`. | Ship those two surgical fixes directly without waiting for Phase 3. |
| **A person on a ticket** (`What changes for whom`, `:195`) | Adds `RelatedPanel` with customer, `Presented in`, `Mentioned in`, and `Agent work` (`retrieval.md:102-114`, `surfaces.md:63`). | **REDUCED** | `Presented in` and new structured mentions work (P1); conversation line already exists (`admin/src/components/features/projects/kanban/TaskDialog.tsx:392`), company/deal hop depends on DeepCRM (`retrieval.md:88-90`), and `Agent work` depends on deferred `entity_events` (`actions-and-events.md:270-283,327`). | Ship `Presented in` and read `AgentTicketWork` (`api/prisma/schema.prisma:6490`) directly instead of gating on `entity_events`. |
| **A person on a customer** (`What changes for whom`, `:196`) | Promises tickets, mail threads, documents, and table rows on `CrmRecordDetail` (`surfaces.md:65`). | **REDUCED** | Contact→conversation→ticket works only for a contact linked via `CommsContactRecordLink` (`api/prisma/schema.prisma:16927`), not company/deal records in DeepCRM; Table reverse edges are deferred (`surfaces.md:271-280`); mail/docs have no CRM FK. | Confirm DeepCRM person→company/deal rollup admission, build the Tables outbox contract, and define how mail/docs bind to CRM records. |
| **A person searching** (`What changes for whom`, `:197`) | Collapses 9 client hooks into `GET /api/search` and adds generators for comments, ticket fields, files, Nessie calendars, Tables, DeepCRM, mail (`retrieval.md:124-160`, `phases.md:68-90`). | **REDUCED** | Eliminates whole-list people/agent downloads (`admin/src/facades/search/hooks.ts:163-185`), but moves 9-way fan-out (now including remote DeepCRM, IMAP/Graph/Gmail, and per-team Tables DBs) behind one HTTP request and heuristic rank interleaving (`retrieval.md:138-145`). | Stream progressive per-source groups or enforce strict sub-budget timeouts so one slow mailbox or DeepCRM call cannot stall `/search` p95. |
| **An agent asked about ticket X** (`What changes for whom`, `:198`) | `related(ticket:X, purpose: dossier)` returns descriptors, snippets, and handles (`retrieval.md:319`). | **REDUCED** | Hits 1 call / 2 requests only when `related` is preloaded and 40-token cards + short passages suffice; reading full linked docs/files via `open` or running on 8k local windows (`find` only, `retrieval.md:308-309`) restores 3–4 requests. | Measure how often real ticket questions finish from snippets alone versus requiring `open` body reads. |
| **An agent asked what changed around a document** (`What changes for whom`, `:199`) | Exposes page version list + `TaskDocumentLink` inverse + `entityHistory` (`phases.md:25-33,139-143`). | **REDUCED** | Exposing `api/src/routes/knowledge-page-reads.ts:180` and linked tickets fixes the immediate blind spot, but cross-kind `changes` stitching over disparate owner journals lacks unified retention or causal edges (`actions-and-events.md:260-283`). | Ship an agent `kb_page_versions` + linked-tickets read directly; do not promise cross-kind audience completeness. |
| **An agent choosing a tool** (`What changes for whom`, `:200`) | Preloads `find`/`open`/`related` on large windows; lists object actions via `open(describe: true)` (`retrieval.md:285-299`, `actions-and-events.md:153-157`). | **RELOCATED** | During migration agents see overlapping generic and per-kind read tools (`retrieval.md:296`), and every write still requires `open(describe)` or `tool_catalog` → `load` → cache miss (`packages/runtime/src/tool-catalog.ts:210-223`). | Retire per-kind read tools across all window tiers or keep one read path, and solve write-schema cache invalidation. |
| **A team adding a field** (`What changes for whom`, `:201`) | Adds `reference` to ticket custom fields, indexes ticket field text, exposes scoped `describe` (`surfaces.md:264-308`, `phases.md:157-171`). | **REDUCED** | Fixes MCP inability to read/set ticket custom fields (`research/f-extensibility-links-search-ui.md:46,90-92`) and ticket field search, while leaving 6 field systems separate and Table references one-way (`surfaces.md:271-280`). | Deliver the Tables cross-DB reference contract and MCP parity on `TaskFieldDefinition` writes. |
| **A developer adding a kind** (`What changes for whom`, `:202`) | One registry entry + owner reader + rules test (`kernel.md:109-166,303-322`). | **RELOCATED** | Turns silent omissions (Tables missing from search) into compile/lint failures, while increasing total cross-cutting file count and requiring a two-release deploy split (`kernel.md:299`). | Auto-derive routes, facade keys, and navigation entries, or drop the file-count reduction promise. |
| **A developer adding a verb** (`What changes for whom`, `:203`) | `defineAction` + `bindAction` (`actions-and-events.md:30-60`). | **RELOCATED** | Works cleanly only for new verbs with identical builtin/MCP/HTTP semantics; most verbs are single-surface (`research/e-actions-tools-events.md:100-104`) or require per-surface adapters (`actions-and-events.md:92-107`). | Restrict shared declarations to the ~34 dual-surface families and share domain commands directly for the rest. |
| **Measure: Model requests (4, 2–3, 3 → 3, 2, 2–3)** (`Measurements`, `:230`) | P3 generic read tools and `contextPack` (`retrieval.md:313-321`). | **REDUCED** | Plausible on 64k+ windows for metadata-level answers; misses when full bodies (`open`), 8k `find`-only catalog loads (`retrieval.md:308-309`), or multi-step DeepCRM lookups intervene. | Benchmark with cold catalog state, realistic long documents, and 8k local lanes included in the headline average. |
| **Measure: Tool calls (5, 4–6, 3 → 2, 1, 1–2)** (`Measurements`, `:231`) | Bundles neighbor metadata into one `related` call (`retrieval.md:294,318-320`). | **REDUCED** | Reduces call count for 1-hop metadata summaries; body reads and un-admittable remote CRM groups revert to individual calls (`retrieval.md:88-90`). | Include body-requiring questions in the denominator so descriptor-only wins cannot game tool-call count. |
| **Measure: Ticket dialog requests (≥12 → ≤5)** (`Measurements`, `:232`) | Suggests embedding referenced cards in detail reads (`surfaces.md:210-214`), with no phase work scheduled in `phases.md`. | **UNCHANGED** | `admin/src/components/features/projects/kanban/TaskDialogMeta.tsx:91-100` calls `useTaskAssignees`, `useAgents`, `useTaskFields`, `useProjectBoards`, `useBoardTaskTypes`, and `useProjects` for editable option pickers (`TaskRecord` already has `assigneeName` at `:98`); adding `RelatedPanel` makes 12 reads **13**. | Refactor `TaskDialogMeta` pickers to fetch option lists lazily on dropdown open and schedule that work in a phase. |
| **Measure: Global search requests (9 → 1)** (`Measurements`, `:233`) | `useGlobalSearch` calls `GET /api/search` once (`surfaces.md:128`, `phases.md:79`). | **RELOCATED** | Browser request count drops 9 → 1; server fan-out across Postgres, per-team Tables DB, DeepCRM, and connected mail stays ≥9 and blocks first paint on the slowest non-timed-out source (`phases.md:89`). | Measure server query fan-out and time-to-first-result alongside browser HTTP count. |
| **Measure: Files to add a kind (≥47 → ≤10)** (`Measurements`, `:234`) | Claims registry derivation cuts cross-cutting touches to ≤10 (`overview.md:202,234`). | **UNCHANGED** | Recounting Tables (`432ff24487`; `research/f-extensibility-links-search-ui.md:558-574,683`) leaves ~40 infrastructure/route/nav-gate/worker files untouched and adds 15+ ontology/reader/locale/test files (≥55 total). | Drop the `≤ 10` target; it is arithmetically unreachable under Nessie's route, layer, and 7+41 locale gates. |
| **Measure: Files to add a verb (4 schemas → 1 + handler + tests + docs)** (`Measurements`, `:235`) | P4 `defineAction` (`actions-and-events.md:30-84`, `phases.md:114-133`). | **REDUCED** | Holds only for brand-new symmetric verbs; existing and asymmetric verbs keep surface descriptions, conditional scopes, and legacy input/output parsers (`actions-and-events.md:92-107,189-193`). | Count per-surface description/input/output adapters as declarations in the standing metric, not just raw object literals. |
| **Measure: Reference schemes (13+ → 1)** (`Measurements`, `:236`) | Adds `EntityRef` (`kernel.md:51-58,86-102`). | **WORSE** | Increases distinct schemes in code from 13+ to **14+**: `buildNessieResourcePath`, 30 `UserAlert` columns + `getAlertLink`, 7+17 `Attachment` FKs, 8 `ConsumedSourceSink` receipts, 8 realtime scopes, and per-kind composite ID strings all survive (`kernel.md:74-101`). | Change the target from `1` to "1 cross-domain content/tool reference alongside domain-specific storage keys". |
| **Measure: Unauthorized items returned (not measured → 0)** (`Measurements`, `:237`) | Owner-admitted projections inside candidate SQL + route-parity property test (`kernel.md:158-166`, `retrieval.md:73-84`). | **FIXED** | Enforces selected-team and per-hop admission before `LIMIT` with hidden-row invariance tests across registered ordinary reads (exceptional readers stay isolated per `kernel.md:166`). | Extend parity fixtures to mixed-version blue-green replicas and revocation mid-pagination (`phases.md:201-203`). |
| **Measure: Read-only catalog loads (not measured → 0)** (`Measurements`, `:238`) | Preloads `find`, `open`, `related` where window budget allows (`retrieval.md:285-309`). | **REDUCED** | Reaches 0 only on large-window models for registered kinds; 8,192-token local runs keep `find` only (`retrieval.md:308-309`), requiring catalog loads for `open`/`related`, as do unregistered/connector reads (DeepWater, browser, T3 sessions, finance). | Report catalog loads separately by model window tier (8k vs 128k) and across the full read benchmark, not only registered kinds. |

## Relocated problems

### 1. Thirteen reference schemes become fourteen, plus per-kind string parsers
`overview.md` → `What is wrong today, with numbers` (`:44`) and `Measurements the work is held to` (`:236`)
promise `13+ → 1` reference scheme. `kernel.md` → `The entity reference` (`:51-77`) and
`What each existing scheme becomes` (`:86-102`) concede the opposite:
- `buildNessieResourcePath` (`packages/schemas/src/resource-links.ts:6-37`) stays as the formatter (`kernel.md:88`).
- `UserAlert`'s 30 nullable FK columns (`api/prisma/schema.prisma:3662`) and `getAlertLink`'s 170-line chain
  (`admin/src/facades/alerts/hooks.ts:154-321`) stay because alerts open remedies and filtered views (`surfaces.md:88-95`).
- `ConsumedSourceSink`'s 8 versioned receipts (`packages/runtime/src/consumed-source-sink.ts:46-61`) keep their extra
  hash, grant, channel, and nested Finance fields (`kernel.md:93`).
- `Attachment`'s 7 outgoing owner columns (`api/prisma/schema.prisma:11368-11414`) and 17 incoming `*AttachmentId`
  columns (`research/a-domain-model.md:142-143`) stay (`kernel.md:96`).
- Realtime's 8 fan-out scopes (`packages/schemas/src/realtime-ws.ts:80-117`) stay (`kernel.md:100`).
- Multi-part identities — CRM `(provider, teamId, objectId, recordId)` (`admin/src/router-clients-routes.tsx:59-66`)
  and connected mail `(source, accountId, threadId)` (`admin/src/router.tsx:250`) — are stuffed into `EntityRef.id`
  via per-kind `encodeId`/`decodeId` grammars (`kernel.md:57,74-77`).

The end state violates `AGENTS.md:231` ("No patches on patches"): `EntityRef` becomes a fourteenth envelope,
composite schemas hide inside opaque strings, and every boundary grows translation shims.

### 2. Four verb declarations become five, and agent reads split into two families
`actions-and-events.md` → `One declaration` (`:30-69`) promises one declaration per verb, while
`What stays per surface` (`:92-110`) preserves each surface's wire name, old arguments, output shape,
model-tuned description, conditional scopes, and limits, generating definitions "only where its semantics
already match" (`:100-103`) and naming `table_*` (`api/src/mcp/tools/tables.ts:37-99`) as the realistic step (`:86-89`).

Test that rule on the plan's #1 target, `ticket.create` (`actions-and-events.md:31-54,177`):
1. HTTP `CreateTaskBodySchema` (`api/src/contracts/tasks-board.ts:36-61`) takes `iterationId`, `storyPoints`,
   `ownerUserId`, `attachmentIds`, nullable `dueDate`, optional `projectId`, and `parentTaskId`.
2. Builtin `ticket_create` (`packages/runtime/src/builtin-ticket-tools.ts:101-105`,
   `worker/src/run/pa-tools/tickets.ts:187-250`) infers omitted `projectId` from the run's channel (`:210`), takes
   `parentTicketId`, `assigneeUserId`, and `assigneeAgentId`, checks `assertProjectWriteDestination` (`:213`),
   names `ticket_board_read` in prose, and returns formatted text (`:250`).
3. MCP `nessie_task_create` (`api/src/mcp/tools/boards.ts:324-380`) requires `projectId` (`:339`), omits assignees,
   names `nessie_label_list` and `nessie_task_type_list` in prose (`:329-330`), and returns
   `{ task: projectTaskForViewer(...) }` (`:377`).

Adding `defineAction` (`project: ref('project')`, `parent: ref('ticket')`) while keeping those public wire contracts
produces **five** schemas/adapters where four existed. Across Nessie, only 34 two-word tool families exist on both
builtin (253 families) and MCP (175 families) (`research/e-actions-tools-events.md:100-104`), and 92 API-app
operations, DeepCRM projected tools, and retained import are excluded (`actions-and-events.md:104-107`). Counting
raw `*ToolDefinition` literals (`:185-187`) merely rewards factory wrappers (`api/src/mcp/tools/tables.ts:37`)
without preventing semantic drift. Meanwhile, `retrieval.md` → `The agent's three read tools` (`:285-297`) keeps
per-kind read builtins in `tool_catalog` beside `find`/`open`/`related`, creating two overlapping read families
while leaving all ~430 write builtins (~85,000 tokens, `research/e-actions-tools-events.md:340-345`) behind
cache-voiding catalog loads.

### 3. A fourth event vocabulary, and eager background HTTP resolves in place of lazy invalidations
`actions-and-events.md` → `Events` (`:197-248`) adds `defineEvent` and maps events only when an action migrates,
with no backfill (`:247-248`). Because ~270 of the 319 audit actions (`packages/schemas/src/audit-actions.ts:5-424`)
cover auth, billing, session, sync, and admin mutations with no agent/MCP tool, and non-tool producers (folder sync,
board-source sync) sit outside the wrapper (`actions-and-events.md:275-277`), `INTERNAL_EVENTS` (`packages/schemas/src/internal-events.ts:32-36`),
`WsEventMap` (`packages/schemas/src/realtime-ws-event-map.ts:13`), and `AuditActionSchema` all survive beside
`defineEvent` — four vocabularies instead of three.

On the client (`surfaces.md` → `The admin data layer`, `:170-208`), `docs/standards/ticket-activity.md:390-408`
forced realtime payloads back to content-free subject IDs (`review-response.md:29`). Instead of TanStack Query's
lazy `invalidateQueries` (which sends **zero** HTTP requests for unmounted queries), the proposed shell subscriber
collects cached card references and fires an active `POST /api/entities/resolve` (`surfaces.md:200-201`) from every
open tab holding that card. And because a 40-token `EntityCard` (`kernel.md:163`, `surfaces.md:32`) lacks
`columnId`, `position`, `commentCount`, `labels`, `fieldValues`, and epic progress (`BoardTaskRecordSchema`,
`packages/schemas/src/task-records.ts:92-96,130-142`), mounted boards still refetch `taskKeys.forProject`
(`admin/src/facades/agents/realtime.ts:216-248`).

### 4. Six field stores get a sixth type enum, and adding a kind still touches 50+ files
`surfaces.md` → `Team-defined structure` (`:228-262`) leaves all six custom-field stores unchanged and layers
`PropertyType` (`packages/ontology/src/property-types.ts`) plus five adapters over them (`:240-257`) — six type
vocabularies to keep in step instead of five.

Likewise, test `overview.md` → `Measurements` (`:234`, `≥47 → ≤10` cross-cutting files) on Tables (`432ff24487`,
`research/f-extensibility-links-search-ui.md:558-574,683`). Roughly 40 of Tables' ≥47–70 cross-cutting files are
untouched by an ontology entry: Fastify routes, `scripts/lint-navigation-surfaces.mjs:1` and `admin/src/router.tsx:314`,
`/api/auth/me` feature flags, secret rotation (`api/src/services/team-database-secret-rotation.ts:20`), worker
import/purge sweeps (`worker/src/control/team-data-purge-sweep.ts:10`), `packages/config`, test partition manifests
(`scripts/admin-components.mjs:1`, `scripts/worker-components.mjs:1`), and Finder/Spreadsheet doorways. The ontology
then adds kind IDs in `@nessie/schemas`, 13+ single-declaration files in `@nessie/ontology` (`kernel.md:20`),
reader/candidate/describe bindings in `@nessie/team-data` and `@nessie/ontology-read`, 7 admin locales
(`admin/src/i18n/locales/*`), 41 website doc locales (`web/src/i18n/locales/*`, `AGENTS.md:67,311`,
`surfaces.md:312-315`), and route-parity tests — **55+ files across two releases** (`kernel.md:299`).

### 5. Three main-Postgres slices do not shape a kernel for mail, CRM, files, calendars, or Tables
`phases.md` → `Phase 0` and `Phase 1` (`:23-66`) and `review-response.md` → `The one disagreement` (`:98-102`) invoke
`AGENTS.md:232` ("refactor before reuse") to argue the kernel is safely extracted from three slices:
`document → tickets` (`TaskDocumentLink`), `customer → tickets` (`comms_conversation_tickets`), and
`ticket → presenting messages` (`entity_links`). All three query join tables in the **main Postgres database**
(`api/prisma/schema.prisma:10530,16020`). None exercises:
- an isolated per-team Postgres database (`packages/team-data`, `docs/standards/team-tables.md:202-208`);
- a remote person-attributed store with no local rows (`api/src/mcp/tools/clients-crm.ts:34`, `docs/standards/deepcrm.md:9`);
- external per-account mailbox timeouts and cursors (`packages/team-admin/src/connected-mail-unified.ts:108-140`);
- one verb/noun backed by three stores (`NessieCalendar` vs Google vs Microsoft, `research/e-actions-tools-events.md:280`);
- copy-on-save `Attachment` rows with 6+17 single-owner arms (`packages/dashboard/src/services/attachment-access.ts:304-442`).

Even in prose, the rework already broke its own contract between `retrieval.md` and `surfaces.md`:
`retrieval.md` → `Related` (`:86-87`) dropped group counts (`No exact counts`), while `surfaces.md` → `EntityPeek`
(`:45`, "related groups as counts"), `RelatedPanel` (`:54,58`, "collapsed to a count and three rows... a count is
whether to look", citing Rule zero `AGENTS.md:44`), and `retrieval.md` → `Context packs` (`:220`, "per group, a count")
still require them.

### 6. "Each kind's owner" does not exist in practice
`kernel.md` → `Object type` (`:128-145,166,178`), `retrieval.md` → `Where a pack enters a run` (`:262,277`),
`actions-and-events.md` → `Migration order` and `Activity` (`:183,271-283`), `surfaces.md` → `References in fields`
(`:276`), and `phases.md` → `Phase 5` and `Open questions` (`:146,298`) delegate every hard policy decision to
"each kind's owner". In this repository, one person authored 23,230 of ~24,129 commits (478 of the last 500), no
`CODEOWNERS` file exists, features are built by ephemeral worktree agents (`AGENTS.md:96`), and the main "owning
package" `@nessie/team-admin` contains 865 files across tasks, boards, triggers, agents, store, contacts, mail,
calendars, and UOA billing. Gating capabilities on unnamed domain owners means either nobody writes the policy or an
ephemeral task agent invents one ad hoc to clear lint.

## Half-migrations

### The repository's base rate
Git history separates Nessie's finished consolidations from its stalled ones:

- **Finished:** `TabBar` (`0b569d75fe`, 2026-08-29, 18 files; `25de327b0f`, 2026-09-04, 12 files;
  `docs/standards/design-system.md:357-364`), `IdentityTile` (`6cc27be23f`, 2026-09-02, 21 files;
  `docs/done/2026-09-02-identity-avatars.md:3-11`), `SidebarMenu` (`4d13a35afb`..`5f6818d6c7`, 2026-09-28..29), and
  `useOpenRoute`/`useViewport` (`9f4db55774`, `81100ec3b8`, `dc78c4615c`; `eslint.config.js:268-298,367-375`;
  `admin/test/navigation-gates.test.ts:58,105`, down to 1 allowlisted file each). Every finished consolidation lived
  in one runtime (`admin/src`), deleted all competing code in a 1–2 day sweep (12–21 files), and enforced a
  zero-allowlist (or single-file) gate immediately.
- **Stalled:**
  - `INTERNAL_EVENTS` (`133da78250`, 2026-09-29): generalized catalogue + rules test
    (`packages/schemas/src/internal-events.ts:32-36`), leaving `OpenEventTriggerConfigSchema` open beside it
    (`docs/standards/internal-events.md:60`) and promising `clients.customer_message` next (`:32`). After 72 days it
    has **3** entries (`133da78250`, `713dca08f8`, `1e4e1fbae4`), `clients.customer_message` never moved, and one
    event cost 74 files (`1e4e1fbae4`).
  - `buildNessieResourcePath` (`3fa5fc1d74`, `6b1a02a9ed`, 2026-09-26; `packages/schemas/src/resource-links.ts:6-37`):
    untouched for 75 days at 16 kinds and 7 callers; skipped by Tables (`432ff24487`), beside 181 `…Path` builders.
  - `TOOL_CATEGORIES` (`docs/standards/tool-categories.md:25`): required TS field held, while its standard froze at
    "116 tools across sixteen categories" (now ~430 across 24, `packages/schemas/src/tool-categories.ts:19-364`) and
    MCP built an unmapped 17-section list (`api/src/mcp/tool-sections.ts:85-275`).
  - "Only shrinks" allowlists: horizontal-scaling (`f9781a5fc8`, 2026-09-05) moved 20 → **17** in 96 days and took
    new entries (`fcda9afeec`, `eslint.config.js:585,597-615`); egress (`d930bb173a`, 2026-09-03) moved 44 → **42**
    (+`:537`) in 98 days with new entries (`bd135c658e`, `768e7953cc`, `bb3e9f782e`, `7cc1937903`,
    `eslint.config.js:433,455-496`); `max-lines` (`67d44e03d3`, 2026-09-17) moved 21 → **16** and added an exemption
    (`e4b6a838a6`, `eslint.config.js:670,692-719`); `admin/test/icon-library.test.ts:21-61` (`4d13a35afb`) still
    exempts **34** files and leaves `components/features/` unenforced (`docs/standards/design-system.md:214-215`);
    `scripts/lint-layers.mjs:30-52` still exempts **22** files; `FormFieldError`
    (`docs/plans/2026-09-01-content-design-system/overview.md:78`) is in 17 of 3,898 admin files after 100 days.
  - UOA identity and team-boundary debt (`docs/plans/2026-10-13-uoa-identity-authority-debt.md:6-28,211`,
    `docs/standards/team-model.md:9-16,266-275,799-803`): months later, `User` profile mirrors, durable membership
    projections, inverted `Team.projectId`, and a dozen un-scoped areas remain.

### Which dual paths in this plan become permanent

| Dual path introduced by the plan | End condition stated | Base-rate forecast |
| --- | --- | --- |
| `BacklinksPanel` vs `RelatedPanel` on 3 placements (`phases.md` → `Phase 1`, `:57`) | Deleted in Phase 1 PR | **Finishes** (bounded 3-file swap, matching `TabBar`). |
| 9-call client search merge vs `GET /api/search` (`phases.md` → `Phase 2`, `:79,84`) | Deleted in Phase 2 PR | **Finishes for `/search`**, stalls across 36 pickers and 33 section search boxes (`research/f-extensibility-links-search-ui.md:248-249`, `surfaces.md:136-140`). |
| 181 `…Path` builders + `useOpenRoute` vs `useOpenEntity` (`surfaces.md` → `Open by reference`, `:74-84`) | "Over time" (`:82`) | **Never finishes** (matches `buildNessieResourcePath`: callers with parent IDs/tab params will not pay an async `resolve` call or give up `prewarm.ts`). |
| Per-kind read builtins vs `find`/`open`/`related` (`retrieval.md` → `The agent's three read tools`, `:296`) | Small-model parity gate | **Permanent split**: `retrieval.md:308-309` keeps `find` only on 8,192-token local models, so per-kind read builtins cannot be deleted. |
| Hand-written tool definitions vs `defineAction` (`actions-and-events.md` → `Migration order`, `:185-193`) | Shrinking literal-count lint | **Never finishes**: ~90% of tools are single-surface or excluded (`:104-107`), and legacy wire arguments/grants must parse forever. |
| 24–36 realtime files vs shell card subscriber (`surfaces.md` → `Proposed`, `:198-208`) | "As each area migrates" | **Stalls halfway**: thread streams, calls, executor leases, presence, and `BoardTaskRecord` boards cannot patch from 40-token cards. |
| Owner journals vs `entity_events` (`actions-and-events.md` → `Activity`, `:259-293`) | Per-family occurrence + erasure policy | **Stalls at 0–2 families** (matches `INTERNAL_EVENTS`; `:293` notes it "replaces no owner journal"). |
| `getAlertLink` vs optional alert `EntityRef` (`surfaces.md` → `Open by reference`, `:88-95`) | Coexistence by design | **Permanent dual path**: two destination mechanisms on `UserAlert` that can drift. |

## Deferred promises

1. **"Everything about a customer"** (`overview.md` → `What changes for whom`, `:196`; `retrieval.md` →
   `The three questions`, `:318`; `surfaces.md` → `RelatedPanel`, `:65`): "Customer" is barred as a kind
   (`kernel.md:275`), and Nessie stores no CRM values (`docs/standards/clients-crm-records.md:416`).
   `CommsContactRecordLink` (`api/prisma/schema.prisma:16927`) links a local `CommsContact` to one CRM record
   (typically a person). On a **company** or **deal** ("Acme deal"), person↔company and company↔deal edges live inside
   DeepCRM (`admin/src/components/features/comms/crm-records/CrmRecordDetail.tsx:29-32`), where query-time admission
   is unconfirmed and un-admittable groups are omitted (`retrieval.md:88-90`, `phases.md:264`). Cross-DB Table rows
   have no reverse index (`surfaces.md:271-280`), asserted links were cut (`kernel.md:202`), and mail/documents hold
   no CRM foreign key.
2. **"What changed around this and who needs to know"** (`overview.md` → `What is wrong today`, `:48`, and
   `What changes for whom`, `:199`; `retrieval.md` → `The three questions`, `:320`): With `entity_events` deferred
   (`actions-and-events.md:252-283`), `entityHistory` reads separate owner journals (`TaskEvent`,
   `KnowledgeChangeJournal`, DeepCRM) without shared retention or cross-kind causal edges. Without asserted links or
   unified watches, "who needs to know" reduces to version authors, commenters, and linked-ticket assignees.
3. **"A person's open work"** (`overview.md` → `Decisions`, `:268`; `kernel.md` → `Interfaces and roles`, `:263`;
   `surfaces.md` → `A person has a page`, `:116`): `kernel.md:263` justifies `assignable` across `ticket`,
   `checklist step`, `customer conversation`, and `follow-up`. In `api/prisma/schema.prisma:8093-8108`,
   `TaskChecklistStep` **has no assignee column**, and `follow-up` (`api/src/routes/comms/client-tasks.ts:1-16`,
   `research/f-extensibility-links-search-ui.md:490`) is a remote DeepCRM record — leaving only two local kinds
   (`Task` at `schema.prisma:7965`, `CommsConversation` at `:15961`) and failing `kernel.md:271`'s three-kind rule.
4. **"Where is this file used"** (`overview.md` → `What is wrong today`, `:46`; `kernel.md` → `Interfaces`, `:265`;
   `surfaces.md` → `RelatedPanel`, `:69`; `phases.md` → `Phase 7`, `:175,182`): Saving a chat file to Docs calls
   `fileService.copy`, minting a new `Attachment` UUID (`api/src/services/knowledge-attachment-save.ts:107-129`;
   `AGENTS.md:863-864`). Each `Attachment` row uses one owner arm
   (`packages/dashboard/src/services/attachment-access.ts:355-430`), and `packages/db/src/attachment-ownership.ts:3-11`
   lists only 6 columns (omitting `knowledgePageId` and 17 incoming `*AttachmentId` columns,
   `research/a-domain-model.md:142-143,467`). One `Attachment` ID resolves only to the single owner the user already
   opened `AttachmentViewer` from.
5. **"Memory is about something" and "Agent work / precedent"** (`overview.md` → `What is wrong today`, `:49`;
   `retrieval.md` → `Memory`, `:331-358`; `actions-and-events.md` → `Decision records`, `:310-337`): Consolidation
   reads a plain-text `{ content, id, role }` tail excluding disclosure-based messages
   (`packages/memory/src/consolidation-candidates.ts:18-22`, `packages/memory/src/consolidate.ts:228-247`), and
   `kernel.md:255` bans model-suggested links, so prose chat yields zero `aboutRefs`. Every subject wake skips recall
   (`worker/src/run/execute/run-setup.ts:203-214`), `remember.ninja` is another repository (`phases.md:263`), and
   decision records depend on deferred `entity_events` (`actions-and-events.md:270-283,327`).

## New permanent costs

1. **Unscheduled `api/src` reader extraction and the 5 GiB TypeScript heap wall** (`kernel.md` → `Where it lives`,
   `:9-15`): Wave-1 readers for messages (`api/src/services/message-read-access.ts:28`,
   `api/src/services/message-search.ts:127`), channels (`api/src/services/channel-viewer-access.ts:39`), people
   (`api/src/services/users.ts:156`, `api/src/routes/people.ts:84`), CRM (`api/src/mcp/tools/clients-crm.ts:34`), and
   finance (`api/src/services/finance-cash/service.ts:111`) live in `api/src/`. Because `api/package.json:352` imports
   `@nessie/worker`, neither `@nessie/ontology-read` nor `@nessie/worker` can import `api/src/`. Extracting them all
   into packages and importing every domain package into `@nessie/ontology-read` creates a super-package uniting
   `@nessie/db` and every domain type graph, threatening the 5 GiB compiler heap cap
   (`docs/standards/build-and-release.md:408-460`) and `api/test/build-declaration-boundary.test.ts` (`:443`).
   Mutating the registry via `registerObjectReader` (`kernel.md:136`) instead violates the horizontal-scaling
   module-state rule (`eslint.config.js:581-623`) and silently omits kinds when a side-effect import is missed.
2. **Admin layer violations and async routing friction** (`surfaces.md` → `Three primitives`, `:29-56`, and
   `Open by reference`, `:74-84`): `scripts/lint-admin-layers.mjs:27-32` forbids `components/primitives` from
   importing `facades`, `navigation`, or `components/overlays`, and forbids `navigation` (`useOpenEntity`,
   `phases.md:52`) from importing `facades` (`docs/standards/admin/architecture.md:26-31`). Cold `useOpenEntity` also
   replaces synchronous transitions and `admin/src/navigation/prewarm.ts:1-50` with an async `resolve` waterfall.
3. **Registry tax that incentivizes routing around it** (`kernel.md` → `The rules test`, `:303-322`;
   `surfaces.md` → `Translations and documentation`, `:310-315`): Gating `pnpm lint` on non-empty `home`/`doorways`
   strings (`kernel.md:123-124`, a syntactic shadow of Rule zero `AGENTS.md:26-30`), 7 admin + 41 website locales,
   route-parity matrix tests, two-release rollouts (`kernel.md:299`), and an ESLint kind-literal ban pushes developers
   to classify new models as unregistered "support rows" (`kernel.md:180-182`, `AGENTS.md:234`).
4. **Standing live-model evaluation matrix** (`phases.md` → `Measurements`, `:198-222`): Keeping 13 suites × 6 arms ×
   2 live model classes green contradicts `AGENTS.md:274` (evaluations are request-only, never a release checklist).

## Tripwires and stop criteria

| Phase (`phases.md`) | Observable sign the problem is being relocated, not fixed | Hard stop / kill criterion |
| --- | --- | --- |
| **P0 — Baseline & first slice** (`:23-40`) | `task-document-links.ts` duplicates visibility checks instead of reusing `readablePage` + `boardCanRead` (`packages/team-admin/src/task-document-links.ts:51-81`). | Stop if hidden-row fixtures alter order/`more`, or if baseline suites cannot run reproducibly on identical corpora. |
| **P1 — Two slices & kernel** (`:42-66`) | `CrmRecordDetail` shows tickets for contacts but not companies/deals; `RelatedPanel` lacks the counts `surfaces.md:45,54,58` promised; `api/src` readers are copied instead of shared. | **Kill the generic kernel** if one reader contract (`cards`/`relatedEntities`) cannot serve `ticket`, remote `crm_record` (company + contact), and `message` with zero `api/src` duplication and <5 GiB `tsc` heap. |
| **P2 — One search** (`:68-90`) | `GET /api/search` p95 tracks DeepCRM or mailbox timeouts, or pickers keep calling per-kind routes for operation eligibility (`surfaces.md:136-140`). | **Kill cross-kind server fusion** for `/search` if p95 exceeds today's slowest local arm or >3 of 36 pickers keep bespoke search routes; retain shared hybrid search for agent builtins. |
| **P3 — Agent reads, packs, memory** (`:92-112`) | Models call `related` then `open` for the same total requests at higher token cost; 8k lane keeps `find` only (`retrieval.md:308-309`) so per-kind reads stay forever; prose chats yield `<10%` `aboutRefs`. | **Kill `find`/`open`/`related` preloading and `contextPack`** unless median reply latency and total model requests beat today's tools + P2 hybrid search on frontier and 4–8B models; **kill `aboutRefs`** without a deployed `remember.ninja` tranche. |
| **P4 — Shared commands per verb** (`:114-133`) | `ticket.create` requires `defineAction` + per-surface input/output/prose adapters (`actions-and-events.md:98-103`), growing 4 schemas to 5 while factories game the literal count. | **Kill `defineAction` codegen** if <75% of Area 1 (Tickets) verbs delete their per-surface input schemas and descriptions outright; keep shared `@nessie/team-admin` command functions only. |
| **P5 — History & events** (`:135-155`) | `defineEvent` coexists with `INTERNAL_EVENTS`, `WsEventMap`, and `AuditActionSchema`; background tabs fire `POST /api/entities/resolve` on team events while boards still refetch `taskKeys.forProject`. | **Kill `defineEvent` and `entity_events`** unless all 45 `WsEventMap` events collapse into one registry in one phase and HTTP requests per realtime event drop below today's mounted-query refetches. |
| **P6 — Team-defined structure** (`:157-172`) | Five `PropertyType` adapters ship while Tables cross-DB edges remain deferred (`surfaces.md:271-280`), leaving six field systems and one-way Table references. | **Stop P6 after ticket `reference` fields + MCP `ticket_fields_read` + ticket field search**; cut `PropertyType` adapters over forms, dashboards, and Tables until Tables ships a cross-DB tombstone protocol. |
| **P7 — Additive refs** (`:174-186`) | `UserAlert` carries `getAlertLink` plus `ref` with <30% of kinds using `ref`; file `used in` returns ≤1 item because `FileService.copy` mints new `Attachment` rows. | **Kill P7 alert refs and file `used in`** unless `FileService.copy` persists copy lineage first and `Favorite` widening has demonstrated user demand. |

## Changes I would make to the plan

1. **Ship the surgical fixes without `@nessie/ontology` or `@nessie/ontology-read`.** Ship P0 (`document → tickets` in `packages/team-admin/src/task-document-links.ts:83` + `BacklinksPanel.tsx:31`), P1's `entity_links` strictly for structured content references (`message.presents` and extended mentions), P2's search repairs (agent `message_search`/`ticket_search` on hybrid RRF, embedding outside the SQL transaction in `packages/memory/src/search.ts:354`, bounded KB version hydration, deduplicated `getSpace`), P3's two sink-stamping fixes (`worker/src/run/pa-tools/attachments.ts:99-121`, `worker/src/run/execute/memory.ts:436-454`), and P6's ticket custom-field search + MCP parity (`AGENTS.md:234`).
2. **Prove heterogeneity before extracting a kernel.** Test one local model (`ticket`), one remote person-attributed projection (`crm_record` for a *company*), and one cross-DB record (`table_row`) before freezing `cards`/`relatedEntities`. Reconcile `retrieval.md:86` (no counts) with `surfaces.md:45,54,58` (counts drive the UI), and place data-aware entity UI in `admin/src/components/shared/` to obey `scripts/lint-admin-layers.mjs:31-45`.
3. **Share domain commands directly; drop `defineAction` codegen, `defineEvent`, and `PropertyType` adapters.** Unify the ~34 dual-surface verb families on shared `@nessie/team-admin` commands while keeping explicit surface schemas where wire contracts differ. Fix `TaskDialog`'s 12 reads by lazy-loading option lists in `admin/src/components/features/projects/kanban/TaskDialogMeta.tsx:91-100`. Fix the 45/44 `realtime-ws.ts` vs `WsEventMap` mismatch directly in `@nessie/schemas`.
4. **Eliminate "with its owner" placeholders and correct `overview.md`'s targets.** Either specify `entity_events`, automatic packs, cross-DB Table backlinks, DeepCRM admission, and `remember.ninja` anchors now, or remove `13+ → 1`, `≥47 → ≤10`, `≥12 → ≤5`, customer rollups, and file `used in` from `overview.md`.

## What it does fix

- **Document-to-ticket backlinks and page version lists:** Reversing `TaskDocumentLink` inside `packages/team-admin/src/task-document-links.ts:64-98` (using the `pageId` index at `api/prisma/schema.prisma:10540`) and exposing `api/src/routes/knowledge-page-reads.ts:180` to agents closes two genuine Rule-zero gaps.
- **Exact reverse index for chat-presented tickets and structured mentions:** Same-transaction `entity_links` projection with `(source_kind, source_id, link_type, to_kind, to_id)` uniqueness and source-lifecycle deletion (`kernel.md:215-256`) answers "Presented in" and "Mentioned in" deterministically.
- **Agent search parity and four concrete retrieval/disclosure bugs:** Moving agent message and ticket search onto hybrid RRF (`worker/src/run/pa-tools/agent-messages.ts:85`, `worker/src/run/pa-tools/ticket-search.ts:88`), lifting query embedding out of the DB transaction (`packages/memory/src/search.ts:354`), bounding KB version hydration and `getSpace` calls (`packages/knowledge/src/native-search-hybrid.ts:258-280`, `worker/src/run/pa-tools/knowledge.ts:159-196`), and stamping `ConsumedSourceSink` after selection (`worker/src/run/pa-tools/attachments.ts:99-121`, `worker/src/run/execute/memory.ts:436-454`) fix real defects.
- **Ticket custom-field visibility:** Indexing `Task.fieldValues` text (`packages/team-admin/src/project-task-hybrid-search.ts:68-71`) and exposing project-scoped field definitions to MCP (`surfaces.md:296-308`) closes a verified PA/MCP gap (`research/f-extensibility-links-search-ui.md:46,90-92`).
- **Admit-before-limit query discipline:** Enforcing selected-team and per-hop admission inside candidate SQL before ordering or `LIMIT`, checked by hidden-row invariance and route-parity tests (`kernel.md:158-166`, `retrieval.md:73-84`), prevents graph-expansion leaks.

## Not covered

- **UNCONFIRMED — Live model round trips, prompt-window pressure, and cross-kind ranking quality:** Actual request counts, 8,192-token truncation/continuation behavior, `act` malformation rates on 4–8B models, and cross-kind RRF interleaving quality were not measured (no build, database, or model run was executed; confirm with the P0/P3 evaluation harness on identical authorized corpora).
- **UNCONFIRMED — DeepCRM upstream admission and batching:** Whether DeepCRM's MCP/API surface can admit inside its own search/relation queries, batch person-scoped reads, or roll up tickets across contact→company/deal edges without leaking hidden records (`phases.md:264,303`; confirm against the `DeepCRM` repository and deployed service).
- **UNCONFIRMED — `remember.ninja` anchor protocol:** Whether `remember.ninja` supports version-bound `aboutRefs` metadata and forget-cascade deletion without resurrection (`phases.md:263`; confirm against the `remember.ninja` codebase and `test:remember-protocol`).
- **UNCONFIRMED — Runtime browser network waterfalls and TypeScript compiler heap:** Exact `TaskDialog` open requests, per-tab `POST /api/entities/resolve` traffic under team WebSocket load, and `tsc --extendedDiagnostics` heap usage of an aggregated `@nessie/ontology-read` package (confirm via headless Playwright network traces and `tsc --extendedDiagnostics` on a built worktree).
