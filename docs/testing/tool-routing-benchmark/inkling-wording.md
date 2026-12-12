# Inkling and Strata on the same tool requests

## Ordinary Nessie conversations

The benchmark submitted the same 12 wordings twice through the Personal Assistant API on Maxis in two local model runs. The agent chose its own queries and tools. The table counts a supported answer only if the agent both consulted a source that could establish the answer and gave the requested fact within 150 seconds. [Wording and fixture](wording.md) · [Per-chat results](wording-results.csv)

| Measure | Strata | Inkling 2 Mini |
| --- | ---: | ---: |
| Relevant source read | 23/24 | 23/24 |
| Correct, supported answer | 22/24 | 17/24 |
| Wordings correct on both repeats | 10/12 | 7/12 |
| Main / all model requests | 115 / 141 | 188 / 242 |
| Median observed wait | 26.8 s | 36.7 s |
| p95 observed wait (nearest rank) | 44.4 s | 129.9 s |
| Opening request, model tokens | 4,949–4,974 | 5,541–5,566 |
| Failed tool calls | 24 | 32 |
| Ledger input / output tokens across all roles | 449,388 / 22,991 | 2,370,183 / 45,962 |

On a separate replay, the identical Strata opening request measured **4,952 tokens on Strata and 5,547 on Inkling** on each of two Inkling replays. Only the model identifier changed. All 48 chat captures had the same eight tool contracts. The 5,000-token target held on every Strata opening in this fixture. Every Inkling opening exceeded it.

### Outcomes by wording

| Wording | Strata supported | Inkling supported | Strata median requests | Inkling median requests | Strata median time | Inkling median time |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| plain English | 7/8 | 5/8 | 4 | 4.5 | 24.2 s | 29.0 s |
| indirect English | 8/8 | 6/8 | 5.5 | 9 | 29.8 s | 61.9 s |
| colloquial Czech | 7/8 | 6/8 | 4.5 | 6.5 | 29.3 s | 35.8 s |

Both models returned the correct colour in all six handover chats. For skills, each gave five supported answers in six. Inkling succeeded on the Czech request that Strata missed. On the second indirect English request, Inkling inspected documents, inferred the skills inventory was empty and never read that inventory. Across all 24 matched submissions Inkling gained one supported answer and lost six.

Inkling read the schedule in all six chats and gave the correct active count in two. Strata gave it in five. The only fixture job, Final Fern, was disabled with a stored future time. The tool rendered it as cancelled and still showed a next run. Both models sometimes interpreted that as a job that might fire.

Inkling gave four supported message answers in six, compared with six for Strata. One Inkling answer retrieved the requested colour and explicitly said the requester had not written the message. The original seed and the requester have the same user ID. Two Strata replies also qualified their attribution when they saw the display name, but still gave the requested colour as the person's answer. In another Inkling chat, a helper sent the right message and colour back to the parent 87 seconds after submission. The next captured parent request contained the Bramwell/coral pair. No final reply reached the chat by 150 seconds. The run finished after 527 seconds, with 51 model requests across roles and 110 tool calls. Its eventual reply again attributed the requester's message to someone else. The row preserves the deadline miss and includes all work to completion. The next chat started on time and overlapped that overrun. It returned the right handover colour after 130 seconds.

Of the 24 outcomes, 23 Inkling replies arrived by the deadline and all 24 Strata replies did. The latency table uses the observed wait capped at the deadline for a missed reply. Among replies that arrived on time, Inkling’s median was 36.3 seconds.

Each model encountered 17 failed memory searches on the broken embedding route. They affected seven Strata chats and ten Inkling chats. Across all tools, Strata made 115 calls and Inkling made 272. The single late Inkling message lookup accounted for 110.

## Loading an obscure browser operation

The model started with only the catalogue declaration and the name of the reviewed browser programme. All 120 real Kelpie operation definitions were searchable. A positive required the intended operation alone to be loaded. The hardware-thermometer control required an explicit answer about the missing capability and no substitute load. The browser fixture stopped at loading. [Per-trial queries, ranks and accepted loads](browser-wording.csv)

| Browser request | Model request limit | Strata | Inkling 2 Mini |
| --- | ---: | ---: | ---: |
| Direct wording, available | 4 | 4/6 | 6/6 |
| Indirect wording, available | 4 | 6/6 | 6/6 |
| Unavailable thermometer | 4 | 1/2 | 2/2 |
| Direct form-state recovery | 8 | 2/2 | 2/2 |
| Unavailable thermometer | 8 | 2/2 | 2/2 |

Inkling loaded all 12 available targets in two or three requests. The indirect descriptions of tabs, a screen reader’s hierarchy and filled-in form controls worked on both repeats for both models. On the plain form-state request, Inkling searched twice and loaded on request three. Strata listed the programme, opened two pages, found the right ID on request four and needed request five to load it. Both models had the same catalogue and the original form sentence already placed the target first on a literal search.

Inkling also reported the unavailable thermometer on call four in all four trials at the two allowances. All 18 Inkling browser rows passed their fixture checks. They represent six available wordings and one unavailable capability, with repeats. The 120-operation catalogue describes the search space. A pass establishes selection and successful activation of the requested operation. Executing the operation and verifying a browser result are separate tests.

## Measurement

Both arms exercised Nessie `e45c6009d85a3122a912ee1368b60e1d99b1686d` and Kelpie definitions from `8e2af02dd18ba648afbb1b8efda1a4e350e68f79`. Each used a fresh copy of the same synthetic database, with the same account, grants, six handovers, six message facts, one cancelled schedule and an empty published-skills inventory. The second repeat reversed case order. The local embedding endpoint returned HTTP 404. Chats used each installed model’s serving defaults through the same Nessie worker. Browser requests used temperature zero, thinking disabled and at most 384 output tokens. The models ran sequentially on the same Maxis GPU. Cache state, decoding speed, host load and model startup were not matched by alternating models per case.

The local Inkling control identified itself as `inkling-2-mini` on Maya 1.1.70, installed runtime `27daec5`, with a 262,144-token context, `Inkling-2-Mini-UD-Q4_K_XL-maya.gguf` and `mtp.safetensors`. The Strata arm used `qwen3.8-flash-next-gsq-rco-iq3_s`. Opening counts include the tool schemas and the user's words. For Inkling we replayed each captured first request on its original model with a one-token output limit. Those measurement calls ran after the timed trials and are excluded from the recorded turn counts. The earlier Strata counts used its own tokenizer calibrated against a live capture. Token counts and end-to-end time describe the local profiles. These runs collected no monetary or electricity charges.

The [implementation plan](../../plans/2026-11-25-tool-discovery-recovery.md) sets out the patches, counterexamples and measurements to run before changing production routing.
