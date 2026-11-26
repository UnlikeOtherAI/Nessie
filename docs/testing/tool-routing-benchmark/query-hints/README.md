# Optional tool-search words in the Personal Assistant prompt

This is the line the experimental Personal Assistant saw on Maxis.

```text
Tool search hints: messages · documents · skills · schedules · calendar · mail · people · channels · tickets · clients · browser · memory · jobs · conversations · cards · specialists
```

The agent can search in its own words. For “there's a write-up about Eiderbank somewhere in our paperwork,” the version with the hint line searched for `documents search`, loaded the document search tool and found the packing colour. The current version searched for `docs search` and also found it.

The renderer checks the current run’s catalogue against a short list of product words. With document and skill readers it produced `documents · skills`. With the schedule reader alone it produced `schedules`. With no matching operation it omitted the line. The check with 10,000 additional unmapped fixture operations still produced one word, `documents`. None of these lookups loaded a tool. Access to a particular record, a working connection, and permission for a write are decided when the agent uses the tool.

## What the model receives

The [current opening](current-opening.md) shows the actual seven messages in order and the eight function names. The [persona opening](persona-opening.md) shows the experimental first message, including the full Unslop skill. Both examples use the same synthetic requester and a fresh conversation with an empty published-skills inventory.

| Tokens on the same captured input | Current | Query instructions | Query + words | Compact | Persona + Unslop |
| --- | ---: | ---: | ---: | ---: | ---: |
| First system message | 2,609 | 2,599 | 2,635 | 1,547 | 947 |
| Other six messages | 522 | 522 | 522 | 522 | 522 |
| Eight function schemas | 1,774 | 1,774 | 1,774 | 1,774 | 1,774 |
| Chat template | 47 | 47 | 47 | 47 | 47 |
| **Full opening** | **4,952** | **4,942** | **4,978** | **3,890** | **3,290** |

The 16 optional words added 36 tokens over the query-only version. Moving feature instructions out of the shared opening accounts for most of the saving in the two smaller versions. The counts above hold the user message, tool schemas and time message fixed. The conversations below use their actual openings.

## Results from 50 chats on Maxis

The two smaller openings met the pilot’s size, answer and request-count criteria. With three published skills, the **Persona + Unslop** version reached **3,723 tokens** and answered from the skill body. Across the ten submissions it used three fewer main-model requests than Current. Its median reply took 6.5 seconds longer and it generated 17.9% more output tokens.

| Configuration | Supported answers | Opening with zero skills | Opening with 3 skills | Main / all model requests | Ledger input / output tokens | Median / p95 time to reply |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Current | 10/10 | 4,954–4,968 | 5,395 | 39 / 49 | 188,129 / 7,496 | 22.7 / 55.4 s |
| Query instructions | 9/10 | 4,943–4,959 | 5,378 | 36 / 46 | 173,241 / 7,693 | 26.7 / 56.7 s |
| Query + words | 10/10 | 4,979–4,994 | 5,422 | 36 / 47 | 168,420 / 8,682 | 27.1 / 49.5 s |
| Compact | 10/10 | 3,892–3,906 | 4,331 | 36 / 46 | 157,034 / 8,061 | 26.2 / 50.5 s |
| Persona + Unslop | 10/10 | 3,291–3,307 | 3,723 | 36 / 46 | 142,871 / 8,840 | 29.2 / 46.9 s |

Each row covers the same ten submissions in fresh chats, with one inventory question repeated. All five configurations checked the empty inventory on both attempts and opened the correct published skill in the populated case. The compact version took four then five main-model requests on the repeated inventory question. All the others took four both times. The query-only rewrite returned a transient failure. It counts as a failed assignment. The fixture embedding endpoint also returned 404 on memory calls; the message searches still recovered the requested colour.

The hints changed the words Strata searched with. Query-only and Query + words used **36 main requests each**. The transient failure prevents attributing their one-answer difference to the hints. Fitting the full opening under the budget took changes to the rest of the prompt.

The Persona version moved the shared-browser setup instructions behind tool loading. It gave the right role and settings path, but needed **four requests** where Current needed one. It needed six requests to read the published skill against Current’s four. On the English document question it printed the internal space and page IDs in place of a readable source link. These are concrete regressions in individual tasks even though the aggregate request count fell.

The prompt variants remain local experiments. For the next candidate, retain the readable-link instruction in the common rules and make setup guidance discoverable from an explanation-only request. Compare those cases alongside a non-PA persona, a populated catalogue, and requests needing the deferred mail or delegation instructions. A wider rollout needs measured charges for its funding route. This local run measured input and output tokens and elapsed time, with no metered model charge.

The five populated-skill requests were replayed against the resident Strata server with a one-token output limit. Its prompt counts matched all five recorded values exactly. All 50 openings used identical function declarations after canonical JSON serialization. The nine original empty-inventory submissions preceded the populated one in each database. Persona ran last on the shared GPU after a corrected adapter import. The ten initial [fixture failures](setup-failures.csv) produced no provider capture. The corrected arm repeated every submission on a fresh database. Timing is descriptive; at ten observations the p95 is the slowest observed reply. [Run-level CSV and review notes](results.csv) · [Cases and protocol](protocol.md)
