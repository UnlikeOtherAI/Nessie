# Review (Kimix): context accumulation and fast compaction
## 1. Verdict

**Build after changes.** The architecture is sound and unusually well-evidenced: the current-state audit checks out almost line for line, the checkpoint-as-decisions design with re-rendered prompts is the right shape, the disclosure-by-construction argument holds, and the repo split respects deep.agent's reusable-first rule. Three things must be fixed before building: the chunk byte arithmetic does not survive the serializer it cites (and fails silently into the fallback it exists to avoid), the validity fingerprint provably misses the `metadata` mutation axis, and the cross-plan symbols (`shrinkStickyToolSet`, `maxInFlight` vs `concurrency`) do not yet exist in the sibling plans they are attributed to. None of these needs a redesign; all of them would ship as latent defects if built as written.

## 2. Citation check

Plan-intake notes (C1, C2, C3, C6, C9, C10, C13, C14, C18, C19) record what each chapter claims; verification entries follow them.

### C1 — overview.md read
- Plan retires the 20–39 message stepped window; accumulates to 75% of usable window (`CONTEXT_TRIGGER_FRACTION` 0.75), one compaction to ≤50% (`CONTEXT_TARGET_FRACTION` 0.5); same fractions replace in-run 0.8/0.6.
- Checkpoint stores decisions (keep/excerpt message-id lists), not text; fingerprint proves rows unchanged. Utility-model note only as fallback.
- Jev answers two per-item questions, drop/truncate only at p≥0.9; human messages never dropped, only excerpted; newest person turn pinned.
- Claims cache already used between runs since 2026-09-27 "byte for byte"; compaction today rewrites whole transcript → cache miss.
- Checkpoint per (thread, reply root, agent); written at end of run in keyed job, first-writer-wins conditional insert, CAS supersede.
- Disclosure claim #8: compactor omits turns whose lineage destination does not imply → "persisted basis adds nothing, one checkpoint serves every viewer."
- Tool set: adopts "agent C's four rules" (tool-preloading plan), shrink at this plan's conversation boundary.
- Order: deep.agent D1/D2 pure functions first, then Nessie N1–N4 behind flags `NESSIE_FAST_COMPACTION`, `NESSIE_CONVERSATION_CONTEXT`.
- Six open questions noted for section 6 (200k cap, Ledger cache_control forwarding, drop-vs-excerpt human messages, per-agent vs per-room summary, tool findings not carried, shadow stage).

### C2 — current-state.md lines 1–130
- Run prompt from DB rows: `run-setup.ts:299-310`, `buildModelPrompt` at `run-setup.ts:439`; window cut `prompt.ts:444-468`; `conversation-window.ts:17-26` (whole ≤20, then 20–39 stepping 20 at a time).
- Recall cap `RETRIEVED_CONTEXT_TOKEN_BUDGET` 4,000 (`history-recall.ts:33`); history-lookup budget at `run-budget.ts:122`.
- Crash checkpoint capped at 4 MB (`crash-checkpoint.ts:36`).
- Prompt order: stable anchor system message (`prompt.ts:209-249`), conversation, run-only extras, clock rounded to hour (`:303-317`), delivery fact + current turn held back (`:268-271`, `:335-340`). Cache-stable pinned by `prompt.test.ts:531`, `:547`, `:630`.
- Cache key: model + sorted tool names + first message (`prompt-cache.ts:11-23`), per stage (`inference-stage.ts:238-242`).
- Five lanes: openai, openai-compatible, kimi, deepseek, codex-subscription (`inference-provider.ts:57-75`). OpenAI-style sends `prompt_cache_key` (`openai.ts:127-129`); Kimi Messages sends three `cache_control` breakpoints (`kimi.ts:201-203`, `kimi-messages.ts:39-43`, `:62-69`, `:85-97`).
- Prefix breakers ranked: tool_catalog load/release (active set starts empty, `tool-catalog.ts:110`, per-run catalog `tool-catalog-adapter.ts:175-180`, re-read each iteration `agentic-loop.ts:328-330`); window advance; in-run compaction (`agentic-loop.ts:276-278`); withheld-turn rendering differs per viewer (`prompt.ts:534-541`); provider cache TTL.
- Compaction today: 100k default window table (`context-window.ts:11`, `:22-36`), 0.85 safety (`:15`), trigger 80% / target 60% (`:17-18`, `:68-69`), ≥2 iterations between attempts, ≤6 per run (`:75-76`, `agentic-loop.ts:93-96`, `:261-267`).
- Utility model via `NESSIE_UTILITY_MODEL` when it resolves on run's route (`utility-model.ts:14-39`); Nessie wrapper `context-compaction.ts:59-71`; helper is `@deep/agent`'s only import (`context-compaction.ts:1-11`).

### C3 — current-state.md lines 130–258
- deep.agent helper: groups tool-call turns with results (`context-management.ts:33-61`), keeps newest groups fitting target less 1,200-token note reserve (`:39`, `:74-122`), elder tool results cut to 2,000 chars, URLs verbatim (`:41`, `:205-229`), two-section note State+Sources (`:231-263`), rebuild `[system…, fenced note, tail]` (`:275-285`, `:292-317`), null note → trim whole groups (`:324-331`).
- Jev completion judge needs newest person turn (`run-decisions.ts:57-73`); folding it into the note makes `completionDigest` return null → every later answer pays generative review. Plan's decision 6 (pin newest person turn) addresses this.
- Cache measurement: `cached_tokens` subset (OpenAI/Kimi), `cache_read_input_tokens` separate (Anthropic) (`openai-chat-protocol.ts:138-144`, `kimi-anthropic-protocol.ts:89-102`); ledger `cacheReadTokens`/`cacheWriteTokens` (`ledger.ts:308-314`, schema.prisma:6928, :6959); no event records a compaction today.
- Smaller findings: `loadConversation` does NOT filter `deletedAt` (`prompt.ts:434-441`); delete blanks content, keeps row (`message-edit.ts:125-130`). Estimate never calibrated (chars/4 only). Kimi `maxInputTokens` discovered but unused by runs (`kimi.ts:107-116`, `context-window.ts:38-47`). `context-window.ts` duplicated in Nessie and deep.agent.
- Plugin facts: keepThreshold 0.5 (Nessie uses 0.9); plugin's "25%" is a *reduction* fallback rule, not a fill level — plan corrects this. Client caps: question+state 24,000 bytes, request 48,000 bytes (`decision-model.ts:50-55`).
- Parallel work: no open PRs; deep.agent 7 commits past pin; sibling plans B (Jev helper) and C (tool preloading) taken as given.

### C4 — premise citations verified
- `conversation-window.ts:17-26` — VERIFIED. `CONVERSATION_WINDOW_MIN = 20`, `CONVERSATION_WINDOW_STEP = 20`, `conversationWindowSize` returns count ≤20 whole, else 20 + (count−20)%20. Matches "20–39, first message moving 20 at a time".
- `prompt.ts:444-468` — VERIFIED. `message.count` at :444, `findMany` with `orderBy createdAt desc` and `take: conversationWindowSize(total)` at :468. The `where` at :434-441 does scope by reply root (and ticket-work agent); no `deletedAt` filter present in the select/where shown.
- `context-window.ts:11,15,17-18,22-36` — VERIFIED. `DEFAULT_CONTEXT_WINDOW_TOKENS = 100_000` (:11), `CONTEXT_ESTIMATE_SAFETY_FACTOR = 0.85` (:15), `COMPACTION_TRIGGER_FRACTION = 0.8` (:17), `COMPACTION_TARGET_FRACTION = 0.6` (:18), table: gpt-4.1 1M, gpt-4o 128k, gpt-5 400k, o1/o3/o4 200k, claude 200k, deepseek/kimi/minimax 128k.
- `prompt-cache.ts:11-23` — VERIFIED with a nuance: the key hashes model + sorted tool names + **baseMessages[0] only** (the system anchor), not "the first message" of the conversation. Plan's wording ("the first message only") is right if read as the first prompt message; the file comment confirms volatile lines ride in later messages.
- `tool-catalog.ts:110` — VERIFIED. Line 110 is `private readonly active = new Set<string>()`; a fresh catalog starts with an empty active set.
- `run-decisions.ts:57-73` — VERIFIED for the judge needing a newest person turn; `completionDigest` returns `null` when no person turn exists. MINOR MISCITATION: the `return null` is at ~`run-decisions.ts:70`, not `:61-62` as current-state.md says (`:61-62` is the function signature). Cosmetic only.

### C5 — `loadConversation` deletedAt claim
- VERIFIED. `loadConversation` is defined at `worker/src/run/execute/prompt.ts:392`; its `where` (:427-435) filters `threadId`, `role != system`, optional reply-root OR, optional ticket-work AND — **no `deletedAt` predicate**. The plan's citation `prompt.ts:434-441` lands on the tail of the where plus the count; the claim itself is accurate: a deleted (blanked) message still occupies a window slot as an empty turn.
- Consequence worth flagging: under accumulation this gets *worse*, not better — empty turns from deleted messages now persist in the prefix until the next compaction, and the checkpoint fingerprint (count, max edited_at, max deleted_at) must treat a blanked-content row as still rendering an empty turn (see C11).

### C6 — target-layout.md read
- Usable-window arithmetic: `U = floor(W × 0.85)`; `S` = catalog `schemaTokens` (≤6,000 loaded ops, `tool-catalog.ts:160`, `:41`) + hot set; `R = min(16,384, floor(W × 0.08))`; `A = max(floor(U × 0.25), U − S − R)`; trigger `floor(A × 0.75)`, target `floor(A × 0.5)`; accumulation cap `NESSIE_CONTEXT_ACCUMULATION_CAP` default 200,000.
- Worked examples table given for 100k/128k/200k/400k/1M (checked in C7).
- Calibration: per-call `ratio = measured/estimated` clamped [0.5, 2], persisted as `token_ratio` in the checkpoint. 0.85 safety factor stays.
- Fill computed from one aggregate query (count, sum(length(content)), image count ×1,500) ÷4 × ratio — loading bounded by trigger.
- Prefix blocks: 1 tools array, 2 anchor system message, 3 conversation-state block (user-tier, present only after a checkpoint exists), 4 retained conversation, 5 run's own block (system memory opens it), 6 delivery fact + current turn, 7 in-run transcript.
- Two boundaries only: conversation boundary (end-of-run keyed job, else at next run start before first call) and transcript boundary (`maintainContext`, `agentic-loop.ts:253-279`, forced case `:349-383`).
- Kimi middle breakpoint still lands at end of block 4 because block 5 opens with `system` memory (`kimi-messages.ts:62-69`, `prompt.ts:274-278`) — verified consistent with prompt-cache comment.
- Tool set: adopts C's four rules; shrink hook `shrinkStickyToolSet({threadId, rootMessageId, agentId, sinceCreatedAt, halfBudget})` is "C's function, A's call site"; result written to `Run.activeToolIds` by the end-of-run job on the (terminal) run row; shrink uses `ToolCall` recency since previous checkpoint's `created_at`. A `release` takes effect at once. Hot set/gateway never candidates.
- Note: "with a 0.5 target on a conversation that opened at most at 0.5" — only true after the checkpoint pipeline has run; the first-ever compaction of a long legacy conversation opens above that. Minor.
- Lane table: kimi sends breakpoints; openai/openai-compatible/deepseek rely on provider prefix caching + `prompt_cache_key`; codex-subscription provider's own; local models nothing.

### C8 — provider caching reality
- VERIFIED: Anthropic-style `cache_control` breakpoints are sent by exactly one connector — `connectors/kimi-messages.ts:88,90,95` (kimi lane). No other connector sends `cache_control`.
- `prompt_cache_key` is sent only by `connectors/openai.ts:129`. The `codex.ts`/`codex-responses-protocol.ts` connectors do NOT send it (grep: no matches) — the codex-subscription lane relies on OpenAI's automatic prefix caching with no routing key; it only *reports* `cached_tokens` (`codex-responses-protocol.ts:133-134`).
- Per-lane achievability of "cache-read share ≥ 80% on a follow-up run":
  - `kimi`: plausible — explicit breakpoints at anchor / end-of-conversation / last message, and `cache_read_input_tokens` is reported (`kimi-anthropic-protocol.ts:89-100`). Best-positioned lane.
  - `openai`: plausible — automatic prefix caching (≥1,024-token prefixes) plus routing key; 80% achievable when the conversation dominates input.
  - `openai-compatible` (Ledger, incl. Claude models): NOT achievable for Claude unless Ledger translates `prompt_cache_key` into Anthropic breakpoints — Anthropic has no automatic prefix caching. Plan already lists this as open question 2; confirmed from this repo that nothing else would save it. **This lane gains nothing today.**
  - `deepseek`: DeepSeek's automatic disk context caching needs no key; partial hit likely, share unverifiable from repo.
  - `codex-subscription`: automatic caching only; no key sent, so routing is luck; moderate.
  - local models: gain nothing (plan concedes).
- RISK the plan under-weights: cache TTL. current-state.md notes "minutes to an hour; a daily schedule never hits" — the 80% target only holds for conversations whose follow-up runs land inside the provider TTL. Measurement (delivery.md) must segment cache-read share by inter-run gap or the before/after numbers will conflate layout gains with TTL misses.

### C9 — conversation-checkpoint.md lines 1–110
- Key: `(organization_id, thread_id, root_message_id, agent_id, scope)`, scope ∈ {thread, ticket_work}; unique index; table `conversation_context_checkpoints`. Per-agent because rendering and note voice differ; PA shares one key across `onBehalfOfUserId` principals.
- Columns: cut (id+created_at), covered_count, decisions JSONB `[{id, keep: verbatim|excerpt}]` (unlisted covered message = omitted), nullable note+note_sources, method, token_ratio, basis_scopes/disclosure_sources JSONB validated by `BasisScopeSchema`/`PrivateConversationSourceSchema`, written_by_run_id, created_at. Tool set deliberately not on this row (lives on `Run.activeToolIds`).
- Write paths: end-of-run keyed job `conversation.context.compact` (idempotency key includes cutMessageId — external fact per invariant 3), enqueued from completion follow-up; run-start fallback on Jev-less lanes; never mid-run.
- Validity: one aggregate — `count(*) = covered_count`, `max(edited_at)` and `max(deleted_at)` ≤ row `created_at`, over the covered range. Claims: edit sets editedAt (`message-edit.ts:68-73`), delete sets deletedAt + blanks content (`:125-130`), hard delete or inserted older row changes count, "there is no other redaction path" — checked in C11.
- Invalid row: conditional DELETE, fallback to newest `RAW_FALLBACK_MESSAGES` (200).

### C10 — conversation-checkpoint.md lines 110–206
- Disclosure: compactor covers only turns whose `conversationTurnLineage` minus `subtractImpliedScopes(destination)` is empty; restricted turns are simply not covered and fall out of the prefix for everyone post-cut (accepted trade-off, same shape as contained runs). Persisted basis "empty by construction" but still stored and checked with `viewerSatisfiesBasis`; test pins restricted turn never enters decisions because empty basis fails open (`disclosure-boundaries.md:18`).
- `disclosure_sources` stamps what covered turns would have stamped → `admitPrivateConversationLineage` gates later send_message out of the room.
- Viewer failing basis gets raw fallback window, never partial summary. Excerpts are verbatim substrings (first 300 chars + marker).
- Rendering: state block as one user-tier message with counts + pointer to `message_history`/`history_lookup`; fenced note under it in `buildCompactedMessages` shape.
- Instances: no module state; per-(agent, thread) run slot (`thread-serialization.ts`); cross-replica race handled by INSERT ON CONFLICT DO NOTHING / conditional UPDATE CAS; loser discards and reads winner.
- Retires `conversation-window.ts` + test; rewrites `tech-and-run-budgets.md:70-87`; September plan gets a superseded note.

### C13 — fast-compaction.md lines 1–110
- Item universes differ correctly: conversation boundary judges Message rows (never: newest person turn, newest TAIL_MIN=6, deleted rows, room-unreadable turns); transcript boundary judges tool-call groups (never: current + two previous iterations' groups, person turns, plain assistant text turns, pinned newest person turn).
- Both questions phrased so the acted-on confident answer is "no" — good asymmetric design.
- Item text sized: message excerpt 400 chars, tool args 300 chars + result note. Chunk ≤24 items/48 questions, <36 KB with state, inside the 48 KB request / 24 KB question+state caps (`decision-model.ts:50-55`). ≤6 chunks in flight. "300 messages = 13 chunks, ~3 rounds of 370 ms".
- Thresholds 0.9/0.9 with clear justification vs plugin's 0.5 (a dropped tool call can be re-run; dropped words cannot).
- Ladder: jev → jev+note → (conversation: keep partial if ≥¼ of over-target freed, else no row; transcript: `trimConversationToFit`). Jev absent → step 2 over unpruned list = today. Sound degradation.
- URL preservation: transcript boundary appends ≤40 verbatim URLs from dropped/truncated results; conversation boundary relies on history_lookup. Reasonable.

### C14 — fast-compaction.md lines 110–212
- Shadow mode flag value `NESSIE_FAST_COMPACTION=shadow`; one Ledger week as acceptance gate — good.
- Utility model still writes: fallback notes, all Jev-less lanes, budget-stop handover note (unchanged).
- Completion judge fix is two-part (never prune person turns + `pin` predicate into `selectCompactionSlice`) — directly closes the `completionDigest` null regression documented in current-state.md.
- Targets: conversation compaction p50 ≤1.5 s, p95 ≤4 s, ≤$0.01; acceptance metric is fallback share <20% reaching step 2 — the right metric (see C16).
- Observability: `run.context.compacted` TaskEvent with `choices` (capped 400) + `compacting` ThinkingStatus — satisfies Rule zero's doorway check for the capability itself.
- Helper needs: per-item probabilities (not thresholded bools), `maxInFlight` (default 6), per-call state without item repetition, oversized item → `unsure` not throw, evaluator constructible outside a run (`createLedgerDecisionClient`, `decision-model.ts:96-102`).
- Fixtures include Czech/German, slang, misspellings, emoji-only, deleted row, image-only, superseded instruction — satisfies the natural-language intent testing rule.

### C17 — deep.agent side
- Pin VERIFIED: `worker/package.json:30` pins `@deep/agent` at `9a746c62…&path:packages/agent`, matching the plan's base note.
- Existing exports cover what the plan reuses: `selectCompactionSlice` (:74), `collectSourceUrls` (:192), `buildCompactionPrompt` (:231), `buildCompactedMessages` (:275), `compactContext` (:292), `runContextCompaction` (:324), `groupMessages` (context-management.ts:33), `trimConversationToFit` (:63). `selectCompactionSlice` has **no `pin` parameter today** — the pinned-slice change is genuinely new D1 work, as the plan says.
- deep.agent's governing rule (AGENTS.md → Code Rules): "Reusable-first. Nothing product-specific belongs here. The product's domain (its tools, data, objectives, surfaces) lives in the consuming product." The proposed split — pure candidate selection / decision application / question+state builders / pinned slice in deep.agent; Jev client, persistence, disclosure, lanes, attribution, flags in Nessie — is CONSISTENT with that rule. The question phrasing and state shape (goal/agent/index/chunk) are product-neutral.
- Watch item: usage.md describes Nessie as "the narrow context-compaction seam"; D1/D2 widen that seam substantially. Legal under "products adopt only the seams they need", but the split must keep Nessie nouns (Message rows, disclosure, ToolCall recency) out of deep.agent signatures — predicates and item DTOs only.
- File-size rule: deep.agent's `context-compaction.ts` is 331 lines (cap 500) — room exists. On the Nessie side, `worker/src/run/execute/prompt.ts` is **557 lines** and `worker/src/run/agentic-loop.ts` **551** — both already over Nessie's 500-line cap, and this plan adds rendering to `loadConversation` and orchestration to `maintainContext` without naming a split. The plan violates the letter of the code-quality standard it elsewhere respects; the new checkpoint rendering should land in its own module.

### C18 — delivery.md lines 1–120
- Repo split matches deep.agent's reusable-first rule; Nessie keeps client/persistence/disclosure/lanes/attribution/flags/event/admin surface. Taint rule (derived artifact inherits most-restrictive classification) is explicitly mapped to the row's basis columns — correct reading of deep.agent's identity doc.
- PR order with explicit dependencies: D1 → D2 → pin bump → N1 (`NESSIE_FAST_COMPACTION=off|shadow|on`) → N2 (`NESSIE_CONVERSATION_CONTEXT=window|checkpoint`) → N3 (needs C's `Run.activeToolIds`) → N4 flags out. Each merges on its own green checks — matches the repo workflow.
- N1 touches `context-window.ts` (fractions/reserve/discovered maxInputTokens/calibration), new `worker/src/run/context-pruning.ts`, lifecycle, agentic-loop, `ThinkingStatusSchema` + admin status line. N2 adds migration + `conversation-checkpoint.ts`, edits `prompt.ts`, removes `conversation-window.ts`. Sensible module placement — and it answers my C17 concern: checkpoint rendering lands in its own module, though `prompt.ts` (557 lines, over cap) still gains the state block + decision rendering.

### C19 — delivery.md lines 120–234
- Measurement: cache-read share target "≥80% on every follow-up run **inside the provider's cache lifetime**" — the TTL caveat IS in the acceptance wording (softens my C8 point), but there is still no plan to segment by inter-run gap, so "inside the lifetime" is unverifiable without recording gaps. Baseline measured before D1 — good.
- Acceptance gates: no person turn dropped (structural + asserted), fallback share <20%, p50 ≤1.5 s, ≤$0.01.
- Rollout: shadow week on Ledger lane, flags read once per run (pattern: `NESSIE_DISCLOSURE_CONTAINMENT`), removed in N4 as "a rollout switch, not a permanent fallback" — matches the no-permanent-fallbacks standard.
- Tests: unit (scripted DecisionModelClient, 0.89-keeps boundary, timeout/unavailable ladder), DB (first-writer race, validity flips, disclosure, key separation, two-agent rooms), browser screenshot for the `compacting` status, mock-LLM smoke for the no-Jev ladder. Thorough and on-standard.
- Docs/standards sync list is complete: tech-and-run-budgets (:70-87, :260-289, :542-554), disclosure-boundaries, personal-assistant-tools, configuration.md, September-plan supersession line, AGENTS.md signpost, deep.agent usage.md.
- Risks section covers over-pruning, hidden memory, Ledger/Claude, large windows, estimate error, per-viewer variance, multi-agent rooms, the write race, and the duplicated `context-window.ts`.
- Risks NOT listed (see section 4): the 48 KB request-cap miscount silently routing to the note (C15); metadata-only mutations defeating the fingerprint (C11 GAP 1); the no-plan-for-failure case if fallback share ≥20% after the shadow week (C16); no latency budget for the run-start fallback path on Jev-less lanes, which "costs the person the compaction's latency once" — on a 200k-token legacy conversation that first run-start note is the slowest single call a user will ever wait on, and it blocks the first token of their answer.

## 3. Design flaws

Ordered by severity: C15 (byte-cap miscount with silent degradation), C11 (fingerprint gaps), C7 (target formula contradicts its own table), C16 (degeneracy path has no decision).

### C15 — Jev pass cost and latency, recomputed
- Cap mechanics (`decision-model.ts:52-55`, serializer `:59-79`): per-question cap serializes `{model, state, questions:{[id]:q}}` ≤ 24,000 B; whole request ≤ 48,000 B. Jev's own limits are 32k state+question / 64k aggregate TOKENS (`:50-51`), so bytes are a conservative proxy. **`MAX_QUESTION_BYTES`/`MAX_REQUEST_BYTES` are not exported** — an outside chunker cannot read them.
- Byte check on the plan's chunk: each question embeds instructions (~300 B) + criteria (~120 B) + item text (~460 B for a 400-char excerpt with author/time) ≈ 900–1,000 B, and the item text repeats across the two questions per item. 48 questions ≈ 43–48 KB; plus state (index ≤12 KB + goal ~1.8 KB + agent/chunk ~0.7 KB ≈ 11.5–14.5 KB) → **≈ 55–62 KB per request, over the 48,000-byte cap**. The plan's "under 36,000 bytes with the state" does not survive its own cited serializer. Safe chunk at these sizes is ~18–20 items, not 24.
- Worse than a miscount: `serializeDecisionRequest` THROWS `DecisionInputLimitError('request_bytes')`, and the plan's ladder routes "an input over the caps" to "Jev is not there" → step 2, the generative note. A systematically oversized chunk config therefore degrades every compaction to today's behaviour while looking green. The chunker must size against the real caps (export them) and split, and a `request_bytes` throw must be loud in shadow mode.
- Request count for 300 messages: 300 items ≈ 293 candidates → 13 chunks at 24 items (plan) or ~15–16 at a safe 19. Wall time at 370 ms/call, 6 in flight: 3 rounds ≈ 1.1–1.2 s either way. The 370 ms figure comes from the sibling Jev-helper plan (`02-jev-helper.md:208,331`, citing `channel-decision-policy.md:199-201`) for ~20-candidate requests; assuming it holds for 48-question requests is unverified.
- Cost: ~11,400 tokens/request × 13 ≈ 148k input tokens ≈ 600 KB ✓ (plan's figure holds) → $0.0062 at $0.042/M ✓, under the $0.01 target. Cost is fine; latency is the weak claim.
- "Under a second" (overview.md) is NOT credible: the plan's own table says p50 ≤ 1.5 s, and its own arithmetic gives ≥1.1 s for 300 messages, growing linearly (600 messages ≈ 25 chunks ≈ 5 rounds ≈ 1.9 s). Acceptable for an end-of-run job; the overview should stop promising sub-second.

### C11 — fingerprint vs Message schema
- Schema (`api/prisma/schema.prisma:3285-3352`): Message has `editedAt` (:3319), `deletedAt` (:3320), **no `updatedAt`**. Mutable, render-relevant fields: `content`, `metadata`, `rootMessageId`, plus relations `basisScopes` / `disclosureSources` (separate tables).
- Content mutations all set `editedAt`: `message-edit.ts:68-73` ✓, watch fold `watch-status.ts:140-141,154,177` ✓, agent edit-in-place `agent-message.ts:415-419` ✓.
- The three kickoff rewrites that do NOT set `editedAt` (`ticket-work-run.ts:194`, `clients-reply-kickoff.ts:88`, `internal-event-wake.ts:150`) all target `role: 'system'` rows (`ticket-work-run.ts:145,:258`; `internal-event-fire.ts:231`; `clients-reply-run.ts:150`) → excluded from the window by `role: {not: 'system'}`. No fingerprint gap.
- GAP 1 — `metadata`: `external-conversation-store.ts:58` updates `metadata` without touching `editedAt`. `metadata` IS selected into the window (`prompt.ts:452`) and the fill estimate counts image attachments from it. The `external` stamp itself is provenance and likely not rendered, but the fingerprint provably does not cover the metadata axis: any present or future metadata-only mutation (attachment removal, card state) changes rendered bytes and the fill estimate silently. "There is no other redaction path" is true of `content` only.
- GAP 2 — `basisScopes`/`disclosureSources`: all creation paths found (`agent-message.ts:252,360,424`; `mailbox.ts:280`; `approval-resume.ts:296,429`) write scopes in the message's birth transaction — no post-hoc scope mutation exists today. But nothing enforces that: a future path adding a scope row to an old message would change render-time withholding (`prompt.ts:473-500` reads live scope rows) and stale the checkpoint's stored basis, with no fingerprint signal. Needs a code comment + test pin, since the plan's "empty by construction" proof depends on lineage being frozen at write time.
- Move (`rootMessageId`): reply-root-scoped keys see a count change → detected; the container key's where has no root filter, so a move does not alter its rendered set. OK.
- Agent rename/delete: `agentId` is `onDelete: SetNull` and turn prefixes use the live FK join (`prompt.ts:455-458`), so a rename/delete changes rendered bytes without fingerprint movement. The plan's claim "a renamed agent … the conversation does not [change]" is wrong at byte level (harmless: one cache miss; decisions still valid), right at decision level. Worth one sentence of correction.

### C7 — window arithmetic checked
- Formula recomputed from `worker/src/run/context-window.ts:11-65` + plan symbols; all four uncapped worked examples check out exactly:
  - 100k: U=85,000, R=8,000, A=67,000, trigger 50,250, target 33,500. ✓
  - 128k: U=108,800, R=10,240, A=88,560, trigger 66,420, target 44,280. ✓
  - 200k: U=170,000, R=16,000, A=144,000, trigger 108,000, target 72,000. ✓
  - 400k: U=340,000, R=16,384, A=313,616; 1M: U=850,000, R=16,384, A=823,616. ✓
- FLAW (spec gap): for the capped models the table shows target 100,000, but `floor(A × 0.5)` is 156,808 (400k) and 411,808 (1M). The symbol table defines target as `floor(A × CONTEXT_TARGET_FRACTION)` and cap as "the most conversation ever accumulated" — it never states that the cap also halves the target. The plan must say "when the cap binds, trigger = cap and target = cap/2" explicitly, or the table and formula disagree.
- Cap only binds for GPT-5/GPT-4.1-class models; on 128k and 200k windows trigger (66k/108k) is below 200k, so the cap is dead code there. Sound as a guard for very large windows.
- Reserve `min(16,384, 8% of W)`: on 128k windows R=10,240 is below gpt-4o's 16,384 max output; on 400k GPT-5 (128k max output) and 1M GPT-4.1 (32k max output) the capped 16,384 reserve is far below the model's max output. Mitigated by the 0.85 estimate margin (19k–150k tokens of true headroom) and by output admission, which the plan leaves unchanged — acceptable, but the plan should say the reserve is a *prompt-layout* margin, not the answer budget, to avoid a future reader "fixing" admission against it.
- `maxInputTokens` discovery: VERIFIED — only `connectors/kimi.ts:107-116` sets it; only `worker/src/task-sets/processor.ts:203-204` reads it today; the plan correctly makes the run's context plan consume it.

### C16 — is Jev fit for this job?
- The 0.9 bar is on the *confident no*. Existing 0.9 gates (`run-decisions.ts:23` completion bar) judge a single fresh answer against its request — a much easier call than "nothing the agent is asked next could depend on this message" over 300 heterogeneous items. Expect a large unsure share on real conversations: ambiguity is the norm for mid-conversation messages (whose importance is only clear in hindsight).
- If Jev is rarely ≥0.9, almost everything is kept verbatim → pruning frees little → the ladder's step 2 fires → **the design degenerates to today's utility-model compaction with an extra Jev pass in front** (fast-compaction.md ladder: "If the retained prefix is at or under the target, done — method `jev` … Otherwise `selectCompactionSlice` runs over the pruned list", and "When Jev is not there … the ladder starts at step 2 over the unpruned list, which is exactly today's behaviour"). The plan knows this: its acceptance metric is fallback share <20%. That is the right gate, but it means the whole Jev stage is one measured week away from being dead code — the plan should say what happens then (raise excerpt aggressiveness? lower threshold for tool groups only? abandon?), not leave it implicit.
- Structural asymmetry helps: tool-group pruning (transcript boundary) is much closer to the plugin's proven use case and likelier to reach 0.9 than message pruning. The conversation boundary is the speculative half; the plan could stage them separately so a failing conversation boundary doesn't tar the transcript one.

## 4. Risks the plan misses

- **Silent fallback on cap overflow** (C15): a `request_bytes` throw routes to "Jev not there" → the generative note; the feature can be dead in production while dashboards look green. Shadow mode must count `request_bytes` throws explicitly.
- **Provider cache TTL dominates the headline metric** (C8): the 80% cache-read target only holds inside provider lifetimes of minutes-to-an-hour; delivery.md must record inter-run gaps beside cache-read share or the before/after comparison conflates layout gains with TTL misses.
- **Lineage-frozen-at-birth is a load-bearing unstated invariant** (C12): "empty basis by construction" fails silently if any future path adds a `MessageBasisScope` to an old message; needs a stated invariant, a code comment, and a test pin.
- **Run-start fallback latency on legacy conversations** (C19): the first compaction of a long pre-existing conversation blocks a user's first token behind the slowest note call they will ever wait for; consider a migration sweep that precomputes checkpoints instead of paying it inline.
- **No decision for shadow-week failure** (C16): if fallback share ≥20%, the plan has no stated next step (re-tune thresholds? ship transcript boundary only? abandon the conversation boundary?).

### C12 — horizontal scaling + disclosure
- Scaling invariants: `work-durability.md:16-28` names the four legal primitives — conditional UPDATE CAS, `FOR UPDATE SKIP LOCKED`, window-bucketed idempotency key, `withSweepLock`. The plan uses exactly two of them (keyed job + INSERT ON CONFLICT DO NOTHING / conditional UPDATE) and keeps no module state. CONSISTENT.
- `disclosure-boundaries.md:18` confirmed: "An empty basis means unrestricted … it publishes to everyone. That is the whole defect class" — the plan's "proven, not assumed" test pin is the right response, not optional.
- "Persisted basis empty by construction; one checkpoint serves every viewer": HOLDS under one unstated precondition. Reasoning:
  - The compactor covers only turns with empty `conversationTurnLineage − subtractImpliedScopes(destination)`; restricted turns never enter `decisions` or the note, so the checkpoint's content is a subset of what every room reader may already read.
  - The render-time viewer partition (`prompt.ts:473-500`) still runs on top, so even a mis-decided row degrades to today's withholding, not to a leak.
  - A new room member gains the room's unrestricted history by entitlement; the checkpoint contains nothing beyond that.
  - I could not construct a leak from existing code: every scope-stamping path writes `MessageBasisScope`/`MessageDisclosureSource` in the message's birth transaction (C11 GAP 2), so lineage is frozen at birth TODAY.
- The precondition to make explicit: **"empty by construction" rests on message lineage being immutable after creation.** The plan should state this invariant and pin it (test + comment on `MessageBasisScope`), because the checkpoint's stored basis/disclosure_sources are computed once at write time and never re-derived; a future post-hoc scope mutation defeats the construction silently. This is the single most important unstated assumption in the plan.
- Accepted trade-off (restricted turns vanish from everyone's prefix after the cut) matches the contained-run shape at `disclosure-boundaries.md:366-370`; reasonable and honestly disclosed in the plan.

## 5. Consistency with the tool-preloading and Jev-helper plans
### C20 — cross-plan consistency
- **C (tool-preloading) — mostly aligned, two loose ends:**
  - `Run.activeToolIds` and `seedToolCatalog` names match exactly (C :460,:610; A adopts both). ✓
  - MISMATCH 1 — `shrinkStickyToolSet`: A's plan calls it "C's function, A's call site" with a full signature, but C's plan never names or defines that function (grep: only the prose "shrink rule", C :469-474). A has invented the symbol. Either C's plan must add it, or A must own it. Currently each plan points at the other.
  - MISMATCH 2 — the hook name: C's Rule 3 and phase 2 say the shrink hangs on "A's window boundary" / "A's stepped window boundary" (C :469, :684). A retires the stepped window and substitutes the conversation boundary. A's plan acknowledges this ("C's plan still says 'A's stepped window boundary', which this boundary replaces"), but nothing schedules the edit to C's plan, and C's PR 2 ("the shrink rule at A's window boundary") can land before N2 exists — the shrink would wire to a hook N2 then deletes. Sequencing: C PR 2 should ship the shrink function un-wired; N3 wires it.
- **B (Jev helper) — interface drift in three small places:**
  - MISMATCH 3 — parallelism knob: A requires "`maxInFlight` option (default 6)"; B's `checkEach` takes `concurrency?: number`, **default 4** (B :158-159). Different name, different default. Trivial to align; must be aligned before N1.
  - MISMATCH 4 — helper shape: A describes B's helpers as "all taking `{ decide, component, usage, timeoutMs }`"; B's actual `JevContext` is `{ decide: JevLane, component, timeoutMs }` with `usage` INSIDE the lane (`JevLane = { client, usage } | null`, B :65-75). A's description mis-states the shape; harmless if N1 codes against B's real interface.
  - Compatible on the important things: B's `checkEach` already returns per-item probability even when `unsure` (B :161-162, :261-262) — A's need #1 is already satisfied. B's lane is an explicit client+attribution, not a run (B :65-70) — A's need #5 (evaluator outside a run) is satisfied. Timeout default 4,000 ms matches A's per-chunk timeout. B's oversize answer is `verdict: 'unavailable', reason: 'too_large'` where A's need #4 asks for `unsure` — A must map it (keep verbatim); one line in N1.
  - Note: B's helper **packs items into requests itself** (greedy under the 48 KB/24 KB caps, B :168-172) while A chunks itself with per-chunk state. Not contradictory (A passes ≤24 items per call), but A's chunk-size arithmetic (C15) should reuse B's packing constants rather than duplicate them — or better, let B's packing own the caps and A only control state size and item sizing.
## 6. Answers to the plan's open questions

1. **200k accumulation cap** — Keep 200,000 as the default. Cache lifetimes of minutes-to-an-hour mean mega-window accumulation rarely pays for itself, and 200k is already a multi-dollar full miss on GPT-4.1; revisit only when per-lane measurement says otherwise.
2. **Does Ledger forward `cache_control`?** — Answer it empirically before N2's rollout, not in theory: the planned baseline (delivery step 1) on the Ledger lane against a Claude model will show `cache_read_input_tokens` at zero or not; if zero, either add breakpoint translation in Ledger or scope the benefit claims to the kimi/openai lanes.
3. **Person's message: excerpt only, or also drop?** — Excerpt only, as planned. A wrong drop is unrecoverable in-run and depends on `history_lookup` quality; the 300-character excerpt captures nearly all the byte savings with none of the failure mode; revisit only if shadow data shows excerpted person turns dominating the retained prefix.
4. **Per-agent or per-room summary** — Per agent, as proposed. Rendering is per-agent (own replies unprefixed, others prefixed, `prompt.ts:107-131`), so a shared checkpoint could never be byte-identical across agents anyway; the extra cost is a few tenths of a cent per agent per compaction.
5. **Tool findings across runs** — Keep not carrying them. The posted reply is already the curated distillation, carrying raw findings would reintroduce per-run variance into the prefix, and `history_lookup` remains the way back; watch re-fetch behaviour in the shadow data and revisit only if it is hot.
6. **Shadow week in production** — Yes, acceptable and necessary. It is a zero-risk read of the 0.9 calibration on real conversations, and the fallback-share acceptance metric is meaningless without real traffic.

## 7. Top changes, ranked

1. **Size Jev chunks against the real serializer, and make cap overflows loud.** Export `MAX_REQUEST_BYTES`/`MAX_QUESTION_BYTES`, have the chunker (or B's packing loop) split greedily at runtime, and count `request_bytes` throws in the shadow event — otherwise every compaction silently degrades to the note the feature exists to replace. Touches `fast-compaction.md` (What Jev is asked, Needs from the shared Jev helper) and `packages/runtime/src/decision-model.ts:52-55`.
2. **Close the fingerprint's metadata axis and pin the lineage-frozen-at-birth invariant.** Either include a metadata hash (or edited_at-on-metadata-write) in the validity aggregate, or prove metadata cannot affect rendered bytes and the image-count estimate; and state + test-pin that `MessageBasisScope`/`MessageDisclosureSource` rows are never added after a message's birth transaction. Touches `conversation-checkpoint.md` (Validity, Disclosure).
3. **Reconcile the cap with the target formula.** State explicitly that when `NESSIE_CONTEXT_ACCUMULATION_CAP` binds, trigger = cap and target = cap/2 — the worked table already assumes it and the symbol table contradicts it. Touches `target-layout.md` (The usable window).
4. **Align the cross-plan symbols before N1/N3.** Settle `maxInFlight` (A) vs `concurrency` default 4 (B), give `shrinkStickyToolSet` one owner (C's plan never defines it), and schedule the edit to C's "A's stepped window boundary" references so C's PR 2 ships the shrink un-wired until N3. Touches `fast-compaction.md` (Needs), `delivery.md` (N3), `docs/plans/2026-09-29-tool-preloading.md:469,684`.
5. **Tell the truth about latency.** Replace "under a second" with the plan's own p50 ≤ 1.5 s, note linear growth with conversation length, segment cache-read measurement by inter-run gap (TTL), and decide how legacy conversations get their first checkpoint without blocking a user's answer. Touches `overview.md`, `conversation-checkpoint.md` (When it is written), `delivery.md` (Measurement).

## Disposition

The plans were consolidated into `docs/plans/2026-09-29-prepared-runs/`
and `deep.agent/docs/context-caching.md`. Every finding was checked against
the code before it was acted on. Counts: 29 fixed, 5 adopted, 2 rejected,
0 deferred.

- C4 `run-decisions.ts:61-62` miscitation — **fixed** (`:57-73`).
- C5 deleted rows persisting under accumulation — **fixed**: skipped at render; `Message.updated_at` moves on the delete.
- C6 "opened at most at 0.5" — **fixed**: `compaction.md` → "Two boundaries" states the over-target case.
- C8 codex sends no key — **fixed** (`prompt_cache_key` added); Claude via Ledger — **fixed** (the `anthropic-messages` lane through Ledger's `/v1/messages`, verified to pass bodies through); TTL — **fixed** (measurement per inter-run gap, `delivery.md`).
- C11 GAP 1 metadata — **fixed** (`updated_at @updatedAt`). GAP 2 "lineage frozen at birth" — **rejected** as an invariant: two edit paths add basis rows after birth (`agent-messages.ts:187-207`, `agent-message.ts:391-442`), and the sibling review's counterexample needs no lineage change at all — the destination's bindings move. The row stores the pre-subtraction union and re-subtracts the live destination at admission (`conversation-checkpoint.md` → "Validity"). Agent rename — **fixed** (stated as a byte change, one miss).
- C7 cap vs target — **fixed** (`min` formulas); the reserve as a layout margin — **fixed** (stated); discovered `maxInputTokens` — **fixed**, with the note that Ledger-routed Kimi skips discovery (`kimi.ts:70`).
- C15 chunk bytes over the cap and silent degradation — **fixed**: the helper packs against the exported serializer (≈ 18 items per request), a size refusal after packing throws, `unavailable.too_large` is counted in the event; "under a second" — **fixed**.
- C16 no decision for degeneracy — **fixed**: the shadow gate has an exit (`tools-only`); the two boundaries are gated separately.
- C17 file caps — **fixed**: new modules (`conversation-checkpoint.ts`, `run-preparation.ts`, `context-pruning.ts`), Nessie's trim and window deleted; Nessie nouns stay out of deep.agent's signatures.
- C19 run-start latency on legacy conversations — **fixed**: compaction runs only in the background; a run without a valid row opens on a token-bounded raw window with the count in the state block. No plan for shadow failure — **fixed**.
- C12 the precondition — **fixed** differently: not an invariant to pin but a live check at every admission.
- C20 mismatch 1 `shrinkStickyToolSet` — **fixed** (deep.agent `shrinkToolSet`, one owner); 2 the hook name — **fixed** (the conversation boundary; the shrink runs at the seed point after a new generation); 3 `maxInFlight` vs `concurrency` — **fixed** (`concurrency`, default 6, one limiter); 4 the helper shape — **fixed** (`JevLane` as specified in `decisions.md`); `too_large` mapped to keep-verbatim — **fixed**; the packing constants — **fixed** (exported, used once).
- Risks: silent fallback — **fixed**; TTL — **fixed**; the lineage invariant — **fixed** by the live check; legacy latency — **fixed**; shadow failure — **fixed**.
- Answers: 1 keep 200k — adopted; 2 empirical — adopted; 3 excerpt only — adopted; 4 per agent — adopted; 5 do not carry tool findings — **rejected**: the product decision is to carry tool work with its source stamps, judged first, under the same lineage rule as messages and with stated storage bounds (`conversation-checkpoint.md` → "Carried tool work"); 6 shadow — adopted, ended by a measured count rather than a week.
