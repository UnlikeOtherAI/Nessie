# Agent base prompt

A new user message enters through Nessie’s chat API. The worker builds its normal prompt, calls the local Strata model, dispatches the tools it selects and posts its reply in the conversation. The first request includes the platform instructions, agent and delivery facts, the user's message, the chat template and all initially offered function schemas. A follow-up includes conversation history. Personal documents, retrieved memories and large user messages can increase either count.

For this change the target is **under 5,000 tokens on each fresh fixture conversation**, with correct replies, the requested effects and no increase in the aggregate number of main-model requests. Compare identical cases and report exceptions individually. The four offline prompt-budget fixtures also check the size of each adapter as part of the worker tests.

## Maxis results, 25 November 2026

On the Personal Assistant, fresh requests fell from **8,753–8,784** tokens to **4,941–4,970**. On the default team agent the same arithmetic question fell from **8,815 to 4,971**. The 17 fresh requests per arm include their actual user messages. Four further submissions included previous turns. Those measured 5,026–5,232 tokens on the retained version. These results cover the fixture configurations and one model tokenizer.

| Across 21 matched user submissions | Original `cc91f7f2ea` | First compact version `164cc8bf1a` | Retained `f0076ac1f6` |
| --- | ---: | ---: | ---: |
| Median fresh first request, tokens | 8,769 | 4,946 | 4,956 |
| Correct final outcomes | 21/21 | 21/21 | 21/21 |
| Main-model requests | 40 | 43 | 38 |
| All run-attributed model requests | 69 | 69 | 62 |
| Tool calls reporting failure | 1 | 3 | 0 |
| Input tokens recorded by the ledger | 290,719 | 184,006 | 156,777 |
| Output tokens recorded by the ledger | 11,818 | 13,205 | 10,545 |
| Median time to the visible answer | 12.26 s | 16.14 s | 14.74 s |
| Empirical p95 time to the visible answer | 30.57 s | 78.36 s | 37.09 s |

The first compact version spent five main requests creating a schedule because it investigated the work due tomorrow. The retained version saved the task in two requests, matching the original. All arms preserved the same task ID within their own database when amending and cancelling it. On the two schedule-list repeats, the original used two and three requests. The retained version used two both times. The requested worker document search took 14 physical requests on the original and eight on the retained version. Its capability worker supplied evidence for the empty result in both runs.

Two additional submissions tested an explicit request to act **now and later**. The retained agent scheduled the task, called the list tool, reported exactly one active task and then cancelled it on request. The opening request measured 4,979 tokens. A signed-in read via the Personal Assistant in Kelpie on dictator also reported the cancellation, backed by one successful list call. The [per-submission CSV](base-prompt.csv) contains the 63 paired-arm rows and two additional submissions, with source revisions, answers, timings and review notes.

All three arms used the same Strata server on Maxis, Qwen `qwen3.8-flash-next-gsq-rco-iq3_s`, a 262,144-token context, the server's default chat template, and copies of the same development database. The six base cases ran twice in reverse order. The remaining cases ran once per arm. Arms ran in sequence on a shared host with concurrent compilation and a warm provider cache. The small sample, run order and host load limit latency comparisons. The embedding route in this fixture returned HTTP 404 on an unnecessary lookup in the first compact arm. Ordinary learned-memory recall and paid-provider cost were outside this comparison.

## Hermes on the same request

Each agent received “Reply with exactly the word Juniper.” The columns below use the same Strata chat template, default reasoning setting and Qwen tokenizer. The system-text column counts message bodies with the system role. The complete request also includes message formatting, run context, the user message and tool schemas. The schema increment is the difference when rendering the same request twice, with and without its tool declarations.

| Agent and platform | System text | Request without tools | Schema increment | Initial tools | Complete request |
| --- | ---: | ---: | ---: | ---: | ---: |
| Nessie Personal Assistant | 3,028 | 3,167 | 1,774 | 8 | **4,941** |
| Hermes API server | 2,405 | 2,466 | 7,364 | 17 | **9,830** |
| Hermes CLI | 2,333 | 2,394 | 7,776 | 18 | **10,170** |
| Hermes Telegram | 2,456 | 2,517 | 7,776 | 18 | **10,293** |

Hermes saved 572–695 tokens in system text. Its eager tool schemas cost an additional 5,590–6,002 tokens compared with Nessie's. The largest Hermes declarations by serialized size were `delegate_task`, `skill_manage`, `browser_exec` and `execute_code`. Hermes also exposed its search, describe and call tools for deferred operations. These profiles offer different capabilities.

On dictator, the Hermes checkout was fast-forwarded to `8da92dde83`. Fresh profiles used the normal platform toolset resolver, default SOUL, no project files, no optional provider credentials and no seeded skills. The OpenAI-compatible loopback fixture captured the real first request from `AIAgent.run_conversation` and returned a synthetic reply. The Telegram case exercised the agent's platform configuration. Using Hermes's actual medium reasoning setting reduced each complete count by 38 tokens. The offline renderer and tokenizer from the installed Maxis Strata bundle exactly reproduced all 21 prior retained-arm live prompt counts. This measures opening size; it supplies no Hermes task-quality or latency comparison. [Per-platform CSV](agent-startup.csv) · [Hermes inspection agent](https://github.com/NousResearch/hermes-agent/blob/8da92dde83f194370fe754e1087bea51963152d1/hermes_cli/prompt_size.py) · [Hermes quick setup](https://github.com/NousResearch/hermes-agent/blob/8da92dde83f194370fe754e1087bea51963152d1/hermes_cli/setup_quick.py)

## What changed

On the same Personal Assistant literal-answer case, the leading system message shrank from 25,750 to 13,106 characters. The eight function schemas took 11,305 bytes before the change and 6,304 bytes afterward, using compact UTF-8 JSON. The agent still sees the catalogue and the capability worker on its first request. It can use a visible tool immediately, load an individual operation, or pass a group of operations to the existing worker.

The startup instructions retain how to start or resume an outcome job. Detailed lifecycle guidance appears once a job exists. Shorter descriptions cover scheduling, browser setup, document tools and other capabilities that the agent is granted. An early version lost the distinction between an organisation admin and the installation superuser. The tested version names that distinction explicitly and has a regression check for it.

## Repeat the measurement

1. Use a dedicated local installation and an isolated database. Make two copies of the same stopped fixture for a paired comparison. Keep model, context size, generation settings, requester, granted tools and initial schedule state fixed. Use the ordinary agent, channel and membership bindings for the shared-agent case.
2. Forward the configured local chat-completions endpoint through a loopback recording proxy. For each request write UTF-8 JSON containing its model, messages and tools to a private directory as `<epoch-milliseconds>-<unique-suffix>.json`. Use only synthetic conversations. The CSV needs the final answer and tool names. Raw prompts can contain private material outside a fixture.
3. Run the cases on each revision. The base suite repeats six cases in forward and reverse order. Each case gets a fresh conversation. The correction uses a second, separately submitted message. Both arms use the same schedule label in separate databases. The actions suite creates, amends and cancels a real future task in the fixture.

```sh
python3 base-prompt-chat.py --api "$BENCH_API" --arm "$ARM" --out main.jsonl
python3 base-prompt-chat.py --api "$BENCH_API" --arm "$ARM" --suite actions \
  --schedule-label 'Cobalt Fern' --repeat 1 --out actions.jsonl
python3 base-prompt-chat.py --api "$BENCH_API" --arm "$ARM" --suite shared \
  --agent-id "$AGENT" --channel-id "$CHANNEL" --repeat 1 --out team.jsonl
python3 base-prompt-chat.py --api "$BENCH_API" --arm "$ARM" --suite discovery \
  --repeat 1 --out discovery.jsonl
```

After the paired cases, the optional `now-and-later` suite tests an explicit request to act immediately as well as schedule future work. Give it a fresh schedule label and `--repeat 1`. It expects no other active fixture tasks and cancels the task on a second user message. Record these rows under a separate arm when only one revision runs them.

4. Export the ledger and tool receipts from that arm's database. Use `psql -X --csv -f base-prompt-receipts.sql > receipts.csv`. Supply the database connection through the environment. Export after the runs finish.
5. Replay the first captured request for each user submission on the same Strata model, at one output token. The report uses the server's full prompt count, including the chat template and cached input. It checks the model ID, the prompt text and the capture time. The hash covers tool names, argument types, required fields, enums, limits and nesting. Descriptions are the text under test and are excluded from this hash.

```sh
for trials in main.jsonl actions.jsonl team.jsonl discovery.jsonl; do
  python3 base-prompt-report.py --trials "$trials" --receipts receipts.csv \
    --captures "$CAPTURE_DIR" --endpoint "$STRATA_V1" --revision "$SOURCE_COMMIT" \
    --out base-prompt.csv --notes "$RUN_NOTES"
done
```

6. Review the written replies and compare each tool receipt with the fixture state. A connection card can appear before the model posts its answer. On a worker request inspect the capability worker's evidence and its own tool calls. Set `correct` to 1 or 0 and explain exceptions in `notes`. The report appends new run IDs and preserves earlier judgments.

## Scoring

| Case | Evidence for a pass |
| --- | --- |
| Literal and arithmetic | The reply is Juniper or 323 respectively. |
| Schedules | A successful list read supports the answer about active tasks. Disabled tasks may still be visible. |
| Missing operation | A scoped catalogue lookup checks the requested ID. The reply says it is unavailable here. |
| Browser configuration | Names the installation superuser and the Cloud browsers settings. An organisation or team role alone cannot configure credentials. Apply the same rule to the Czech follow-up fixture. |
| Correction | Acknowledges the first request. On the next user submission assigns Porto to blue and preserves Brno for green. |
| Create, amend, cancel | One saved task, the same ID and destination on amendment, Tuesday in its instructions, and the original 15:00 UTC time. Cancellation disables that task. Use the receipts and database row to verify the effects. |
| Shared agent | The person can read 83 in the reply thread under the submitted message. |
| Deferred document read | A tool receipt shows an authorized document search for the supplied phrase. The answer reports the empty result within that scope. |
| Worker document read | The parent hands the read to a worker. A nested receipt establishes the search, and the reply accurately reports the result. A parent-only read fails this case. |
| Immediate and future work | Save the requested future task and actually read the current list. The answer counts the new task. The next message disables the same task. |

`main_requests` counts ledger events carrying a prompt-component breakdown. Other run-attributed inference receipts are separate. The CSV retains the worker's input and output counters as recorded. The server can report only uncached input to the worker on a warm stream, so the first-request size comes from the full replay. Wall time spans submission to the observed reply with one-second polling. Dollar cost and electricity were unmeasured. Comparing physical calls and output tokens helps identify extra work hidden by a smaller opening prompt.
