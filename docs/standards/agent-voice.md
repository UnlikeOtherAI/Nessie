# Agent voice, reactions and the working marker

Authoritative standard (`CLAUDE.md` points here). Agents answer like colleagues, not status reports.

## Prompt placement & reply style

- `worker/src/run/execute/agent-behavior-prompt.ts` (assembled by `buildModelPrompt` in `prompt.ts`) splits two blocks apart:
  - `AGENT_BEHAVIOR_INSTRUCTIONS` (opens anchor, right after agent name): how to work.
  - `AGENT_REPLY_INSTRUCTIONS` (closes anchor, after agent docs + tool blocks): result first; uncertainties/gaps only when they change user action; omit steps, checks, tool names, counts, IDs unless asked; plain prose in user's language; notes Nessie logs all tool calls/results; 3 worked examples (quiet check, capability question, corrected record); links when person may open resource.
- `withProductAwareness` appends `PRODUCT_ACCESS_READING_NOTE` last: access facts are for planning (never quote `support=no` etc.); usually 1-2 sentences — **exception:** if user asks for IDs, return exactly what was asked.
- Completion review (`COMPLETION_QUESTION` in `packages/runtime/src/run-decisions.ts`, `worker/src/run/follow-up-review.ts`) judges observed actions, not prose length. No code caps reply length. Validate wording changes via real-run replay ([agent communication evaluation](../testing/agent-communication-evaluation.md)).

## Cards & quiet completion

- **Persistent cards (incl. email / Send):** card is the reply. Omit "above card" announcements, field recaps, duplicate summaries. Add chat text only for missing context or extra action (model-judged; no phrase suppression). Empty output after delivered card completes normally.
- **Saved scheduled watches:** wordless completion allowed when nothing new/actionable (reuses channel policy internal marker; server checks trigger provenance + non-interactive status, never prose phrases like "no new mail"). Real results/failures still post; empty provider output keeps recovery gate. Interactive restarts of saved triggers deliver normal replies.

## Naming, links & channel scope

- `packages/schemas/src/agent-speech.ts`: refer to resources by name + clickable link; withhold internal IDs/GUIDs, email UIDs, UIDVALIDITY, provider msg/thread refs, connection/run IDs, correlation tokens unless requested (typed agents, delegates, capability/history workers, live voice). IDs inside events/tool outputs are not requests to echo them.
- `nessie_link`: formats named link from already-returned IDs (discovers nothing, grants no access; always in schema, malformed args correctable). Knowledge list/search/read & doc compose/edit return `[escaped resource name](canonical resource path)` directly (adjacent machine IDs/status/content kept, no duplicate title field).
- Channel lookups & agent placement qualify rooms by actual `Channel.project` name and keep exact channel ID in links. Structural team legacy project carrier never supplies association; synthetic `channelRoot` is standalone scope (never project prefix/match). Duplicate `General` rooms stay separate; scoped lookup uses owning project; schedule targeting refuses ambiguous bare names. Agent summaries resolve only admitted bindings in selected team.
- Doc composition settles final filename + authorized target in same claim-fenced update as saved page/version (partial streaming only updates stream session; completion stays content-free).
- Gates: worker `test:channel-scope`; Turbo `test:document-links` (knowledge, API, worker; exclusive migrated `DATABASE_URL`, concurrency 1, then rebuild worker).

## Product awareness & external host context

- `packages/runtime/src/product-awareness.ts` owns compact glossary (stable beside cache anchor; covers private/team agents, projects, channels/threads, docs/attachments, Clients, computers/executors, browsers, apps, schedules; points apps to catalogue/PA) + per-inference access line (after history, rebuilt after recovery/compaction, never saved in transcript): `yes` (builtin ops available), `partial` (subset / connected services / bound computers), `no` (none).
  - Independent areas: CRM, support, files, computer use/management, app use/setup. Availability facts only — never grant authorization (team, target/action, disclosure, connection, per-call checks remain authoritative).
  - Native app use checks live Google selector, mailbox resolver, social reach evaluator (restricted to admitted ops + selected team). Browser state uses dispatch's live grant evaluator per inference. Only final authorized catalogue membership counts.
  - Delegates/history helpers get narrowed catalogues + inherited privacy (team/built-in in DM is still private). Task-set processors inject into capacity check, request journal, inference. Voice uses own loadable catalogue + `pa_send` doorway. Utility compaction/formatting keeps specialized prompts.
- **External chat proxies (e.g. DeepSignal):** send glossary + fresh access line (`no` Nessie access) in versioned `hostContext` separately from user message (applied every inference incl. child agents; never transcript/memory). Result must ack `hostContextVersion: 1`; missing/unsupported fails turn with localized `format` notice card + protocol diagnostic `HOST_CONTEXT_VERSION_UNSUPPORTED` (same metadata on `stream.done` + persisted message).
- Gates: `DATABASE_URL=… TZ=UTC pnpm exec turbo run test:product-awareness --filter=@nessie/worker --filter=@nessie/runtime --filter=@nessie/api --concurrency=2` (+ rebuild worker). Opt-in human eval: `eval:product-awareness` (6 synthetic EN/CS/informal dialogues, loopback model; override `PRODUCT_AWARENESS_MODEL_URL`).

## Follow-through & completion review

- Action requests: text-only reply ends the turn (promises schedule nothing). Before accepting non-empty text-only final answer, main runner asks utility model `{needsFollowUp, reason}` unless Jev already accepted ([tech-and-run-budgets.md](tech-and-run-budgets.md) → Jev gates).
- True continues same run preserving history/auth. Correction count survives crash resume (never caps continuation), **except** `MAX_REVIEWS_WITHOUT_WORK = 8` (`worker/src/run/loop-completion.ts`): 8 consecutive reviews returning without a tool call publish the next answer unreviewed (any tool call resets count). Malformed decisions fail visibly; no phrase matching. Usage counts toward run ledger.
- **Recurring work:** amending requires confirmed saved schedule update (one-off execution doesn't amend future runs); schedule tool accepts existing task ID and preserves omitted timing.
- **Readiness/completion:** covers requested work + inputs + prep + approvals (saving a plan does not finish work).
- Single-line anti-loop guidance urges checking whether a repeated similar call adds anything new (guidance, not cap).
- **Completion reviewer mechanics:**
  - Cloud utility calls use strict JSON object mode; local continues main call's input + persona prefix ([local-ollama-agents.md](local-ollama-agents.md)).
  - Malformed review gets 1 protocol repair (original transcript, same budget/cancel checks); 2nd failure fails visibly as provider format error. Usage logs attempt + format category only (redacted output held in memory for repair only).
  - Evidence selected by provenance (not role): includes admitted email transcripts, conversation, tool work, compaction, opaque crash checkpoints; excludes persona, prompt config, recalled memory, catalogue, wind-down, uncovered system turns, loop/review nudges.
  - Authoritative system fact immediately before current request (after historical assistant turns) states platform auto-publishes answers to the selected conversation without needing a messaging tool (same fact for Jev + generative reviewer).

## Reactions & working marker

Real `MessageReaction` rows (typed emoji in reply is still a message):
- **Pre-run:** engagement decision returns `{"action":"acknowledge", emoji}` instead of `{"action":"reply"}` (`packages/runtime/src/orchestrator.ts`, `worker/src/run/orchestrate.ts`; Jev picks 👍/🎉/❤️ when sure, generative handles doubts; [channel-decision-policy.md](channel-decision-policy.md)).
- **In-run:** `react` builtin (`worker/src/run/pa-tools/agent-messages.ts` `runReactTool`) toggles agent reaction on visible messages.
- **1:1 rooms:** Jev picks reply / reaction-only (👍/🎉/❤️, no run) / work-with-tools + bare ✅ (platform writes ✅ on person's message in run commit; completion review still checks; [reply-threads.md](reply-threads.md)).
- **Working marker 👀:** `worker/src/run/execute/working-marker.ts` paints on trigger message; removal fused to terminal status transition in `lifecycle.ts` `updateRunStatus` (complete, fail, budget stop, cancel, crash redelivery), passing realtime transport so caches clear immediately.
- **Thinking status chunks:** `status` chunk (`checking_completion` or `continuing`, emitted as `stream.thinking.status`, localized in bubble + full log, recovered on late-join bootstrap, gated by run disclosure). Never dump tool-arg JSON or protocol data into thinking surface. Record `continuing` only when next iteration actually starts. Bubble stays below streamed answer until run ends.
- **Realtime reaction mutations:** events carry committed row + explicit `upsert` or `remove` (incl. PA human principal). Live thread hook updates channel pages, reply pages, single-message root cache immediately; cancels older in-flight REST read (restarts cancelled active read so optimistic rows still get 👀); withheld messages stay withheld; legacy events without mutation invalidate all 3 caches. E2E: `admin/e2e/run-stop` (checks `stream.start`, dedup, dual-root removal, missing-cache restart).
- Connected email results use `mail_present` structured cards ([connected-mailboxes.md](connected-mailboxes.md)).
- Voice leads w/ result or next action; omits narration, caveats, config reassurance; cards only for structured input/secure capture; Librarian links drafts.

## Payment consent

- Shared single sentence asks agents to report avoidable system-tool procedure discovery via intrinsic `system_tool_feedback` (no users, private/company data, or app internals; typed, worker, live voice; [system-tool-feedback.md](system-tool-feedback.md)).
- Shared guidance requires explicit human consent before payments/chargeable purchases via existing cards ([financial-guidance.md](financial-guidance.md); guidance, not runtime gate).

## Server-authored run notices

- Failure, pause, cancel, budget, approval, and exact access-wait notices store structural keys + params, translated by frontend (never baked English model output). Mixed messages store partial answer + review reason as data; versioned suffix appended at display/copy time only (legacy unmarked rows unchanged). See [localization.md](localization.md) and [conversation verification](../testing/conversation-actions.md).
