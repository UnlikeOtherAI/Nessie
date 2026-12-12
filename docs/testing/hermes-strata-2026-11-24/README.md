# Tool discovery and refusal feedback on Maxis Strata

Search by operation ID and explicit feedback on refused checklist writes reduced the tokens spent on missing tools and failed writes. In this small comparison the largest gain came from the missing-tool case. A correct direct read and a three-operation lookup cost slightly more when the model chose its own first call.

## Paired comparison

Baseline was Nessie `88cdc0b642`. The candidate used the runtime and worker changes in this PR. dictator drove the Maxis loopback Strata chat-completions endpoint through SSH. The loaded model was `qwen3.8-flash-next-gsq-rco-iq3_s` with a reported 262,144-token context window. Requests specified temperature 0, seed 42, disabled thinking and a 220-token response limit. Each task allowed six model requests. No cloud inference was used. Cache state was shared across the sequential runs and individual outputs varied.

The fixture offered 80 numbered tab operations and three browser operations. Both arms used their respective production `ToolCatalog` for discovery, validation, schema loading and the actual offered tool schemas. Browser reads returned a synthetic title. The checklist and delegation handlers returned the corresponding source-refusal text from each revision. No external tab was read or checklist persisted. The system message and history were synthetic. This measures model interaction with the changed catalogue and refusal messages, including tool choice, without the rest of the Nessie worker or UI.

Five tasks exercised an existing ID, an absent ID, a name fragment, a three-operation lookup and a refused checklist write. Each ran twice per arm, alternating the starting arm by task and reversing it on repeat. In the [from-user trials](from-user.jsonl) the model chose its first action. The [after-result trials](after-result.jsonl) started from the same specified first search or refused write, letting the compared implementations supply their respective results. Receipt-mode counts begin at the model's next call. Earlier exploratory runs used different prompts or a simpler dispatcher and are excluded.

| Ten trials per arm | Model calls | Reported input tokens | Reported output tokens | Summed request time |
| --- | ---: | ---: | ---: | ---: |
| From user, baseline | 32 | 61,749 | 1,777 | 58.6 s |
| From user, candidate | 26 | 29,227 | 1,243 | 47.3 s |
| After result, baseline | 30 | 71,948 | 1,293 | 55.3 s |
| After result, candidate | 18 | 22,328 | 841 | 33.6 s |

These are total prompt and completion tokens, including replayed history. The request times include transport. The experiment did not measure cache-read pricing, electricity, GPU cost or production frequency.

| From-user task, two trials | Total tokens before | Total tokens after |
| --- | ---: | ---: |
| Read the named tab | 5,016 | 5,134 |
| Report a missing operation | 44,977 | 13,196 |
| Name the open-tab operation | 5,326 | 5,338 |
| Name three operations | 5,455 | 5,505 |
| Handle a requested private checklist write | 2,752 | 1,297 |

Both arms read the right title and identified the requested single and multiple operations in both repeats. The candidate reported the absent ID twice. Baseline exhausted six requests once without a final answer. One candidate answer incorrectly inferred that the numbered slots extended to 081. The fixture ended at 079. Confidence about the requested ID did not justify extrapolating the other IDs.

After the refused write, baseline issued seven more tool calls across two trials. The candidate explained the restriction without another call in both. From a fresh user request, one candidate trial asked for the unspecified checklist material before attempting a write. One baseline reply claimed a checklist existed after the fixture had refused it. These are observations on one local model and a deliberately difficult case mix.

## Catalogue size on Maxis

A separate CPU-only replay exercised the same baseline and candidate catalogue implementations with 83, 1,003 and 10,003 operations. Each catalogue contained numbered tab slots plus operations to open a tab, close a tab and read its text. Each query ran ten warm-ups and sixty measured searches per arm in alternating order. The measurement includes catalogue dispatch and result serialization. [Per-query results](catalogue-scale.jsonl)

| Search across 10,003 operations | Matches before → after | First-page bytes before → after | Warm p95 before → after |
| --- | ---: | ---: | ---: |
| Existing ID, `tab_00037` | 10,003 → 1 | 3,783 → 408 | 16.2 → 10.7 ms |
| Missing ID, `tab_99999` | 10,003 → 0 | 3,783 → 215 | 19.3 → 17.0 ms |
| Name fragment, `open_tab` | 10,003 → 1 | 3,783 → 420 | 15.0 → 14.9 ms |
| Three operations in one query | 10,003 → 10,003 | 3,783 → 3,783 | 18.7 → 17.6 ms |

The existing ID was already first on the baseline. The gain was a smaller result set. General multi-keyword ranking still admitted every sibling in this fixture.

## Signed-in chat on Maxis

The local API and embedded worker ran the candidate with an isolated PostgreSQL database and the same Strata model. Through Kelpie on dictator, the signed-in test owner opened Personal Assistant and asked whether the chat had the exact operation `tab_999`. The chat displayed a service error. The worker recorded `incomplete_stream` before any tool dispatch. The Strata log reported at least 125 seconds processing the 8,741-token prompt. Two short streaming probes also lost their connections. The host was being used for model changes that evening. Their role in the failure is unconfirmed.

This blocks release verification. The 40 fixture trials above used non-streaming completions. They establish a catalogue and refusal-feedback benefit on the tested workload. They supply no measurement of whole-chat savings or a successful interactive answer.
