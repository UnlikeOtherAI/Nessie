# Admitted working context

**Scope:** Standard vs Agent-managed strategies, `context_view`, `run_context_evidence` 32 MB retirement, live source rechecks, wire receipts, `@nessie/worker/context-policy`, recalled memory groups, execution ownership, work log & plan, context window lookup, Goal revision handling.
**Gate:** `test:context-integration` (`@nessie/worker`, `--concurrency=2`), `test:context-evidence` (`worker/test/db/context-memory-keep.test.ts`), `admin test:e2e:context-strategy`.

## Invariants

- **Shared engine:** Standard and Agent-managed share run admission, source gate, evidence store, and provider-neutral manifest. Owned in Advanced settings (built-ins stay Standard/read-only); Agent Store snapshots carry choice; queue admission pins `(strategy, policy revision)` for run, restart, continuation, and delegated child.
- **Protected blocks:** exact redacted requests (direct prompt whitespace preserved), ordered authorized amendments, Goal assignment blocks ([goals.md](goals.md)), and server instructions cannot be summarized, trimmed, or edited; capacity failure stops run instead of shortening protected material.
- **Scoped group IDs:** encode physical context scope (principal, selected team, run or inline-work key), content hash, revision, and offset. Continuations inherit IDs/bytes/lineage; repeated history lands under successor namespace. Duplicate IDs or mismatched scopes fail integrity checks.
- **Commit discipline:** commits compare canonical JSON (PostgreSQL JSONB key-order independent) through current executor fence + revision CAS (`runs.context_view`); failed write throws before acknowledging success. Working view has no byte cap (bounded by real window compaction).
- **`context_view` (`CONTEXT_VIEW_TOOL_ID`, `packages/runtime/src/tool-catalog.ts`):** always active, never released. Supports `inspect`, `evidence_directory`, `evidence`, `plan`, `work_log`, plus Agent-managed edits (whole-group retention/reorder, bounded notes, exact spans). Oversized page requests clamp to bound and paginate via `nextOffset`/`nextCursor` (not an error).
- **32 MB evidence allowance (`run_context_evidence`):** concurrent decoded cap per run; overflow atomically retires oldest eligible rows (`retireOldestContextEvidence`: payload emptied, bytes zeroed, `retired_at` set; id/hash/receipts preserved; all-or-nothing).
- Never retires: live-view group archives, `format: 'json'` spans, open plan-step IDs, current/just-closed epoch work-log IDs (`workEvidenceInUse`), or originals <10 min old. `block:` spans protect only while block is live (`isExpandableSpan`).
- `retirable: true` overflow retires on arrival; reading a retired original returns `ContextEvidenceRetiredError`. Single-call >32 MB keeps newest (`tool-original-output.ts`); redaction failure is fatal. `context_evidence_capacity` is display-only (never emitted).
- **Preview caps:** include generated truncation notice; literal notices inside source text grant no exemption; omitted count computed from current cut. Reapplying same/larger cap is stable.
- **Live source rechecks:** before every main, utility, or worker provider call and resume, revalidates live team/UOA entitlement, exact immutable doc versions, conversation snapshots, room-share grants, `platform_skill_release` (metadata) vs `platform_skill_version` (body/ref), and KB reads under canonical principal (effective person, else autonomous agent). Renews captured human before receipt expiry. Revoked required source parks/fails run; dropping from summary never clears it.
- **Specialist returns** cancel before inference when setup finds a retained channel or message is no longer readable or a message has changed. A temporary identity outage checking the reader or original sharer defers the job for 30 seconds under the same bounded retry policy. A malformed receipt remains an error.
- **Closed-exchange checkpoints:** completed tool exchange + audit IDs checkpoint before next working-view admission (crash recovery reuses closed exchange, never replays audit IDs).
- **Wire receipts (content-free):** serialized payload hash/UTF-8 size, message ordering, tool schema, system prefix, cache-hint hashes (OpenAI after dialect; Messages/Responses after native mapping; zero text/images/headers/creds).
- **Goal revisions & owner disposition:** new physical manifest keeps original assignment + current effective amendment only; older Goal revisions stay in owner archive + evidence archive (never enter active view/accumulator; terminal capture keeps older physical blocks). Explicit work-owner disposition stops loop cleanly before maintenance/provider & after closed batches (strong probe refuses queued ordered effects; fails closed on read error).
- **Worker `needs_capability`:** closes & admits report exchange, parks with `{ workerAssignmentId }` (no new grants/model/budget; machine-owned note). Paused/wound-down runs with durable manifest write machine-owned checkpoint doorway (no paid note call). Ordinary roots init envelope before setup (zero baseline only if `pending`, no usage/calls/checkpoint).
- **Policy research API (`@nessie/worker/context-policy`, machine-only):** `contextLearningEnabled` defaults `false`; requires edit authority + team access. Immutable train/dev/heldout fixture bindings, dev spending scope, and frozen model/effort/transport tuple (`utility`/`reviewer`/follow-up/`decision` native `jev_systemone`, exact request body archived before HTTP w/o headers/creds). Unknown usage blocks promotion; activation/rollback via CAS.

## `context_view` bounds

| Action | Bound / cursor | Notable error / behavior |
| --- | --- | --- |
| `inspect` | ≤16 groups (`offset`/`nextOffset`), ≤16 span-sources (`sourceOffset`/`nextSourceOffset`) | Omits server-side source audit metadata. |
| `evidence_directory` | ≤16 UUIDs via stable cursor | Scoped to completed generic worker root or exact inline key (interrupted/no-archive `parentEvidenceId` returns empty page with `archiveAvailable: false`). |
| `evidence` | ≤12,000 chars (`start`, `end`, `totalLength`, `nextOffset`) | Exact-end = empty page; past-end = `success: false`, `evidence_range_past_end`. |
| `work_log` | ≤16 entries newest first | Pages overflow past condensed block budget. |
| `plan` | ≤100 steps (`open`/`done`/`dropped`, ≤8 `evidenceIds`/step), ≤2,000 chars working rules | Long text shortened; finished steps fold first. |

### Recalled memories

- Standard runs emit 1 memory block (standing facts after ranked ones; [agent-memories.md](agent-memories.md#standing-facts-about-the-person-asking)). Agent-managed runs emit 1 group per memory (`renderMemoryBlocks`, `worker/src/run/execute/memory-budget.ts`; card slots stay 1 group), suffixed `:memory:<id>` or `:memory-index:<id>` (pointers/learned).
- Accepted edit keeping `:memory:` group or exact span calls `recordKeptMemories` (`worker/src/run/execute/context-memory-blocks.ts` → `markRecallApplied`, best-effort after commit; `:memory-index:` records nothing).
- Test: `worker/test/db/context-memory-keep.test.ts` (`test:context-evidence`).

### Execution ownership

- `run-job.ts` phases: `run-job-admission.ts` (pre-claim admission & placement), `run-job-claim.ts` (fenced claim & start), `run-job-dispositions.ts` (failure/hand-back/exit).
- Disposable delegate/history workers use same controller under stable outer-tool-call key (`viewBytes`/`crashBytes` metered, uncapped; nested collectors enforce 32 MB; full nested results commit before truncation; inline workers expose ≤16 archive refs in receipt). Image compaction keeps/drops complete closed exchange + image turn.
- Generic worker assignment/model snapshot resolves before funding lane (omits nested worker creation). Parent expands generic archive via `assignmentId`+`evidenceId`, inline via `parentEvidenceId` + receipt scope (same physical run + derived outer-call key).
- Shared root reservation/deadline/settlement helper; temporary contention triggers delayed queue retry; cancellation rechecked after reservation lock. Evidence retirement failure is fatal.
- Exact source identities `(id, immutable version, hash)` deduplicate without weakening dependencies; cyclic or unresolved span lineage fails closed. Reclaimed running turn without crash snapshot restores validated durable view; normal terminal boundary saves closed view without utility call.
- Predecessor-chain archive inspection spans ordinary & Goal continuations/restarts (same principal/team + shared technical root; cycles/missing manifests/changed scope fail closed; inline keys never inherit parent directory).
- Browser fixture proof: `pnpm --filter @nessie/admin test:e2e:context-strategy`.

## Work log and plan

- Stored on `runs.context_view` (`StoredContextView.work`; `worker/src/run/execute/run-work-state.ts`), never `run_tool_effects`. Survives every condensation.
- **Typed receipts (`context-tool-evidence.ts`, `worker/src/run/work-receipts.ts`):** `created | changed | read | not found` + `targetKey`, `runId`, `evidenceId` (epoch tracked). Reads: `web_fetch`, `web_search` (without `present`), `kb_page_read` (exact `versionId`), `skill_read`; writes via tool `workReceipts` (`clients_message_prepare`, `clients_message_revise`); empty catalog search = not found. Cap `2,000` entries (oldest reads fold first, writes never).
- **Condensed block:** rebuilt only at condensation right after last protected block (keeps cached prefix between condensations). Budget: min(~4,500 tokens / 12% target) for log, min(~3,000 tokens / 8%) for plan; overflow via `work_log`. Tool results lead with `[Retained evidence: id]`.
- **Saved copies & continuations:** repeated read answers from saved copy (`fresh: true` bypasses, stripped pre-tool; falls back to tool if retired/failed). `inheritProtectedRunContext` clears block `evidenceRef`; continuations/restarts copy log + plan (delegated children start fresh).

## Which context window a run plans with

`worker/src/run/context-window.ts` (transcript condensation target discounted to `85%`):

1. **Lane-reported:** local model, personal plan ([tech-and-run-budgets.md](tech-and-run-budgets.md#personal-plan-context-capacity)), or Ledger `max_input_tokens` (`admitOrganisationModelWindow`, advisory, `2 s` abort deadline).
2. **Worker table:** `gpt-6.1-sol` exact match `1,050,000` (`UnlikeOtherAI/nessie-computer` `src/chatgpt-models.ts`, verified 2026-10-13; no alias/sibling borrowing); others prefix-match.
3. **Floor fallback:** `128,000`.

## Existing-path integration gate

- `DATABASE_URL=… TZ=UTC pnpm exec turbo run test:context-integration --filter=@nessie/worker --concurrency=2` (isolated migrated DB + CI deterministic encryption fixtures). Covers disclosure, memory, paused work, effect recovery, named-specialist, outcome-team, and ticket-work DB journeys.
