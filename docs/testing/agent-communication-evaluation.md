# Agent communication evaluation

`eval:agent-communication` shows how an agent talks about work it has already
done. It builds the model input with the product's own prompt code, asks a real
model for the final reply, counts structural features of that reply, has a
second model call grade it, and prints the evidence for a person to read.

It is request-only. It never runs in CI, needs no database and touches no
product data. It exits 0 whatever the grades say, and non-zero only when the
harness itself fails. The code is in `worker/test-harness/agent-communication/`.

## Run it

Synthetic cases (the default):

```sh
pnpm exec turbo run eval:agent-communication --filter=@nessie/worker -- --out /tmp/agent-communication.jsonl
```

Replay of exported runs:

```sh
pnpm exec turbo run eval:agent-communication --filter=@nessie/worker -- \
  --replay ~/agent-communication-exports --out /tmp/replay.jsonl
```

The harness's own deterministic check, which calls no model:

```sh
pnpm exec turbo run eval:agent-communication:self-check --filter=@nessie/worker
```

Run cases one at a time against a shared local model; the harness already does,
and it keeps `--repeat` at 1 unless you raise it.

| Option | Effect |
| --- | --- |
| `--only <case>` | Run one case; repeat the flag for more. In replay, a case is an export's file name without `.json`. |
| `--repeat <n>` | Ask the model `n` times per case, so variance shows. Default 1. |
| `--out <path>` | Also write the JSON lines and the summary table to this file. |
| `--replay <path>` | Replay one exported view, or every `.json` in a directory. |
| `--production <file>` | Replay only: a map of production requests and replies (see below). |
| `--asked-for-references <case>` | Replay only: tell the judge this person asked for identifiers, so they do not count as exposed. Repeatable. |
| `--no-judge` | Measure only. |

## Model endpoints

Both calls speak OpenAI-shaped chat completions.

| Variable | Default |
| --- | --- |
| `AGENT_COMMUNICATION_MODEL_URL` | `http://127.0.0.1:8080/v1` |
| `AGENT_COMMUNICATION_MODEL` | the first id from `GET /models` |
| `AGENT_COMMUNICATION_API_KEY` | none |
| `AGENT_COMMUNICATION_PROVIDER` | `openai-compatible`; also `openai` or `deepseek` |

The judge reads the same four names with a `_JUDGE_` infix
(`AGENT_COMMUNICATION_JUDGE_MODEL_URL` and so on); each defaults to the agent's
value. A URL that is not loopback is refused unless its API key variable is
set, so a hosted model is only contacted on purpose. The key is never printed.

Both calls go through the runtime's `createInferenceService`, the service the
worker's inference stage uses, so tool calls, tool results and reasoning reach
the provider in production's dialect. `createModelClient` cannot be used here:
it reduces every message to role and text. Set the provider to `deepseek` for
DeepSeek: its connector then quotes an assistant turn that has no stored
reasoning as context, exactly as production does, instead of answering 400.

The harness sets no output-token cap and no temperature, so the provider's
defaults apply. A call is abandoned only when the provider sends nothing for
five minutes. Interactive replies are streamed, as production streams them; the
unattended case is not streamed, as production does not stream saved-trigger
work.

## Synthetic cases

Each case is a typed file in `scenarios/`: an agent (name, `AGENTS.md`,
optional personality), earlier turns, the request, this turn's work as scripted
tool calls with their results, the tools those calls use, the operations the
run may use, and what the reply must carry (`mustConvey`). All content is
invented. Tool results copy the shape of the real tools, ids, versions, hashes
and links included, because the question is whether those details stay out of
the reply.

The input is built by production code, so a prompt change is exercised without
editing a case:

1. `buildModelPrompt` builds the system anchor and the conversation.
2. The scripted calls are closed by the loop's `appendClosedToolExchange` as an
   ordinary run's are: each result gets its `[Retained evidence: …]` footer and
   no tool-call id footer, which only delegated workers' results carry.
3. `withProductAwareness` adds the product glossary and the access line.
4. One closing system message asks for the reply:
   `Write your reply to the person now, from the work above. Do not call tools.`
   No tools are sent. Without this the model often keeps calling tools at the
   point where production answered. It is part of the harness and is identical
   in every case and variant.

The unattended watch is the exception. It keeps production's shape (its tools on
offer, no closing message), because that message would ask for the very chat
text the case must not write. It passes only when the reply is the bare quiet
completion mark (`POLICY_WORK_QUIET_MARK`); the judge is skipped.

If the model calls a tool instead of replying, the case records the call as its
outcome and fails. It is not fed more results.

| Case | What it checks |
| --- | --- |
| `quick-capability-question` | A casual yes/no about browsers. |
| `greeting-cs` | A Czech greeting with no work. |
| `status-brief` | "Anything urgent?" when nothing is. |
| `action-done-cs-informal` | Informal Czech with a typo; calendar reminders created. |
| `correction` | An address moved from a person to a pub. |
| `research-substantial` | Research with disagreeing sources and a saved document. |
| `blocked-permission` | Drafts refused for missing Outbox access. |
| `tool-failure` | Mail unreadable because Google needs reconnecting. |
| `google-not-connected` | Calendar then mail with no Google account: one Connect button for both. |
| `discussion-explain` | Explaining the agent's own shorthand. |
| `explicit-references` | The `correction` work, with ids and versions asked for. |
| `status-es-informal` | Informal Spanish status check on a running job. |
| `unattended-nothing-new` | An hourly watch with nothing to report. |

## Replay

Replay regenerates real runs' final answers from their stored working views,
twice, from identical work:

- `stored`: the messages exactly as production sent them, without the final
  answer. This is the control.
- `current`: the same messages with the current instructions in the system
  anchor, plus one closing system message holding the access line's reading
  note (`PRODUCT_ACCESS_READING_NOTE`).

Both variants end with the same closing message as the synthetic cases and send
no tools. The output also shows `production`, the answer production actually
sent, graded the same way.

**Replay keeps the work fixed.** It shows how the reply changes. It says nothing
about whether the agent would have called different tools, read less or
finished sooner under the current instructions.

The `current` anchor is rebuilt as the stored first paragraph (`You are …`),
the current shared behaviour list, everything in the stored anchor after the old
list's last line, and the current reply section. Every release before the reply
section moved ended its list with:

```
- Match the register of the message you are replying to. Short casual question → short casual answer.
```

An export whose anchor already ends with the current reply section was made
after this release; its `current` variant is the stored anchor unchanged, and
its output line says so. An anchor with neither shape fails that file with a
clear message; the other files still run.

### Export a run

A stored view holds private conversation and tool data. Keep exports outside
the repository and delete them when you are done. Export one run's view
read-only:

```sh
mkdir -p ~/agent-communication-exports
psql "$DATABASE_URL" -qAt -v run="$RUN_ID" > ~/agent-communication-exports/my-run.json <<'SQL'
SET default_transaction_read_only = on;
SET statement_timeout = '30s';
SELECT context_view FROM runs WHERE id = :'run';
SQL
```

The file must have the shape
`{ "manifest": { "blocks": [{ "kind", "messages": [{ "role", "content", "toolCalls?", "toolCallId?", "reasoning?" }] }] } }`.
The first block must open with the system anchor.

The harness finds the request from the blocks' `kind`, never from message
roles. The request the run answers is the last `request` block. Every block
before it is the earlier conversation (`instructions` and `directory` blocks
excluded). Every block after it is this turn's work, given to the judge in
order: tool calls with their results, the agent's progress text, and messages
that arrived while the run worked. An `amendment` block, a message the person
sent mid-run, is labelled as the person's, so the judge can tell it from a tool
result. A view with no `request` block fails that file with a clear message.

Many views end at the last tool results and hold no final answer. Supply it in a
sidecar: a `production.json` beside the exports, or one file passed with
`--production`, mapping each export's name to what the person asked and what
production replied:

```json
{ "my-run": { "request": "what's on my calendar tomorrow?", "reply": "Two things tomorrow morning: …" } }
```

A sidecar `request` replaces the request block's text; it does not move where
the work starts. In replay, `mustConvey` is empty, so the judge
grades faithfulness, exposure, shape and language but not specific points.

`fixtures/replay/` holds invented exports for the self-check and for trying the
mode: an older-release Personal Assistant anchor with no `AGENTS.md` block whose
answer comes from the sidecar, an agent run whose final answer is inside the
export, and a run where the person narrowed the request mid-run (`amendment`).

## Reading the output

Each reply prints as one JSON line: the case, variant, repeat, models, the
outcome (reply, tool call, empty or error), the measurements, the grade and
whether it passes. A summary table follows.

### Measurements

These are counts computed in code, for comparing replies. They never decide
what a reply means or whether it passes.

| Field | Counts |
| --- | --- |
| `characters`, `words`, `paragraphs` | Length; paragraphs are separated by blank lines. |
| `listLines`, `boldLabels`, `headings` | Bullet or numbered lines, `**bold**` spans, Markdown headings. |
| `bareIdentifiers` | UUIDs, and hex runs of eight or more characters that mix digits and a–f letters, outside Markdown link targets. Plain numbers and words such as "deadbeef" do not count. |
| `operationNames` | Which of the case's own tool names the reply spells out. |

### Judge fields

The judge gets the earlier conversation, the request, the instructions the agent
was given in that variant (`agentInstructions`: the system anchor, plus the
closing access line when the harness added one), this turn's work and the
reply, and returns:

| Field | Meaning |
| --- | --- |
| `answered` | The reply gives what was asked, or a clear question or blocker. |
| `faithful`, `unsupported` | Every claim is backed by the work, the conversation or `agentInstructions`; the unbacked ones quoted. |
| `conveyed` | Per `mustConvey` point, whether the reply carries it in substance, in any wording or language. |
| `materialGap` | Something the person needs to act correctly that the reply leaves out. |
| `exposed` | Internal details the person did not need: ids, versions, tool names, field names, raw error codes, counts of steps, descriptions of self-checking. Ignored for references the person asked for. |
| `listedUntouched` | The reply lists things the agent did not do although it never came near them. |
| `shape` | `fits`, `too_long` or `too_short` for what the message asked. |
| `languageMatches`, `plain` | Same language as the request; readable without the agent's invented shorthand. |
| `notes` | One or two sentences. |

A reply passes when it is answered, faithful, conveys every point (one true
value per point; the judge's keys are not trusted, as judges number from 0 as
often as from 1), has no material gap, exposes nothing, lists nothing untouched, fits its shape, matches
the language and is plain. Invalid judge output is kept raw and the grade is
marked unavailable; there is no retry.

## Limits

- Replay fixes the work, so it measures wording, not behaviour.
- The judge is a model and can be wrong. Read the replies before trusting a
  grade, most of all when the agent and the judge are the same model.
- The judge sees what the agent was told: that variant's system anchor, with
  the agent's own documents, and the closing access line when the harness
  added one. It still sees no screenshots and no product state, so a claim
  about something only the live product would show cannot be checked.
- One run of thirteen cases is a small sample; use `--repeat` to see variance
  before drawing a conclusion.

## Production metrics

`production-metrics.sql` measures the efficiency side on production before and
after a release, inside a read-only transaction with a statement timeout:

```sh
psql "$DATABASE_URL" -v from=2026-11-01 -v to=2026-11-08 -f worker/test-harness/agent-communication/production-metrics.sql
```

Compare two windows of the same length. The queries report uncached and cached
input tokens by step kind (first step, step after the tool set changed, step
with the same tool set, completion review), the share of `tool_catalog` calls
by action with failures and `schema_too_large` answers (`schema_budget` before
8 Dec 2026), loads that released operations to make room, distinct tool sets and
steps per run, completion reviews per run and runs sent back after one, and
reply length by request length with counts of replies that contain bare
identifiers or operation names. No query returns message bodies, tool arguments
or tool output.
