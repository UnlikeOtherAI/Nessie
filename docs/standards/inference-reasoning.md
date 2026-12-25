# Provider reasoning — asking for it, showing it, and giving it back

Authoritative standard for requesting, streaming, and replaying model reasoning ("thinking"). [`AGENTS.md`](../../AGENTS.md) points here.

## The invariants

1. **Read both OpenAI reasoning spellings.** `reasoningTextFromOpenAi` (`@nessie/runtime`, shared by connector + Designer) reads `delta.reasoning_content` (DeepSeek, DashScope, vLLM, SGLang) and `delta.reasoning` (OpenRouter).
2. **Dialect switch at transport boundary.** `resolveReasoningDialect(provider, ledgerServiceId)` maps strictly from provider + Ledger service ID (never caller, stored record, or model); `applyReasoningDialect` normalizes `invoke`, `stream`, and raw `fetchCompletion` (Designer):

| Dialect | When | Thinking field | Output cap | Replay reasoning |
| --- | --- | --- | --- | --- |
| `deepseek` | provider or Ledger service `deepseek` | `thinking: { type }` | `max_tokens` | yes, as `reasoning_content` |
| `dashscope` | Ledger service `alibaba` | `enable_thinking` | unchanged | yes, as `reasoning_content` |
| `mistral` | Ledger service ID first segment `mistral` (`mistral`, `mistral-eu`) | `reasoning_effort` per model ([Mistral](#mistral)) | `max_tokens` | yes, as `thinking` content chunk |
| `openai` | all others (OpenAI, OpenRouter, xAI, Z.ai, …) | `reasoning_effort` only | unchanged | no (strip `reasoning_content`) |

   - **Exception:** Ledger `openai` model turns use Responses (`reasoning: { effort, summary: 'auto' }`, `max_output_tokens`) since current GPT models reject function tools on chat/completions. Only `fetchCompletion` uses the `openai` table row.
   - **DeepSeek:** omit `prompt_cache_key` (incl. auto system-prefix hints + raw bodies; [DeepSeek chat contract](https://api-docs.deepseek.com/api/create-chat-completion/)). Keep cache hints on other dialects. Stream usage, temperature, tools, tool choice use DeepSeek chat fields.
   - **Effort mapping:** `Agent.effort` is `none | low | medium | high | xhigh | max` ([tech-and-run-budgets.md](tech-and-run-budgets.md)), passed unchanged; connectors map it:
     - OpenAI Responses & Claude (`ledger-claude.ts`, where `none` runs at `low`): all levels.
     - DeepSeek (`low/high/max`; server maps `medium` -> `high`), Mistral: own subsets.
     - Generic OpenAI-compatible chat / local server: clamp `xhigh`/`max` -> `high`.
     - Ollama: only `thinking` capability flag from `/api/show` is discovered estate-wide.
   - **`none` disables thinking where supported:** DeepSeek `thinking.type: disabled`; DashScope `enable_thinking: false`; Ollama `think: false`; Codex omit `reasoning`; Claude `low`; never send literal `reasoning_effort: "none"` **except** Mistral models that document it.
3. **Request thinking only where visible.** Streamed non-JSON turns enable thinking. Silent utility calls (compaction, checkpoint notes, delegates, JSON extraction, streamed JSON, explicit `none`, raw Designer bodies) run non-thinking.
   - DashScope requires `enable_thinking: false` on non-streaming calls and JSON mode, and **must omit `reasoning_effort`** when `enable_thinking: false` (positive effort + false fails, e.g. Qwen 3.8 27B; [Model Studio Chat API](https://www.alibabacloud.com/help/en/model-studio/qwen-api-via-openai-chat-completions)). Does not mutate configured effort or model.
4. **Reasoning travels with its assistant message.** Connector `reasoningText` -> stage `finalReasoning` -> loop pushes `ProviderMessage.reasoning` (tool-call + empty-output recovery turns) -> mapper emits `reasoning_content` -> dialect keeps/strips. DeepSeek returns HTTP 400 if any assistant turn lacks `reasoning_content` once `tools` is present (even non-tool turns). Redact via `redactMessageContent`; `ProviderMessageSchema` keeps field optional for older crash checkpoints.
5. **Personal DeepSeek thinks too.** Compiled `deepseek` connector owns one dialect for direct and Ledger-routed keys; personal lane only adds pinned egress (`safeFetch`).
6. **Codex requests summaries.** Codex Responses sends `reasoning.summary: 'auto'` so `reasoning_summary_text.delta` streams.

## The local lane

- **Ollama** ([local-ollama-agents.md](local-ollama-agents.md)): worker sets sealed-attempt `thinking: true` on live shown turns with effort != `none` (off on silent calls). Host sends `think: true` only if requested **and** model advertises `thinking` capability. Streams back as `reasoning_text.delta`; receipt carries joined `reasoning`; loop replays assistant `thinking` on tool rounds. Both wire fields optional for skew compat. Effort collapses to on/off.
- **Executor OpenAI-compatible (Strata, llama.cpp, vLLM):** sealed attempt also carries `reasoningEffort` (`low | medium | high`, mapped from `Agent.effort`) beside `thinking`. For models whose server chat template accepts `enable_thinking` (Strata Qwen defaults to `xhigh`), `openai-local-chat.ts` (never worker) sends `reasoning_effort` (shown) or `chat_template_kwargs: { enable_thinking: false }` (silent); others get neither.

## Provider-specific behavior

### Chat tool arguments and synthetic diagnostics

- **Completion strictness:** tool calls require complete object JSON args, nonempty call ID + function name, and `tool_calls` finish reason. Streamed tool, text-only, reasoning-only, and usage-only streams ALL require both finish reason and `[DONE]` (EOF alone never succeeds; finish reasons like `length` remain exposed).
- Interleaved calls assemble by integer index; mixed text/tool chunks keep order. Reject duplicate call IDs, changing identities, missing/invalid indices, malformed frames, non-object args, early EOF, output-limited tool turns before handlers run.
- SSE comments & named ping events frame separately from chat JSON. No `_raw` fallback; never coerce malformed args to `{}` (explicit `{}` valid; empty arg strings rejected).
- **Error codes:** `OpenAiProtocolError` wrapped in `ProviderInvocationError` with `providerCode: openai_protocol_<code>`; preserves received usage + terminal finish reason (unknown usage stays absent). Never authorizes retry/redispatch.
  - Call-free incomplete stream: `incomplete_stream`
  - Tool turn incomplete: `incomplete_tool_call`
  - Missing terminator: capture outcome `incomplete_transport`
  - Terminator without finish reason: `protocol_error`
  - Read exception: `transport_error`, safe code `openai_transport_interrupted` (preserves observed usage/finish, never copies untrusted message/mutates object).
- **UTF-8:** fatal decoding on streamed + nonstreamed chat responses; invalid/truncated bytes fail as `malformed_frame` before arg parsing (no replacement chars). Single decoder tracks full SSE stream incl. single leading BOM; earlier complete usage frames survive later byte error in same chunk.
- **`providerProtocolCapture` (machine-only):** trusted server adapter only, from compiled manifest; purpose `agent-reliability-synthetic-bank-v1`, 64-hex bank hash, code-owned synthetic tool names; bound to campaign, dispatch, turn request ID. Never deserialized from client JSON, ordinary metadata, or sent to provider.
  - Records: tool indices, identity presence, allowlisted names, arg presence/exact fragments, completion, usage, failure facts. Never records prompts, headers, credentials, ordinary output, reasoning, or raw malformed frames.
  - Caps: 64 names (<=128 chars), 256 fragments, 8 KiB/fragment, 64 KiB arg text. Truncation marks incomplete (terminal record kept). Callback errors cannot affect inference or ordering.
- Regressions: `provider-protocol-capture.test.ts`, `chat-stream-tool-deltas.test.ts`, `usage-cache.test.ts`, provider arg conformance corpus (runtime Turbo gate); limits in [stream completion](../testing/provider-stream-completion.md). Paid exact-route capture is separate server acceptance.

### Mistral

Sources: [reasoning](https://docs.mistral.ai/capabilities/reasoning/), [chat completions schema](https://docs.mistral.ai/api/) (read 2026-11-10). Request: `mistral-dialect.ts`; response: `openai-content-chunks.ts`.

- **Effort table (by model-id prefix):**
  - `mistral-small-2603`: shown -> `high`; silent/JSON/`none` -> `none`.
  - `mistral-large-4-0`: shown -> agent level (default `high`; rejects `none`/`minimal`/`xhigh`/`max`); silent -> `low`.
  - `ministral-8b-2512`: no reasoning, omit `reasoning_effort`.
  - Unknown Mistral model: omit `reasoning_effort`.
- **Response shapes (all dialects):** `content` may be string or list of `{ type: 'text', text }` + `{ type: 'thinking', thinking: [{ type: 'text', text }] }` chunks (message + streamed delta). Unknown chunk -> `invalid_chunk` (never dropped). Exports `contentTextFromOpenAi` beside `reasoningTextFromOpenAi` for Designer.
- **Replay:** assistant messages with reasoning send `content: [thinking, text]` on every call (incl. silent), never `reasoning_content` (Ministral gets none). Historical turns without reasoning stay plain text (no fabrication).
- **Strip unsupported fields:** `max_completion_tokens` -> `max_tokens`; remove `stream_options`, `reasoning_content`, `thinking`, `enable_thinking`. Keep `prompt_cache_key`, `tool_choice`, `response_format`, `temperature`.
- **Tool call IDs:** 9-char alphanumeric pass through; others map deterministically via SHA-256 to 9 base-62 chars (on both call and result).
- **Status:** scripted-only (`mistral-dialect-wire.test.ts` in `test:provider-compatibility`). Live replay via Ledger `mistral` still needed for: unknown-field strictness, replayed thinking chunk on tool round, stream `usage` without `stream_options`, Nessie-made IDs, Small 4 default when effort omitted.

### Kimi continuation ordering

- `anthropic-messages.ts` (separate from decoder `anthropic-protocol.ts`) hoists only **leading** system messages into top-level `system`. Later application instructions (completion review, empty-response recovery, budget wind-down) stay in place as user-role `<system_instruction>` text blocks (transport form only; not human requests or grants).
- Prevents trailing assistant message being treated as prefill (which yielded empty `end_turn`, 7 output tokens). Cache breakpoints stay on stable leading system block + transcript tail. See [Messages API prefill contract](https://platform.claude.com/docs/en/build-with-claude/working-with-messages).

### Other provider continuations

- **OpenAI Responses JSON object mode:** inject short `developer` instruction in `input` (OpenAI checks `input`, not top-level `instructions`, for explicit JSON request). Preserve evidence/tool history and order.
- **Codex Responses:** only leading system context goes in `instructions`; later corrections stay ordered `developer` input items ([Responses message roles](https://developers.openai.com/api/docs/guides/prompt-engineering)).
- OpenAI Chat Completions, OpenRouter, DashScope, Grok, DeepSeek, Ollama preserve message order. Vercel Anthropic uses wrapper below.

### Vercel Anthropic continuation instructions

- Declared `openai-compatible` / `vercel` service + `anthropic/` model: only leading system messages stay wire `system`. Later system messages stay in place inside user-role `<nessie_application_instruction source_role="system">` with exact source text (prevents prefill rejection, e.g. Haiku 5.5; [migration guide](https://platform.claude.com/docs/en/models/haiku-5-5/migration-guide#replace-assistant-prefill)).
- Never invent user turns, continuation text, or re-role assistant/tool content; genuine trailing assistant prefill is unpadded. Source `ProviderMessage` + provenance + tool IDs/results/order unchanged. Normalized before wire receipt hashing in common request fn (covers main/worker, silent/JSON utilities, follow-up review, raw Designer).
- Verified synthetically in `test:provider-compatibility`; live replay still required.

### Provider limitations

- **Kimi for Coding:** native Messages `tools`, `tool_use`, `tool_result`; reasoning text replays unsigned across tool rounds (XML tools removed; tool-like text never executes). Direct `k3` / `k3-256k` keep thinking enabled even on utility calls (`low` effort if unset), since disabling serves K2.8. Other Kimi utility calls disable thinking; streamed main turns keep thinking unless effort `none`, JSON, or forced tool choice requires off.
- **OpenRouter:** `reasoning_details` blocks not replayed (may lose cross-round reasoning on some upstreams; does not fail).
- **Persisted messages lack exact provider reasoning:** never fabricate `reasoning_content` or reconstruct from thought log. On **DeepSeek thinking requests** with offered tools or replayed tool calls (incl. finalization with earlier tool calls still in transcript), quote historical rows (marked as historical context), application-prepared tool exchanges, and retained terminal answers without reasoning as labelled user-role JSON/context turns (complete call args, result content, call IDs in order; typed notices keep own label, legacy rows use generic assistant label; matching results become context turns to avoid orphans). Assistant tool rounds with real reasoning keep assistant role + pairing. Covered by model-discovery wire gate.

## Where the reasoning is shown

- Worker `ThinkingRecorder` coalesces `reasoning_text.delta` -> `run_thinking_chunks` rows + `stream.reasoning` SSE events.
- Admin thinking bubble & thought-process dialog read those ([agent-voice.md](agent-voice.md)). Designer emits `reasoning.delta` from same reader.
- Empty bubble while running is intentional when provider emits no reasoning under either spelling.

## Ledger's part

- `/v1/:serviceId/chat/completions` is byte-for-byte pass-through in both directions (body + dialect switch + replayed `reasoning_content` out; SSE frames + reasoning deltas in; usage metered in flight).
- Ledger does not translate; adding a 5th dialect requires updating this standard.
