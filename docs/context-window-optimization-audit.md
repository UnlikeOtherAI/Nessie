# Context-Window Optimization Audit

**Date:** 2026-07-07
**Scope:** The worker's agentic run pipeline — everything that consumes LLM
context-window tokens on a `run.execute` job.
**Status:** Historical audit. The deferred builtin and MCP implementations
described below were superseded by the [unified tool catalog](plans/2026-09-28-unified-tool-catalog.md);
the measurements and line references are retained as the baseline, not current behavior.

> Companion to the MCP connector work in
> [`external-tool-integration.md`](./external-tool-integration.md) §5. That
> slice formerly deferred MCP schemas above a threshold. The unified catalog
> now covers the complete tool surface. This document records the earlier
> pipeline audit for comparison.

---

## 1. Why this matters

Every agentic iteration re-sends the **entire** working context (system prompt
+ tool schemas + conversation + accumulated tool results) to the model. The
run budget (`maxTokens`) counts **provider-reported `usage.totalTokens` summed
across all invocations** (`worker/src/run/agentic-loop.ts` `sumTokens`), i.e.
cumulative input+output. With a 12-iteration ceiling, a context of _N_ tokens
costs on the order of _12 × N_ token-budget over the run.

That gives context reduction a **multiplier effect**: trimming 2k tokens of
always-on overhead saves ~24k token-budget across a full run, which directly
extends how much real work a run can do before hitting `maxTokens: 50_000`.

Two mitigations soften the picture and must be kept in mind when prioritizing:

- **Prompt caching.** The provider path is OpenAI / OpenAI-compatible (with
  `prompt_cache_key`, automatic prefix caching) and Kimi (explicit
  `cache_control: { type: 'ephemeral' }` breakpoint on the system+tools
  prefix). When the stable prefix (system prompt + tool schemas) doesn't change
  within a run, iterations 2…N read it from cache cheaply. There is **no native
  Anthropic connector** — Fable/Opus/Sonnet-class models run through the
  OpenAI-compatible path. (The compiled MiniMax connector was removed on
  2026-08-31 — a Ledger-listed MiniMax model rides the OpenAI-compatible
  path like any other uncompiled service id.)
- **Existing caps.** Memory injection, conversation length, and MCP schemas are
  already bounded (see §5). The gaps are specific and enumerated below.

---

## 2. The pipeline (where tokens come from)

Single assembly path, `worker/src/run/execute/run-job.ts` →
`buildModelPrompt` + `resolveAgentTools` + `buildMcpToolset` →
`runExecutionAgentLoop` → `runAgenticLoop`.

The prompt that enters context each turn is, in order:

1. **System message** (`worker/src/run/execute/prompt.ts` `buildModelPrompt`):
   `You are <name>.` + the agent's full `systemPrompt` + a fixed static
   instruction block (date/time, tool-usage rules, channel-disambiguation
   rules, a "write like a person" style block).
2. **Memory message** — a second `system` message with injected long-term
   memories (only when there are hits).
3. **Conversation** — up to the 20 most-recent non-system thread messages.
4. **Current prompt** — appended if not already the last user message.
5. **Tool schemas** — passed alongside the messages on every inference call:
   the allowed builtin set + the MCP toolset view.
6. **Accumulated tool results** — appended as `role: 'tool'` messages as the
   loop runs, and re-sent every subsequent iteration.

---

## 3. Findings

Each finding notes location, whether it is always-on, whether it scales with
data, and the current cap (if any).

### Tier 1 — clear wins, low risk

#### F1. MCP and `delegate` tool *results* enter context uncapped

**Location:** `worker/src/run/mcp-toolset.ts` (`dispatch` returns
`result.output` with no truncation); `worker/src/run/execute/agent-loop.ts`
(the `delegate` branch returns the sub-agent's final text unbounded).
**Every other tool result is capped before it enters context:**

| Tool(s) | Effective cap before context |
|---|---|
| `web_search`, `web_fetch`, `document_read` | ~4,000 chars (`MAX_PREVIEW_LENGTH`) |
| `team_search` | ~4,000 chars |
| `http_fetch` (and HTTP-transport tools) | 12,000 chars middle-out (`MAX_RAW_BODY_CHARS`) |
| `kb_page_read` | 20,000 chars (`PAGE_BODY_CHAR_CAP`) |
| `file_read`, `file_glob`, other builtins | 32,000 chars (`truncateToolResult`) |
| **MCP tools** | **none** |
| **`delegate` sub-agent result** | **none** |

The builtin/direct path routes through `wrapTool` / `wrapBuiltinResult` in
`worker/src/run/tools.ts`, both of which call `truncateToolResult` (32k). MCP
dispatch and `delegate` skip that gate entirely. A connector that returns a
large JSON payload (or a chatty sub-agent) injects it whole, and — per F2 — it
persists across every remaining iteration.

- Always-on: no (only when the tool is called).
- Scales with data: **yes, unbounded.**
- Cap: **none.**

**Impact:** High. **Risk:** Low. **Effort:** Tiny (route both through a cap;
an MCP-specific limit smaller than 32k is reasonable since connector output is
often verbose JSON).

**✅ Resolved.** `runAgenticLoop` now truncates **every** tool result at the
single point where it enters context — `messages.push({ role: 'tool', … })` in
`worker/src/run/agentic-loop.ts` — via `truncateToolResult` (32k cap). This
catches MCP dispatch and `delegate` output, which previously had no cap. The
builtin per-tool caps in `tools.ts` still run first.

Truncation is **middle-out**: the head (~70% of the budget) and the tail (~30%)
are both kept, joined by `\n\n[... truncated N chars ...]\n\n`. A tail-only cut
discarded the second half of every oversized result, which is where "did it
finish?" lives — totals, the closing brace, the last log lines. The marker is
detected anywhere in the string, so a result already cut at its per-tool cap
passes the chokepoint unchanged and the double pass stays safe.

The per-tool caps were rebalanced at the same time (see the table above). The
web tools previously self-capped at 1,200 chars while a raw `http_fetch` body
rode the 32k chokepoint at roughly 8k tokens — a 26× gap that taught the model
to prefer the bulky tool, and every oversized result is re-billed on every
remaining iteration. `http_fetch` now caps its body at 12,000 chars in
`worker/src/run/builtin-handlers/http-fetch.ts` (which also covers the HTTP
transport in `tool-http.ts`), and the web tools sit at 4,000. A tighter
MCP-specific limit is still a possible refinement.

#### F2. Tool results persist verbatim for the rest of the run; nothing summarizes

> **Resolved (2026-08-05).** Real compaction now exists:
> `worker/src/run/context-compaction.ts` folds the elder transcript into a
> rolling work-state note (verbatim-URL sources section, closed tool groups
> only, cooldown + bounded attempts, invocations counted in run totals);
> `trimConversationToFit` is demoted to emergency fallback and the dead
> `buildCompactionPrompt` was removed. See
> `docs/plans/2026-08-05-run-budgets-context-and-research-routing.md` §8.
> Original finding kept below for context.

**Location:** `worker/src/run/agentic-loop.ts` (the `messages` array is grown
and re-sent each iteration; tool results appended as `role: 'tool'` are never
removed or condensed after use). `buildCompactionPrompt`
(`worker/src/run/context-management.ts`) — a real "summarize this history"
prompt — is **dead code with zero callers** (only referenced from a planning
doc). The loop's only reduction is `trimConversationToFit`, which **hard-drops
the oldest assistant+tool groups whole** when context crosses 85% of the
budget, with no summary left behind. There is also **no dedup**: calling the
same tool with the same args twice (both below the loop-detection threshold of
3) keeps **both** full outputs.

- Always-on: results accumulate as the run proceeds.
- Scales with data: yes.
- Cap: only whole-group front-eviction at the budget ceiling (see F3).

**Impact:** High (this is the biggest long-run quality lever). **Risk:** Medium
(summarization changes what the model sees mid-run; needs test coverage).
**Effort:** Large. Recommended as its own focused slice — see §4, item 3.

#### F3. Context budget is a hard-coded 100k, not model-aware

> **Resolved (2026-08-05).** `worker/src/run/context-window.ts` supplies a
> per-model window (small conservative map, 100k default for unknown models,
> 0.85 estimator safety factor); compaction triggers at ~80% of the effective
> window. Revisit the map as real model metadata becomes available. Original
> finding kept below for context.

**Location:** `worker/src/run/agentic-loop.ts` —
`CONTEXT_BUDGET_TOKENS = 100_000`, `CONTEXT_TRIM_THRESHOLD = 0.85`,
`CONTEXT_TRIM_TARGET = 0.75`. Trim fires at ~85k and cuts down to ~75k,
regardless of the model. Fable/Opus/Sonnet-class windows are 200k+, so we throw
away roughly half the usable context and evict the agent's early work earlier
than necessary. `packages/runtime/src/inference/model-capabilities.ts` already
knows real window sizes; nothing feeds them into the loop. The token estimator
`estimateTokens = ceil(len / 4)` drives **only** these trim decisions — never
billing (billing uses provider-reported `usage.totalTokens`), so a rough
heuristic is acceptable here.

- Always-on: yes (the ceiling governs every run).
- Scales with data: n/a (it's the ceiling).
- Cap: fixed literal, not derived from the model.

**Impact:** Medium-High. **Risk:** Low. **Effort:** Small. Note the trade-off:
a higher ceiling lets a run hold more, but each retained token is re-sent every
iteration and counts against `maxTokens`, so this pairs naturally with F1/F2.

### Tier 2 — worthwhile, more work

#### F4. No duplicate-result collapse

Covered under F2 (no dedup). A cheap, separable improvement: when an identical
`(toolName, args)` result already sits in context, replace the second result
body with a short "identical to the earlier call" reference. Loop detection
(threshold 3) and the circuit breaker already short-circuit *execution* on
repeats, but only after two full executions+appends, and neither removes
outputs already in context.

**Impact:** Medium. **Risk:** Low. **Effort:** Small.

### Tier 3 — polish / caching

#### F5. Builtin tool schemas are always inline (addressed)

> **Resolved (2026-08-31).** The registry has **82 builtin definitions**. A
> shared-channel agent resolved 49 tools at **32.4 KB ≈ 8.1k tokens** per call;
> a personal assistant resolved 81 at **51.3 KB ≈ 12.8k tokens**. The previous
> 46-definition estimate substantially understated the fixed context cost.

`resolveAgentTools` now applies authorization and temporary-context narrowing
first, then builds a two-tier, run-stable descriptor array when the remaining
set exceeds `NESSIE_BUILTIN_INLINE_TOOL_LIMIT` (default 20). A fixed list of ten
hot tools keeps full descriptions and schemas — those of the ten the agent is
actually allowed; a hot tool outside the allowed set is simply absent, never
replaced by promoting another. Every other allowed builtin keeps
its real name but advertises a curated compact summary and a permissive schema
that points the model to `tool_spec`; `tool_spec` returns the requested full
descriptions and JSON schemas as tool output. It never mutates the descriptor
array, so the provider prompt-cache prefix and the loop's one-time schema-token
estimate stay valid for the whole run. Direct calls to remembered or guessed
stub names still dispatch normally, while failed stub executions include the
exact schema for one-round-trip correction. Delegate sub-agents inherit the
same tiered view. At or below the threshold, descriptors remain byte-identical
to the original fully-inline form.

> **Amended (2026-09-22).** The hot set is no longer the fixed ten alone. A
> tool this agent was deliberately given — the project tools the run was lent,
> then every tool its policy sets `true` — also arrives in full, because a
> board-owning agent spent a `tool_spec` round trip per ticket tool before its
> first real action. Promotion runs in that priority order, in definition order
> within each group, and stops at `BUILTIN_PROMOTED_SCHEMA_BUDGET_CHARS`
> (24,000 characters of full descriptors); a grant that does not fit stays a
> stub. Measured on the current registry: a CTO-style agent granted every lent
> board tool adds about 6.9 KB (18 tools) over the fixed-set view, and the
> Agent Designer in its home DM about 15.8 KB (33 tools). `tool_spec` is
> offered only while something is still a stub. Tools a run withholds whatever
> its policy says — the to-do builtins on an agent with to-dos off, `delegate`
> on a DeepWater launch turn (`resolveWithheldRunToolIds`) — are removed before
> the view is built, so they neither spend the promotion budget nor count as a
> stub that keeps `tool_spec` offered.

Executor descriptors are also code-unit sorted by tool name so database row
order cannot vary the complete model-facing tool array.

#### F6. Two inputs bounded by count/config, not tokens

- **Agent `systemPrompt`** (`prompt.ts`) is injected verbatim with **no cap** —
  a large configured prompt is re-sent every call.
- **Conversation history** is capped at **20 messages**, not tokens
  (`loadConversation`). Twenty long messages is unbounded in token terms.

**Impact:** Low-Medium (edge cases). **Risk:** Low. **Effort:** Small.

#### F7. Cache-friendliness of the stable prefix

> **Resolved (2026-08-31).** The system anchor no longer embeds a per-run
> timestamp: the clock moved into a trailing volatile system message (after
> the memory/checkpoint injections), rounded down to the hour, so the anchor —
> persona, instructions, structural blocks — is byte-identical across runs.
> The shared-thread guidance paragraph is unconditional rather than keyed on
> the window's contents, so mixed-agent channels no longer flip anchor bytes
> either. `buildPromptCacheKey` (moved to `@nessie/runtime`
> `inference/prompt-cache.ts`) hashes model + sorted tool names + that stable
> anchor only, so OpenAI `prompt_cache_key` affinity now holds across runs of
> the same agent; the shared model client derives the same default for
> system-led utility calls (engagement decision, compaction, designer), which
> previously sent no key — on Kimi that disabled `cache_control` entirely.
> The Kimi Anthropic payload emits the stable block (tool render + first
> system message) as the sole `cache_control` breakpoint, keeps later system
> turns (memory, checkpoint, mid-run wind-down) in uncached follow-on blocks,
> and adds a sliding tail breakpoint on the last message so a multi-iteration
> run cache-reads its transcript.

- The MCP deferred view **mutates the tool list mid-run** (load/drop), which
  changes the tools portion of the cacheable prefix and rotates
  `buildPromptCacheKey` (it hashes sorted tool names). This is an inherent
  trade-off of deferral — fewer tokens, less cacheable — and is acceptable,
  not a regression. The same applies to a to-do/routing/documents block whose
  structural facts genuinely changed between runs: the anchor honestly
  differs, and the key honestly rotates with it.

---

## 4. Priority summary

| # | Optimization | Impact | Risk | Effort |
|---|---|---|---|---|
| F1 | Cap MCP + `delegate` tool results | High | Low | Tiny |
| F3 | Model-aware context budget | Med-High | Low | Small |
| F2 | Real compaction (summarize, don't drop) | High | Med | Large |
| F4 | Duplicate-result collapse | Med | Low | Small |
| F5 | Two-tier builtin schemas | Addressed | Low | Done |
| F6 | Token-cap `systemPrompt` + conversation | Low-Med | Low | Small |
| F7 | Cache-stable system prefix | Addressed | Low | Done |

### Recommended sequencing

1. **F1 + F3 first.** Both are low-risk, high-confidence, and F1 closes a real
   flood path in the connector surface just shipped. F3 is a small change that
   immediately buys headroom. F4 can ride along — it's small and complements F1.
2. **F2 as its own slice.** The biggest long-run quality win, but it changes
   what the model sees mid-run and needs dedicated test coverage (summarize old
   groups rather than dropping them; keep a compact marker so the agent knows
   history was condensed). Design the summarization budget so the summary itself
   doesn't reintroduce the cost it removed.
3. **F6 as polish.** A quick, lower-impact guard after F5's two-tier builtin
   descriptor work. (F7 landed 2026-08-31 — see its resolution note above.)

---

## 5. Appendix — current bounding model

What is **already** capped (do not regress these):

| Input | Cap | Location |
|---|---|---|
| Injected long-term memories | ≤ 5 items × ≤ 220 chars | `worker/src/run/execute/memory.ts` (`MAX_MEMORY_RESULTS`, `MAX_MEMORY_CONTEXT_LENGTH`) |
| Conversation history | 20 most-recent non-system messages | `worker/src/run/execute/prompt.ts` (`loadConversation`, `take: 20`) |
| MCP tool schemas (historical) | PA deferred; other agents inline ≤ 12 tools; ≤ 15 loaded at once | Removed by the unified catalog |
| MCP tool ordering (historical) | name-sorted descriptors, fixed allocation order | Replaced by the unified catalog snapshot |
| Most builtin tool results | 32,000 chars, middle-out | `worker/src/run/tool-util.ts` (`truncateToolResult`) |
| Web tool results (`web_search`, `web_fetch`, `document_read`) | ~4,000 chars | `worker/src/run/content-tools.ts` (`MAX_PREVIEW_LENGTH`) |
| Raw HTTP bodies (`http_fetch`, HTTP transport) | 12,000 chars, middle-out | `worker/src/run/builtin-handlers/http-fetch.ts` (`MAX_RAW_BODY_CHARS`) |
| `kb_page_read` | 20,000 chars | `worker/src/run/pa-tools/knowledge.ts` |
| Post-run memory consolidation | heuristic extraction, ≤ ~5 short memories | `packages/memory/src/consolidate.ts` |

Key constants:

- Main loop: `DEFAULT_BUDGET` = 12 iterations / 20 tool calls / 90 s /
  `maxTokens: 50_000` / `maxCostCents: 50` (`worker/src/run/agentic-loop.ts`).
- Sub-agent: `SUB_AGENT_BUDGET` = 4 iterations / 6 tool calls / 60 s /
  `maxTokens: 20_000` / `maxCostCents: 25` (`worker/src/run/delegate.ts`).
- Context ceiling: `CONTEXT_BUDGET_TOKENS = 100_000`, trim at 0.85, target 0.75
  (`worker/src/run/agentic-loop.ts`).
- Loop detection threshold 3; circuit-breaker error threshold 3.

`maxTokens` and `maxCostCents` are enforced against **provider-reported** usage;
the `len/4` estimator governs only the local context-fit trim.
</content>

### Run-scoped schema discovery (superseded)

The following paragraphs describe the removed implementation. Current behavior
is specified in [the unified catalog plan](plans/2026-09-28-unified-tool-catalog.md).

`tool_spec` resolves full builtin schemas and the current authorized executor and
loaded MCP descriptors. A terminal schema lookup must not report an approved
terminal as unavailable merely because it is not a builtin. Delegates use their
own tool view, without their parent's executor bindings; dropped MCP tools stop
being discoverable immediately. Schema lookup does not add tools or grant access.


### Integration discovery on demand (2026-09-26; superseded)

The Personal Assistant keeps integration builtin categories as summary stubs,
including explicit grants and small toolsets. Its prompt contains a short
routing hint; `tool_spec({ integration: "email" })` retrieves only that setup
guide, and `tool_spec({ names: [...] })` retrieves the next required schemas.
Guides contain public instructions and filter their tool names to the current
run. They do not inspect account state. Native permission cards and account
inventory reads remain separate authorized operations.

All PA MCP toolsets begin with find/load/drop. No provider's tool schemas are
injected just because its connector has fewer than twelve tools. The active
schema view is cleared by drop and starts empty for each new run. Earlier tool
output remains in conversation history until normal compaction; this change
makes no claim to erase that history. Other agents retain their existing
threshold and explicit-grant promotion behavior.
