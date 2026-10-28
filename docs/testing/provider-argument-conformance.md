# Provider argument conformance

The deterministic corpus sends hand-authored responses through the production
OpenAI-shaped connector. Every case is labelled **SCRIPTED** in its source and
test name. These fixtures prove parser behavior on supplied bytes; they do not
establish what a live provider emits or fix the 48 historical `empty_raw` trials
whose response wire was not captured.

## Routes and entry points

The corpus pins the three routes from the
[reviewed reliability plan](../plans/2026-10-28-agent-reliability-and-skills/overview.md).
No provider, model or service substitution is allowed.

| Compiled connector | Ledger service | Model |
| --- | --- | --- |
| `deepseek` | `deepseek` | `deepseek-flash` |
| `openai-compatible` | `alibaba` | `qwen3.8-27b` |
| `openai-compatible` | `vercel` | `anthropic/claude-haiku-5.5` |

Each response case runs through a main request and a continuation with an
existing assistant/tool pair and a later application instruction. Both JSON and
SSE responses use the same connector as production. The transport stub asserts
the exact service URL and model, retained prior call/result IDs, instruction
chronology and one request. It never calls a provider or reads credentials.
The original transcript must remain unchanged.

## What the corpus checks

`packages/runtime/test/provider-argument-corpus.fixture.ts` owns the scripted
wire bytes. `provider-argument-transport.fixture.ts` routes them through the
connector and splits UTF-8 bytes independently of SSE frames.
`provider-argument-conformance.test.ts` verifies the results:

- Split and interleaved call indices retain each argument's fragment order,
  Unicode, escaped quotes/backslashes, nested objects, ordered arrays, booleans,
  null and zero. Final calls remain ordered by call index.
- The local capture callback retains the original argument bytes for streamed
  and nonstreamed responses, with exact UTF-8 byte counts and presence flags.
  Its code-owned hash names this SCRIPTED corpus, not the original FullSend
  bank. The callback and its configuration never enter the request JSON.
- Content and reasoning survive frames that also carry tool arguments.
- Explicit `{}` succeeds. An initial empty fragment followed by `{}` succeeds.
  An announcement without an argument field followed by `{}` also succeeds;
  the capture still marks that announcement's field as absent.
  A completed empty string and an absent argument field fail separately. There
  is no inferred empty-argument convention.
- Invalid JSON, non-string argument fields and JSON scalar, array and null
  argument values fail. Missing identity and malformed indices fail.
- Malformed SSE frames fail instead of being ignored. EOF before completion,
  missing finish evidence, missing stream terminators and length stops cannot
  release tool calls. A complete object at a length stop is still incomplete
  protocol evidence.
- A finish frame followed by a separate usage frame retains terminal usage;
  finish and usage in the same frame also work. A protocol failure after usage
  was received retains that usage, and a length stop retains its finish reason.

The handler sentinel runs only after the connector returns complete calls.
Every rejected response must leave it empty. This proves the transport boundary
does not release invalid calls; worker dispatch regressions separately prove
the production loop honors that boundary. No fixture performs a real tool
side effect.

## Focused verification

On Maxis, after the protocol prerequisite and corpus commits are integrated,
export a dedicated migrated `DATABASE_URL`, `TZ=UTC` and the hosted fixture
encryption ring, then run:

```text
pnpm exec turbo run test:provider-arguments --filter=@nessie/runtime --concurrency=1
```

Use the Turbo gate so workspace dependencies are built before their exports are
imported. The corpus itself uses no database, live provider, browser, native
build or paid inference. Report the integrated revision, host, command and
actual test result. Authored tests alone are not a passing result.

## Actual provider evidence

Actual capture is a separate, explicitly authorized gate. It must use synthetic
tool inputs and the exact routes above. Record the trusted runtime revision,
connector/service/model identity, streaming mode, main/continuation lane,
sanitized request identity, received fragment presence, bounded raw argument
bytes, finish reason, terminal marker and usage. Keep omitted or truncated data
explicit. A capture that omits raw bytes cannot justify converting empty or
missing arguments to `{}`.

Retain actual captures outside removable worktrees, with their provenance and
hashes. Do not relabel these hand-authored fixtures as captured responses or
overwrite the original 936 receipts. Historical `_raw` markers and local usage
row IDs do not establish live provider conventions or settled cost.

This corpus does not prove live model acceptance, semantic selection, correct
scope, completed tool effects, saved native results or usage settlement. Those
remain separate measurements in the reviewed plan.
