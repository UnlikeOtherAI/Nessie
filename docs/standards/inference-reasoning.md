# Provider reasoning — asking for it, showing it, and giving it back

Authoritative standard for how Nessie requests a model's visible reasoning
("thinking"), streams it into the thought log, and replays it to providers
that demand it. [`AGENTS.md`](../../AGENTS.md) carries the one-line
invariant and points here; **this file is the rule**.

## The invariants

1. **Every OpenAI-shaped stream is read for both reasoning spellings.**
   `delta.reasoning_content` is DeepSeek's name, adopted by DashScope, vLLM
   and SGLang; OpenRouter normalises every upstream to `delta.reasoning`.
   `reasoningTextFromOpenAi` (`@nessie/runtime`) is the one reader, used by
   the connector and the Designer alike. A reader that knew only the first
   spelling showed no thinking on OpenRouter — the bubble sat on "Thinking…"
   until the answer landed.
2. **The thinking switch is a dialect decision made at the transport
   boundary.** `resolveReasoningDialect` maps the provider plus the Ledger
   service id — never a caller, a stored record or a model — onto one of
   four dialects, and `applyReasoningDialect` normalises every body the
   OpenAI-like connector sends, for `invoke`, `stream` **and** the raw
   `fetchCompletion` escape hatch the Designer uses:

   | dialect | when | asks for thinking with | output cap field | replays reasoning |
   |---|---|---|---|---|
   | `deepseek` | provider `deepseek`, or Ledger service `deepseek` | `thinking: { type }` | `max_tokens` (the only one DeepSeek documents) | yes, as `reasoning_content` |
   | `dashscope` | Ledger service `alibaba` (Alibaba Cloud Model Studio) | `enable_thinking` | unchanged | yes, as `reasoning_content` |
   | `mistral` | a Ledger service whose id's first segment is `mistral` (`mistral`, a future `mistral-eu`) | `reasoning_effort`, mapped per model — see [Mistral](#mistral) | `max_tokens` (the only one Mistral documents) | yes, as a `thinking` content chunk |
   | `openai` | everything else (OpenAI, OpenRouter, xAI, Z.ai…) | `reasoning_effort` alone | unchanged | no — `reasoning_content` is stripped from assistant messages, because OpenAI rejects a message carrying an unknown field |

   Ledger's own `openai` service is the exception for model turns: they go
   over Responses (`reasoning: { effort, summary: 'auto' }`, `max_output_tokens`),
   because current GPT models refuse function tools on chat/completions. Only
   its `fetchCompletion` passthrough stays on this table's `openai` dialect.

   DeepSeek also omits `prompt_cache_key` at this same transport boundary,
   including automatic system-prefix hints and explicit raw bodies. The
   [DeepSeek chat contract](https://api-docs.deepseek.com/api/create-chat-completion/)
   does not define that OpenAI request field; cache hints remain unchanged for
   the other dialects. Stream usage options, temperature, tools and tool choice
   use DeepSeek's documented chat fields.

   While thinking is enabled, `reasoning_effort` follows the mapped
   `Agent.effort` ([tech-and-run-budgets.md](tech-and-run-budgets.md)); DeepSeek
   documents that it maps `medium` to `high` itself. **No provider
   standardises these levels and none offers an endpoint that lists what a
   model accepts** — OpenAI takes `low/medium/high` (+`xhigh`, `minimal`,
   `none` on newer models only), DeepSeek `low/high/max`, DashScope
   `enable_thinking` plus `thinking_budget` on some families and
   `reasoning_effort` on others, OpenRouter a `reasoning.effort` it maps per
   upstream, Ollama a boolean `think` with `low/medium/high` on a handful of
   models, Anthropic `output_config.effort` (`low` to `max`). Nessie's
   vocabulary is therefore the standard: `Agent.effort` is
   `none | low | medium | high | xhigh | max`, it reaches the connector
   unchanged, and each connector spells it for its provider: OpenAI Responses
   and Claude (`ledger-claude.ts`, where `none` runs at `low`) take every
   level, DeepSeek and Mistral their own subsets, and a generic
   OpenAI-compatible chat endpoint or a local server gets `high` for `xhigh`
   and `max`, which it would reject. The only per-model
   discovery in the estate is Ollama's `thinking` capability flag from
   `/api/show`, which decides whether `think` is sent at all.
   **`none` requests the off switch where the provider supports it.** On the current Claude wire it uses `low`; elsewhere: DeepSeek gets `thinking.type: disabled`,
   DashScope `enable_thinking: false`, Ollama `think: false`, Codex no
   `reasoning` object, and no dialect ever sends the literal `none` as an
   effort, because OpenAI's older reasoning models reject it — except Mistral,
   whose documented off switch *is* `reasoning_effort: none`, sent only to a
   model that documents it.
3. **Thinking is requested only where a person can see it.** A streamed,
   non-JSON turn feeds the run's thought log, so it runs with thinking on. A
   silent utility call — compaction, checkpoint notes, delegates, JSON
   extraction — runs in the provider's non-thinking mode. This is not only
   economy: DashScope serves thinking **only on a stream** ("parameter
   `enable_thinking` must be set to false for non-streaming calls") and
   refuses JSON mode with thinking on ("Json mode response is not supported
   when enable_thinking is true"), so a hybrid model that defaults to thinking
   would otherwise reject every utility call. When DashScope thinking is off,
   the transport also omits `reasoning_effort`; sending a positive effort with
   `enable_thinking: false` caused the Qwen 3.8 27B follow-up review to fail
   after its requested document had already been saved. This applies to silent
   calls, streamed JSON and explicit effort `none`, including raw Designer
   bodies. It does not change the configured effort or switch models. See the
   [Model Studio Chat API](https://www.alibabacloud.com/help/en/model-studio/qwen-api-via-openai-chat-completions)
   for thinking and effort parameters.
4. **A turn's reasoning travels with its assistant message.** The connector
   returns `reasoningText`; the stage carries it out as `finalReasoning`; the
   agentic loop stores it as `reasoning` on the assistant `ProviderMessage`
   it pushes (tool-call turns and the empty-output recovery turn alike); the
   mapper puts it on the wire as `reasoning_content`; the dialect keeps or
   strips it. DeepSeek is explicit: once a request carries `tools`, "the
   `reasoning_content` must be fully passed back to the API in all subsequent
   requests — even for turns where the model did not perform a tool call",
   else HTTP 400. Reasoning is redacted with the same secret scanner as the
   reply (`redactMessageContent`), because it is derived from the same tool
   output. The zod mirror (`ProviderMessageSchema`) admits the field as
   optional so a crash checkpoint written before it existed still parses.
5. **The personal DeepSeek lane thinks too.** It used to pin
   `thinking: disabled` precisely because the transcript carried no
   `reasoning_content`; with replay in place the compiled `deepseek`
   connector owns one dialect for the direct and the Ledger-routed key alike,
   and the only thing the personal lane adds is the pinned egress
   (`safeFetch`) every direct DeepSeek key gets.
6. **Codex asks for summaries.** The Responses API streams
   `reasoning_summary_text.delta` only when the request carries
   `reasoning.summary`, so the Codex connector sends `summary: 'auto'`;
   without it a Codex agent's bubble never filled.

## The local lane

A local Ollama agent thinks under the same rule. The worker sets `thinking:
true` on the sealed attempt for a live, shown turn whose effort is not
`none`, and leaves it off for silent utility calls; the host sends Ollama
`think: true` only when the attempt asks **and** the model advertises the
`thinking` capability, because Ollama refuses the switch on a model without
it. Thinking streams back as `reasoning_text.delta` frames — the same
vocabulary as a cloud connector, so the thought log needs no local special
case — and the receipt carries the joined `reasoning`, which the loop replays
to Ollama as the assistant message's `thinking` field on a tool round. Both
fields are optional on the wire so an older host and an older server keep
reading each other. Ollama's per-model levels are not sent: too few models
accept them and nothing discovers which, so on this lane effort collapses to
on or off ([local-ollama-agents.md](local-ollama-agents.md)).

An OpenAI-compatible server on the executor (Strata,
llama.cpp, vLLM) is the one local server that *does* take a level, and it
thinks at its own default unless told — Strata's Qwen chat template defaults
to `xhigh`, which on a tool-using turn ran out the attempt's five minutes. So
the sealed attempt also carries `reasoningEffort` (`low | medium | high`, the
connector mapping of `Agent.effort`) beside `thinking`, and for a model
whose server's chat template takes `enable_thinking` the host sends either
`reasoning_effort` on a shown turn or `chat_template_kwargs: { enable_thinking:
false }` on a silent one; any other model gets neither, since its server may
refuse the fields. Both are the executor transport's decision
(`openai-local-chat.ts`), never the worker's.

## Provider-specific behavior

### Chat tool arguments and synthetic diagnostics

The OpenAI-shaped connector accepts a tool call only after receiving a complete
object JSON argument value, a nonempty call ID and function name, and the
`tool_calls` finish reason. A streamed tool turn also requires `[DONE]`.
Text-only, reasoning-only and usage-only streams require both a finish reason
and `[DONE]` too; EOF alone is never a successful completion. A finish reason
such as `length` remains available to the caller when the transport completes.
Interleaved calls assemble by their integer index; mixed text/tool chunks feed
both paths in their original order. Duplicate call IDs, changing identities,
missing or invalid indices, malformed data frames, non-object arguments,
early EOF and output-limited tool turns fail before handlers receive a call.
SSE comments and named ping events are framed separately from chat JSON.
There is no `_raw` fallback and no malformed-argument conversion to `{}`.
An explicit `{}` remains valid. Empty argument strings remain rejected until
completed exact-route evidence establishes a legitimate provider convention.

`OpenAiProtocolError` carries a structural code. The connector wraps it as a
`ProviderInvocationError` whose `providerCode` is `openai_protocol_<code>`;
received usage and the terminal finish reason survive rejection. Unknown usage
remains absent. Argument validation does not authorize retry or redispatch.
Call-free incomplete streams use `incomplete_stream`; tool turns retain
`incomplete_tool_call`. A missing terminator has capture outcome
`incomplete_transport`, a terminator without a finish reason is a
`protocol_error`, and a read exception is a `transport_error` with safe code
`openai_transport_interrupted`. Read failures retain observed usage and finish
facts without copying an untrusted error message or mutating its object.
Both streamed and nonstreamed chat responses use fatal UTF-8 decoding. Invalid
or truncated byte sequences fail as `malformed_frame` before argument parsing;
they never become replacement characters inside a tool argument. One decoder
tracks the full SSE stream, including its single leading BOM. Earlier complete
usage frames survive a later byte error even in the same network chunk.

The machine-only `providerProtocolCapture` request option supports the fictional
reliability suite through a local callback. Only the trusted server adapter may
construct it from a compiled manifest, with purpose
`agent-reliability-synthetic-bank-v1`, a 64-hex bank hash and code-owned synthetic
tool names. It is never deserialized from client JSON, read from ordinary
metadata or sent to a provider. The server binds each callback to its campaign,
dispatch and exact turn request ID. Scripted unit tests exercise this seam;
they do not constitute captured provider evidence.

Capture contains tool indices, identity presence, allowlisted names, argument
presence and exact fragments, plus terminal completion, usage and failure
facts. It never records prompts, headers, credentials, ordinary output,
reasoning or raw malformed frames. Limits are 64 names of at most 128
characters, 256 fragments, 8 KiB per fragment and 64 KiB of argument text.
Omitted or oversized data marks capture incomplete; a terminal record remains
available after the fragment cap. Callback failures do not affect inference.
Capture does not change argument values or emitted stream ordering.

The focused scripted regressions are `provider-protocol-capture.test.ts`,
`chat-stream-tool-deltas.test.ts`, `usage-cache.test.ts` and the independent
provider argument conformance corpus. Run them through the runtime Turbo gate;
paid exact-route capture remains a separate server-owned acceptance step.
Completion, cached-usage and bound-identity regressions and the documented
provider limits are in [stream completion](../testing/provider-stream-completion.md).

### Mistral

Sources: [reasoning](https://docs.mistral.ai/capabilities/reasoning/) and the
[chat completions schema](https://docs.mistral.ai/api/), read 2026-11-10.
`mistral-dialect.ts` holds the request side; `openai-content-chunks.ts` the
response side.

- **Effort is per model, in one table keyed by model-id prefix.** Mistral
  Small 4 (`mistral-small-2603`) documents `high` and `none`; a shown turn
  sends `high` whatever level the agent asked for, a silent call, JSON call or
  effort `none` sends `none`. Mistral Large 4 (`mistral-large-4-0`)
  documents `low|medium|high` and "does not accept `none`, `minimal`,
  `xhigh`, or `max`"; a shown turn sends the agent's level (`high` when
  unset), a silent call its lowest level, `low`, because it has no
  non-thinking mode. Ministral (`ministral-8b-2512`) documents no reasoning
  and gets no effort. **Any other Mistral model gets no `reasoning_effort`**
  and runs at its own default: no value is accepted by every model, and what
  the API does with a refused value is not documented.
- **Replies are read in both shapes.** With reasoning on, `content` is a list
  of `{ type: 'text', text }` and `{ type: 'thinking', thinking: [{ type:
  'text', text }] }` chunks, on the message and on each streamed delta; with
  `none` it is a string. The shared reader feeds thinking chunks to
  `reasoningText` / `reasoning_text.delta` and text chunks to the content,
  for every dialect, since the shape is structural. An unknown chunk type is
  `invalid_chunk`, never dropped text. `contentTextFromOpenAi` is exported
  beside `reasoningTextFromOpenAi` for the Designer's own stream reader.
- **Reasoning is replayed as a chunk** ("Do not strip ThinkChunk from
  assistant messages before replaying them"): an assistant message carrying
  reasoning goes out with `content: [thinking, text]` on every call, silent
  ones included, and never with `reasoning_content`. Ministral receives none.
- **Historical turns without reasoning stay plain assistant text.** Unlike
  DeepSeek, Mistral documents no rule that every earlier assistant turn carry
  reasoning, so nothing is fabricated and nothing is quoted as context.
- **Fields Mistral does not define never travel**: `max_completion_tokens`
  becomes `max_tokens`; `stream_options`, `reasoning_content`, `thinking`
  and `enable_thinking` are removed. `prompt_cache_key`, `tool_choice`,
  `response_format` and `temperature` are documented and stay.
- **Tool call ids.** The current docs state no format (their example,
  `D681PevKs`, has the nine-alphanumeric shape older Mistral models
  required). An id already in that shape passes unchanged; any other id —
  application-prepared exchanges carry Nessie-made ones — is mapped
  deterministically from its SHA-256 onto nine base-62 characters, on the
  call and its result alike, so pairing survives.

**Verified by scripted tests only** (`mistral-dialect-wire.test.ts`, in the
`test:provider-compatibility` gate): emitted bodies for an agent tool round,
a silent utility call, a JSON call and a raw Designer body; stream decoding of
chunk lists, including thinking across frames and an SSE frame split across
network reads; non-streamed chunk lists; tool-call deltas beside thinking.
**Still needs a live replay through Ledger's `mistral` service**: that each
emitted body is accepted (unknown-field strictness included), that a replayed
thinking chunk is accepted on a tool round, that a stream reports `usage`
without `stream_options` (else metering sees none), that Nessie-made ids are
needed or harmless, and what Small 4 does with effort omitted.

### Kimi continuation ordering

Only leading system messages are hoisted into the Messages API's top-level
`system` field. Once the conversation has started, application instructions
(completion review, empty-response recovery and budget wind-down) stay at their
chronological position, in a user-role `<system_instruction>` text block. This
is a transport representation of the application instruction, not a new human
request or a permission grant. Initial policy and tool availability stay intact.

Hoisting a correction after an assistant answer left that answer as the last
wire message. The endpoint treated it as an assistant prefill and returned an
empty `end_turn` (seven output tokens), including on the recovery attempt.
A live comparison on 2026-09-25 reproduced that result; preserving the
continuation as the final turn produced the requested tool call. Request
mapping lives in `anthropic-messages.ts`, separately from response decoding in
`anthropic-protocol.ts`. Cache breakpoints remain on the stable leading
system block and the transcript tail. Both streaming and non-streaming tests
cover continuation, one tool call, its result and completion.

See the [Messages API prefill contract](https://platform.claude.com/docs/en/build-with-claude/working-with-messages).

### Other provider continuations

For OpenAI Responses in JSON object mode, the connector puts a short
developer instruction in `input`. OpenAI checks that field for an explicit
JSON request. A completion review can name the format only in the leading
system prompt, which maps to the separate `instructions` field. The evidence
and tool history keep their original content and order.

The Codex Responses adapter also keeps only leading system context in top-level
`instructions`; later application corrections remain ordered `developer`
input items, matching Codex's runtime context updates. Hoisting them would lose
their position relative to the assistant answer and completed tool results.
The [Responses message roles](https://developers.openai.com/api/docs/guides/prompt-engineering)
support this representation without reducing instruction priority.

OpenAI Chat Completions, OpenRouter, DashScope, Grok, DeepSeek and local Ollama
preserve message order. The Vercel Anthropic route needs the application
instruction representation below. Transport tests cover correction placement,
tool availability and returned tool calls; Ollama also retains prior reasoning.
These are protocol tests, not a claim that every hosted model was live-tested.

### Vercel Anthropic continuation instructions

For the declared `openai-compatible` / `vercel` service and an
`anthropic/` model, only leading system messages remain wire system messages.
An existing system message after the conversation starts stays in its original
position inside a user-role protocol container, explicitly labelled
`<nessie_application_instruction source_role="system">`. This identifies a
Nessie application instruction, not a human message. Its exact source text is
retained. Other services and Vercel models keep their existing representation.

This prevents the gateway from hoisting a completion correction or output
recovery instruction and leaving the preceding assistant answer as a prefill.
Haiku 5.5 rejects assistant prefill even without thinking, as documented in its
[migration guide](https://platform.claude.com/docs/en/models/haiku-5-5/migration-guide#replace-assistant-prefill).
The retained FullSend error followed a successful completion review and then
a main continuation. It did not retain the exact wire role list; the source
path and emitted-body regression fixture establish the repair mechanism.

The transport never appends a made-up user turn, invents continuation text,
or re-roles assistant/tool content. A transcript ending in a genuine assistant
prefill with no later application instruction is not padded. Source
`ProviderMessage` objects and their provenance remain unchanged; tool call IDs,
tool results and ordering survive. Normalization happens before wire receipt
hashing in the common request function, covering main/worker inference,
silent and JSON utilities, follow-up review and raw Designer requests.

The focused `test:provider-compatibility` gate inspects these final emitted
bodies with synthetic data. Real model acceptance, a successful repeated task
and the saved side effects still require the separately authorized live replay.

### Provider limitations

- **Kimi for Coding** uses native Messages `tools`, `tool_use` and
  `tool_result` blocks. Provider call IDs and reasoning text survive tool
  rounds through the normal checkpointed assistant message. Its endpoint
  accepts replayed thinking text without a signature (verified with the
  connected personal subscription on 2026-09-25). Tools are no longer XML
  instructions in the system prompt, and text that resembles a tool call
  never executes. Native streamed arguments also reach the tool-delta lane.
  For direct `k3` and `k3-256k`, thinking stays enabled even on utility
  calls, with low effort when none was requested: disabling it serves K2.8
  instead of the selected K3. Other Kimi utility calls disable thinking; streamed main
  turns keep provider thinking unless effort is `none`, the request is JSON,
  or forced tool choice requires it off. The cloud graph honors the caller's
  stream setting, so completion reviews use this utility path as intended.
- **OpenRouter's `reasoning_details` blocks are not replayed.** Omitting them
  loses reasoning continuity across a tool round on some upstreams; it does
  not fail the request.
- **Persisted conversation messages do not contain exact provider reasoning.**
  A new run rebuilds its conversation from visible `Message` rows, including
  model replies, card posts and application notices. It must not invent
  `reasoning_content` for those rows: DeepSeek rejects a thinking-mode request
  with tools when an earlier assistant turn has no such content. The source
  adapter marks these rows as historical context. Only for DeepSeek thinking
  requests with offered tools or replayed tool calls, the transport quotes their complete text as user-role
  context with an explicit context-only label. Typed application notices use
  their own label; older rows without provenance use the generic assistant
  label. No other dialect or non-thinking request changes representation.
  This also applies during finalization when new tools are disabled but earlier
  tool calls remain in the transcript.
  Assistant tool rounds carrying exact provider reasoning keep their assistant
  role and tool-call/result pairing. Application-prepared tool exchanges and
  retained terminal answers can lack reasoning even inside a current run or
  saved working context. DeepSeek receives those turns as labelled JSON context
  too, with their complete call arguments, result content and call IDs in order.
  Matching results become context turns so no orphaned tool message remains.
  No reasoning is fabricated, no tool is re-executed, and the source transcript
  is unchanged. The per-run thought log is not used to reconstruct missing
  reasoning. The model-discovery wire gate covers prepared multi-call exchanges,
  terminal context, actual reasoning and finalization without offered tools.

## Where the reasoning is shown

The worker's `ThinkingRecorder` coalesces `reasoning_text.delta` into
`run_thinking_chunks` rows and `stream.reasoning` SSE events; the admin's
thinking bubble and the thought-process dialog read those
([agent-voice.md](agent-voice.md) for the bubble's place in the feed). The
Agent Designer streams its own `reasoning.delta` events from the same reader.
A provider that streams nothing under either spelling shows an empty bubble
by design — the bubble is the honest signal that a run is in flight.

## Ledger's part

Ledger's raw proxy (`/v1/:serviceId/chat/completions`) is byte-for-byte
pass-through in both directions: the request body, including the dialect's
switch and any replayed `reasoning_content`, reaches the provider unchanged,
and the provider's SSE frames — reasoning deltas included — reach Nessie
unchanged, with usage metered off the frames in flight. Nessie therefore
speaks each service's own dialect; Ledger does not translate, and adding a
service to Ledger that speaks a fifth dialect means adding it here.
