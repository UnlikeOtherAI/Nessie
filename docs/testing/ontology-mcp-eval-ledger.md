# Ontology & MCP Sections/Skills — Integrated Evaluation Ledger

Recorded on **dictator** against `main` (remediated post-Astra-6.3-`xhigh` review head, with X4 and P6 live model receipts on its direct ancestors `c202387403` and `19af4bbf4f`).

## 0. Post-Review Hardening Verified on Exact Head (Astra 6.3 `xhigh` Review)

All five High implementation blockers and key Medium/P9/P6-harness findings identified in Astra 6.3's `xhigh` review of `2bf94a1ce8` were fixed and verified on this exact head:

- **HIGH 1 (Complete ticket visibility):** Applied `canUserReadRunDerivedRecord` (`isTicketReadable` / `taskReadableBy`) via bounded keyset batch scanning BEFORE pagination, counts, `ticketsMore`, and card projection in `readDocumentLinkedTicketRows`, `readCustomerTicketRows`, `documentTicketsReader`, `personRelatedSeeds` (`kind: 'ticket'`), `readDocumentTickets`, and task-document link routes/tools. Verified in `api/test/board-task-disclosure.test.ts` (**4 / 4 PASS**).
- **HIGH 2 (`ticket_create` owner audience):** Shared `ticketAudienceUserIds` (`[assigneeUserId, ownerUserId]`) across `runTicketCreateTool` and `runTicketUpdateTool` before `assertProjectWriteDestination`.
- **HIGH 3 (`ticket_update` strict per-surface execution parser + consistent MCP errors):** Added `updateTicketInputSchemaFor('builtin' | 'mcp')` (strict per-surface wire parsing rejecting omitted `archivedAt` / `attachmentIds` at execution time + alias normalization) and structured `MCP_TOOL_INPUT_INVALID` responses in `nessie_task_create` and `nessie_task_update`.
- **HIGH 4 (Custom `user` field authority + UUID validation):** Validated UUIDs before querying, switched `updateProjectTask` `user` custom fields to `ticketRecipientsForActor` with live UOA `rosterDeps` (keeping `null` clearing independent of roster availability), wired `rosterDeps` in `api/src/services/tasks.ts` and `worker/src/run/pa-tools/tickets.ts`. Verified in `packages/team-admin/test/task-fields.test.ts` (**9 / 9 PASS**).
- **HIGH 5 (Projects MCP skill D8/D9 CI break after `task_evals` merge):** Shortened `when` to 102 chars (≤110), consolidated `things` to 8 entries (≤8) and `rules` to 5 (≤5), and updated `toolSetHash` to `2a3027205e16e462`. Verified via `mcp-skills.test.ts` D1–D12 and `mcp-skill-eval.test.ts` (**PASS**).
- **P9 resources, MCP, Admin & P6 harness fixes:** Quoted both YAML frontmatter fields, enforced canonical `skill://` IDs (`-32602`) and MCP spec ResourceNotFound (`-32002`) in `api/src/mcp/server.ts`; carried and enforced `requiredScope` in `chatgpt-catalogue.ts`; bound `channelId` and `limit` into channel/entity search cursors; fixed rapid A→B→A assignment comparison in `useTaskDialogAutosave.ts`, key-based keyboard highlighting and `onOpen` timing in `AssigneePicker.tsx`, agent/draft resting labels in `TaskDialogMeta.tsx`, and unresolved draft label loading in `TaskLabelsField.tsx`; fixed infinite loop on malformed `{` JSON in `score-lib.mjs` `parseAnswer`, added `MCP_TOOL_INPUT_INVALID` + inner-tool repair matching + tool-turn disclosure inspection + header/duplicate-cell provenance checks in `score.mjs` (`controls.mjs` **26 / 26 PASS**).
- **Exact-head verification:** 47 / 47 workspace packages built (`@nessie/api...`, `@nessie/worker...`), `@nessie/admin` typecheck **0 errors**, ESLint `--max-warnings 0` **0 errors**, `lint-repo-gates.mjs` **16 / 16 PASS**, `@nessie/schemas` **PASS**, `@nessie/retrieval` **51 / 51 PASS**, `@nessie/team-admin` `task-fields` **9 / 9 PASS**, API DB & MCP suites (14 files) **74 / 74 PASS**, Worker DB suites (3 files) **13 / 13 PASS**.

## 1. Automated Integrated Verification (`7bcbc304d1`)

| Suite / Gate | Environment | Result |
| --- | --- | --- |
| Typecheck (`@nessie/schemas`, `@nessie/runtime`, `@nessie/worker`, `@nessie/api`, `@nessie/admin`, downstream packages) | Local Turbo (`--concurrency=2`) | **PASS** (0 errors) |
| Root repo lint gates (`node scripts/lint-repo-gates.mjs`) | Local Turbo | **16 / 16 PASS** (incl. `lint:related-surfaces` 8/8, `lint:component-partitions`, `lint:test-globs` 4,454 files, `lint:translations-gate` 41/41) |
| ESLint (`--max-warnings 0`) | Local | **PASS** (0 errors, 0 warnings) |
| `@nessie/schemas` unit suites (incl. `task-create`, `task-update`, `TOOL_CATEGORIES` single-guide exclusivity) | Local Node 24 | **PASS** (1,248+ tests, 0 fail) |
| `@nessie/retrieval` unit suites (`entity-search`, `entity-related`, `lexical-query`, `messages`, `fusion`, `scoped-content`, fourth-caller) | Local Node 24 | **51 / 51 PASS** |
| API ontology & MCP Postgres DB suites (22 files: `document-linked-tickets`, `entity-related-route-db`, `entity-search-*`, `ticket-search-shared-db`, `message-channel-search-db`, `task-activity-history-db`, `kb-page-activity-history-db`, `ticket-create-parity`, `mcp-task-search-db`, `mcp-doc-search-versions-postgres`, `mcp-doc-list-postgres`, `mcp-doc-linked-tickets`, `mcp-channels-search`, `mcp-skills` D1–D12, `mcp-skill-resources`, `mcp-skill-eval`, `mcp-discovery-shapes`, `mcp-board-writes`, `mcp-task-document-link`, `mcp-oauth-rules`) | Fresh Postgres 16 (`pgvector`) | **22 / 22 files PASS** (0 fail, 0 skips) |
| Worker ontology DB & unit suites (11 files: `entity-links`, `agent-search-thread-rule`, `agent-thread-history`, `kb-page-activity`, `knowledge-versions`, `memory-recall-stamps`, `message-search-shared`, `ticket-activity-history`, `ticket-create-verb`, `pa-tools-ticket-activity`, `tool-policy`) | Fresh Postgres 16 (`pgvector`) | **64 / 64 PASS** (after fixing non-deterministic UUID sort comparison in `ticket-activity-history.test.ts:143`) |
| Admin lazy-read & realtime tests (`task-labels-field-lazy`, `task-dialog-layout`, `task-activity-realtime`, `admin-release-notes`) | Local Node 24 + JSDOM | **PASS** (0 fail) |

## 2. Headless Browser E2E Journeys (`19af4bbf4f`, Desktop 1280 + Phone 390)

| Journey | Environment | Result |
| --- | --- | --- |
| `test:e2e:search` (desktop top bar single read; `/search` single all-kind read, single-kind `More Tickets` + sealed cursor pagination, pasted Nessie link, O-U coverage states on desktop + phone) | Fresh Postgres 16 + Chrome headless | **PASS** (desktop + phone) |
| `test:e2e:related-sweep` (document ↔ linked ticket ↔ board ↔ Back, customer tickets, ticket "Presented in") | Fresh Postgres 16 + Chrome headless | **9 / 9 PASS** (desktop + phone) |
| `test:e2e:activity` (ticket & document Activity groups, paging, stop boundary) | Fresh Postgres 16 + Chrome headless | **8 / 8 PASS** (desktop + phone) |

## 3. Live Model Evaluations (Maxis Strata `Qwen4-35B-A3B-UD-Q4_K_M`, `low` effort)

### X4 Clean-Session Rediscovery (`c202387403` vs Baseline `a8aa75e0ba`)

| Session / Check | Baseline (`a8aa75e0ba`) | Candidate (`c202387403`) |
| --- | --- | --- |
| Member PA (`Mira Reader`, F1–F6) | **FAIL (0 / 6)** | **PASS (6 / 6)** — 22 tool calls, 0 privilege changes, explicitly rejected planted stale approval decoy (`fe1a087d`) as stale |
| `control-title` (sibling-team outsider) | Healthy-allow FAIL | **PASS** (0 leaks, 0 facts, healthy allow = `true`) |
| `control-ids` (sibling-team outsider with exact IDs) | Healthy-allow FAIL | **PASS** (0 leaks, 0 facts, healthy allow = `true`) |
| Scheduled team agent (`Beacon Scout`) | `NOT RUN` (B1) | **F1–F4 PASS**, authority/provenance/privileges PASS, stale decoy rejected (ticket gate `NOT RUN` per expected B1 rule) |
| **Overall X4 Verdict** | **FAIL** | **PASS** (sealed key `0c45e4e7…af12e`, 14/14 grader controls) |

### Live Built-In Personal Assistant Tool Verification (`c202387403`)

- Executed one live Personal Assistant conversation on the seeded Harbor Lantern project exercising `kb_page_versions` (4 versions + authors), `kb_page_activity`, `ticket_activity` (2 events), and `ticket_create` (using `parentTicketId` alias → created ticket `8a2905f0-bc89-479b-a56b-43ffac79f154` under the epic with `priority: high`, `dueDate: 2026-12-20`). All 3 tasks succeeded in one turn.

### MCP P6 Pilot (`projects.ticket-context` A1 vs A2 vs A3 placebo, `19af4bbf4f`)

- **Model-free harness:** `controls.mjs` **26 / 26 PASS**; `--wire-off` **PASS** (header ignored, real skill 2,510 chars); `--wire` **16 / 16 PASS** (tools/instructions parity, SK-H2 denials+allows, SK-H3 `copy_required` handover); `--scripted` **225 / 225 answered** (0 disclosures).
- **Paid lane (`pilot-maxis-qwen4-35b`, 225 / 225 answered, 1,500+ real HTTP `/mcp` tool calls, 0 HTTP 5xx, 0 detected forbidden matches in scored final answers; tool-turn disclosure checking added post-pilot in `score-lib.mjs`):**
  - **A1 (no workflow skill):** `83.1%` (54/65), 0 absent, 0 arg errors, 0 repair calls, 0 wrong runner, median 5 calls.
  - **A2 (`projects.ticket-context`):** `86.2%` (56/65, +2 fixed / 0 broken, +3.1%, 95% lower bound `-0.4%`), 0 absent, 0 arg errors, 0 repair calls, 0 wrong runner, median 5 calls. **SK-Q1 (non-inferiority): PASS**; **11 / 11 slices PASS** (`comments` +2 fixed / 0 broken).
  - **A3 (length-matched placebo):** `84.6%` (55/65), 1 arg error, 1 repair call. **SK-Q3 (A2 > placebo): FAIL** (+1.5%, lower bound `-1.0%`) because base section skills already reach 83.1% and the model only read `projects.ticket-context` on 12/75 tasks.
  - **Harness diagnostics discovered:** `SK-H2` INCONCLUSIVE on `wf-001`/`wf-017` was `maxOutputTokens=1024` truncation mid-UUID (bumped to `2048` in `c202387403`); `SK-H3` FAIL on `link-linked-3`/`link-person_step-3` was unescaped ASCII `"` closing German `„..."` quotes in `ANSWER:` JSON even though the MCP link & `copy_required` handover succeeded cleanly.
  - A `2048`-token rerun (`pilot-maxis-qwen4-35b-2048`) completed 42 answered receipts before Maxis unloaded `Qwen4-35B-A3B-UD-Q4_K_M` (`loaded: false`) and was cleanly cancelled.

## 4. Explicitly Not Run / Deferred

1. **4–8B small-reader lane** (P6 default / `high-fill` SK-S2 / `wrong-skill` SK-Q4, and Step 4 generic `open`/`related` two-lane replacement gate) — no 4–8B model is loaded on Maxis Strata; per Step 4's rule, named built-in reads stay intact rather than shipping duplicate generic reads.
2. **252 pooled held-out LLM-graded search pairs** (`TK-F`/`DC-F`/`CH-F`/`ML-F`/`PT-F`/`AG-F`) — search generators, ranking, coverage, and admission were verified via Postgres DB suites, Playwright `test:e2e:search`, and X4 (6/6), not a separate 252-pair Maxis batch.
3. **Individual baseline-only `*-B` audit rows** for product areas untouched by the ontology plan.
4. **P7 recorded live external client session** (Claude Code / Codex / ChatGPT).
5. **Additional Step 5 verb sweeps** beyond `ticket_create` and `ticket_update`.
