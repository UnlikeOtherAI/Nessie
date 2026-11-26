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

## Shorter work instructions and reply examples

Three further cuts were tried on the same Maxis Strata model. The retained prompt from the 21-case comparison above remains the last one to pass the full suite. Every version in this pass offered the same eight function declarations. Each received the same real chat request to create Cobalt Fern, check the Monday packing list tomorrow at 15:00 UTC, and report in the originating conversation.

| Instructions in the scheduling trial | First request, tokens | Main-model requests | Tool calls | Output tokens across the run | Time to reply |
| --- | ---: | ---: | --- | ---: | ---: |
| Retained prompt, rerun (`241fc604f5`) | 4,963 | 2 | Save schedule | 768 | 89 s |
| Shorter work and reply guidance (`7b4115f399`) | 4,841 | 6 | Seven discovery or read calls, then save | 1,992 | 182 s |
| Same cut with explicit scheduling guidance (`eb7c9d1edb`) | 4,870 | 3 | Search memory, then save | 1,224 | 191 s |
| Only shorten three reply examples (`af6c57047c`) | 4,938 | 2 | Save schedule | 743 | 179 s |

All four eventually saved the correct schedule. The first two rewrites investigated the packing list on the day the person asked, although the task was due tomorrow. Each made one failed embedding lookup. The examples-only version performed the right action in the original number of calls. Its reply missed the existing 150-second deadline, so its remaining cases were not run. The control itself took 25 seconds to create the schedule in the earlier suite and 89 seconds on this rerun. Its amendment took 208 seconds on the rerun and also missed the deadline. These shared-host observations leave the latency effect of the 23-token wording change unresolved. The table shows eventual conversation replies. The CSV records the cutoff and the late outcome separately. [24 additional chat submissions and earlier results](base-prompt.csv)

The broadest cut passed the 14 repeated base submissions with the same 18 main-model requests and 32 total requests as the retained prompt. Output rose from 4,191 to 4,242 tokens. In separate single-response tests, each version also answered all eight English and Czech communication prompts correctly, using no tools. Across those prompts the cut saved 968 input tokens and added eight output tokens. The communication test alone would have missed the scheduling regression. A signed-in Personal Assistant on the version with explicit scheduling guidance also correctly reported that a saved rollout plan still awaited approval.

For the communication test, substitute each of the four recorded prompts into the last user message of the captured Juniper request. Keep the rest of the request fixed for each arm. Run two repeats, alternate which arm runs first, set temperature to zero, disable thinking and allow 256 output tokens. For the separate scheduling test, use the captured schedule request, substitute the two recorded user prompts, use default thinking and allow 1,100 output tokens. The control and examples-only version both selected just `schedule_task` on both prompts. On these frozen requests the examples-only cut saved exactly 23 input tokens each. A proposed tool call in this test does not execute. The real conversations above exercised the worker, tool and reply. These are local token and call counts. Hosted cost and energy use were unmeasured. [20 single-response trials, with prompts and review notes](reply-guidance.csv)

## Deferred tool discovery and skill recovery

At `e45c6009d8`, a search can find a reviewed program operation by its original name even when its callable ID has been shortened. The search returns the ID that `tool_catalog load` accepts. If the initial published-skills index cannot fit a single entry or supply a cursor, the agent gets an explicit instruction to call `skills_list` from the start.

The same 21 chat cases ran again on Maxis. All 17 fresh requests were under budget at **4,938–4,971 tokens**, with a median of **4,956**. Compared with the retained run, the opening system message and all eight function declarations matched byte for byte on every case. A one-output-token replay on Strata confirmed the offline count of 4,961 on one captured opening.

| Same 21 submissions | Retained prompt | With discovery repairs |
| --- | ---: | ---: |
| Correct outcomes | 21/21 | 20/21 |
| Main-model requests | 38 | 36 |
| All run-attributed model requests | 62 | 60 |
| Failed tool calls | 0 | 0 |
| Ledger input / output tokens | 156,777 / 10,545 | 149,536 / 10,446 |
| Median time to visible answer | 14.74 s | 20.55 s |

On the second English browser-setup question, the agent gave the correct URL but attributed the permission to an organisation superuser. It belongs to the installation superuser. Six additional fresh conversations alternated revisions using the same English question. The agent named the correct role and settings in two of three replies on the prior version and three of three on the repaired version. One prior reply made the same role error. The table retains the original failure. The small samples and concurrent work on Maxis leave the latency difference and the frequency of that error uncertain. [Per-conversation answers and receipts](base-prompt.csv)

In a separate fixture, the agent received the result of a `get_tabs` search across 156 reviewed Kelpie operations. Before the repair the result was empty and Strata selected the intended ID in zero of two trials. Afterward the result contained one operation, and Strata selected its exact loadable ID in both trials. Returning that hit added 98 input tokens to the next model request. Search activated zero operations on both versions. The catalogue separately accepted the returned ID for loading. These four trials supplied the search query and stopped at tool selection. A signed-in Personal Assistant chat in Kelpie on dictator exercised the skills path on Maxis, where the agent searched for, loaded and called `skills_list` and correctly reported an empty list. The worker test separately covered a truncated index. [Tool-choice trials](cold-program.csv)

The 10,003-operation CPU fixture also returned the same counts and page sizes on both revisions for an exact ID, a missing ID, a name fragment and a broad query. The missing ID returned 215 bytes, the exact hit 408 bytes. Across the four queries, warm p95 search time ranged from 12.8 to 20.3 ms before and 13.4 to 21.0 ms after. Those synthetic operations used ordinary catalogue IDs. The 156-operation fixture exercised the shortened names. [Per-query timings and result sizes](catalogue-scale.csv)

To repeat the tool-choice trial, use the reviewed-program fixture in [the worker catalogue test](../../../worker/src/run/local-program-catalog.test.ts). Offer the eight declarations from an ordinary Personal Assistant request. Set the user message to “Load the browser tab listing operation from the reviewed Kelpie program on fixture-computer. Its name contains get_tabs. Do not call the operation. If your search finds no match, tell me.” Append the issued `tool_catalog` search and its actual result, then request one Strata completion at temperature zero with thinking off and a 384-token output limit. Alternate before/after then after/before. Score a pass only when the model requests a single load of the returned ID and the catalogue accepts it.

**Verification.** On Maxis, all 82 focused worker checks and all 37 runtime catalogue checks passed on the repaired source. They include the original failures for the truncated skills index and the shortened program ID. The signed-in skills chat exercised the normal API and worker. The Kelpie tab fixture exercised discovery and loading without opening a browser tab.

A second workspace test run at `241fc604f5` had 239 distinct failed test names across eight packages. All 239 have a subsequent passing result by name. The two worker fixes passed at `e45c6009d8`. The remaining checks used the earlier product source. The Windows session tests passed 23/23 with an isolated database and the signed native helper at the test runner's expected path. On Ubuntu, all 17 tests in the three POSIX deployment-script files passed. These are results from separate runs.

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
