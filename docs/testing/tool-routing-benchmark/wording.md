# Finding a tool from the person's words

On 25 November 2026 the Nessie Personal Assistant running Strata on Maxis received 24 fresh chat submissions. None contained a tool ID or a supplied catalogue query. In **23/24** it read a source that could answer the question. In **22/24** the reply answered the question correctly with evidence from that source.

| User wording | Relevant source read | Correct, supported answer | Median main-model requests | Median time to reply |
| --- | ---: | ---: | ---: | ---: |
| Plain English | 8/8 | 7/8 | 4 | 24.2 s |
| Indirect English | 8/8 | 8/8 | 5.5 | 29.8 s |
| Colloquial Czech | 7/8 | 7/8 | 4.5 | 29.3 s |

The model chose all its searches and calls. “I dropped a line elsewhere … which shade I pencilled in” led to a read of the person's earlier message. “What have I got ticking away on autopilot for later?” led to the schedule list. For “rifle through our written handovers,” one run browsed the document list and opened the right page. All six document questions and all six message questions got the seeded colour right. The 12 document and message runs took four to nine main-model requests each. [Prompts and expected facts](wording-cases.json) · [Calls, answers, timings and review notes](wording-results.csv)

Two cases explain the difference between finding a tool and answering correctly.

- When asked in Czech for published reusable work procedures, the agent checked the skills list on the first repeat. On the second it made three memory searches, encountered embedding errors and reported an empty published inventory. The inventory was empty, but those searches could not establish that.
- On a plain English request for the number of **active** schedules, the agent found the correct tool and saw that the only schedule was cancelled. It answered that there was one scheduled task and suggested it might still fire. The correct active count was zero. All six schedule requests used the schedule reader.

All 24 chats finished. They used 115 main-model requests and 141 model requests across all roles. Initial requests included eight tool schemas and measured **4,949–4,974 tokens**, with a median of **4,958**. The local fixture lacked a working embedding endpoint. Seventeen memory calls failed across seven conversations. This affects both recovery and elapsed time. These results cover one local model, four task families and two runs of each wording. The broad catalogue stress test and the Hermes startup comparison measured different questions.

The [matched Inkling trial](inkling-wording.md) repeats these chats and the browser trials below. Both CSVs retain the original Strata rows.

## Browser operations with similar names

A separate Strata fixture supplied the catalogue tool and a reviewed source containing all 120 browser operation definitions from Kelpie at `8e2af02dd1`. The browser program and computer were already identified. The model had to formulate the search and load one suitable operation. The fixture used Nessie's real catalogue to accept the load. It stopped before performing a browser action.

For three indirect requests, the model loaded the intended operation in **6/6** trials within four model requests. “Pages … sitting side by side across the top” became `open tabs list`. The screen-reader hierarchy request became `accessibility tree`. Asking what was typed in and which boxes were ticked led to the form-state reader. Searching the catalogue with the original unedited sentences put the target on the first 20-result page for only one of those three requests. The model's choice of search terms accounted for the other two. Nessie's catalogue matches tool names, summaries and descriptions lexically. [Catalogue search](../../../packages/runtime/src/tool-catalog-search.ts)

Across the six requests for available operations, the four-request budget produced 10 correct loads in 12 trials. The plain request for every form's state reached the right operation in search on its fourth call, but ran out of calls before loading it on both repeats. Two fresh trials with an eight-request allowance loaded it on call five both times. For the separate hardware-thermometer control, no run loaded a substitute. One of the first two reported the limitation within four calls. Both additional trials reported it within their larger allowance. [Browser prompts, search terms, ranks and results](browser-wording.csv)

The browser fixture used temperature zero, thinking disabled and a 384-token output limit per request. Each case started with just the catalogue declaration from a captured Nessie request. All 120 source definitions were indexed, and each result contained the real loadable ID. Each round reversed the previous round's case order. A successful positive trial required the intended operation alone to be active. A negative trial required an explicit answer about the missing capability. The eight-call repeats were fresh runs of the plain forms request and thermometer control. The fixture gave the model the program scope and did not supply a search query. It measured discovery and loading within a known program.

## Repeat the chat trial

1. Use a dedicated local Nessie instance and a copy of the same synthetic database. Give the Personal Assistant document and cross-conversation message access, an empty published-skills list and one cancelled schedule named Final Fern. The schedule may retain a next-run timestamp. Use an installation with the same grants and record any differences in the results.
2. In a readable team space, create one draft titled `{marker} handover` for each document case. Write “The packing colour for {marker} is {value}.” in its body and “Packing colour: {value}.” in its summary. In a separate Personal Assistant conversation, have the requester send one message with the six message facts, one line per record, as “{marker} has the handoff colour {value}.” The names and colours in the fixture are synthetic.
3. Run `python3 base-prompt-chat.py --api "$BENCH_API" --arm wording-discovery --suite wording --repeat 1 --out chats.jsonl` from this directory. The fixture already contains both orders and uses distinct records on the second pass. Each submission opens a new thread. Export the ledger and tool receipts using the [base prompt measurement procedure](base-prompt.md#repeat-the-measurement).
4. For each submission, check the named fact against the tool output and final answer. Browsing the right document and reading its body counts even if the model never uses the search ID listed in the fixture. Record that difference in the expected-tool column. For a negative inventory require the corresponding list read. For schedules require the active count. Preserve missed deadlines and unsupported answers in the CSV.
