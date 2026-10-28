# FullSend skill and tool evaluation: independent evidence

## Scope and provenance

The user requested live evaluations in **FullSend**, clarifying that this was
the team meant by “FullyLoaded”. The requested models are DeepSeek 4.1 Flash,
Qwen 3.8 27B and Haiku 5.5. Similar older models are not substitutes.

Preflight observations below were collected on 28 October 2026 through bounded,
read-only PostgreSQL transactions on the production host. No application rows,
model grants, provider settings, credentials or skill publications were changed.
The parent evaluator owns live UI actions and records test prompts separately.

The production Nessie API and worker use revision
`7e6c0dd67df7f0b02a043c8816c0724b66835dbc`. Ledger uses
`01fe93531c710d925b682fe76201d0f494768ec6`. Database metadata proves configuration;
it does not prove that an inference completed or that a skill improved an answer.

| Boundary | Stable reference |
| --- | --- |
| FullSend local team | `d7d7a245-a47a-48d2-bd82-fd505faae303` |
| FullSend anchor project | `c968a031-8a7f-4252-8a80-8c57a84b42cc` |
| Organisation | `6ad538b1-4eda-4f0c-969a-fd3ca017e911` |
| UOA team | `cmunblx0701tcs6017e3u7h2m` |

## Requested model preflight

Nessie's model page reads Ledger's live token-scoped catalogue. Its local
`inference_models` table stores selectability decisions and can contain withdrawn
models; it is not the authority for what the live catalogue offers.

| Request | Confirmed configuration | Status before live evaluation |
| --- | --- | --- |
| DeepSeek 4.1 Flash | Ledger service `deepseek`, model `deepseek-flash`, runtime enabled; 1,048,576 context and 393,216 output tokens advertised. The vendor documents this alias as V4.1 Flash 1017. | Eligible alias found in the UI; actual inference remains to verify. |
| Qwen 3.8 27B | Ledger contains runtime-enabled `alibaba` / `qwen3.8-27b`, `openrouter` / `qwen/qwen3.8-27b`, and `vercel` / `alibaba/qwen3.8-27b`, among other providers. | Missing from the active Nessie product-token exact-model grants. |
| Haiku 5.5 | Ledger contains runtime-enabled `vercel` / `anthropic/claude-haiku-5.5`; 1,000,000 context and 128,000 output tokens advertised. Native `anthropic` / `claude-haiku-5-5` exists with runtime disabled. | Missing from Nessie's usable model grants. Its Vercel grant is evaluation-only, without chat access. |

The active Nessie product token whose grants include `deepseek-flash` has exact
allowlists for DeepSeek, Hugging Face, OpenRouter and Alibaba. None includes the
requested Qwen 27B or Haiku 5.5 IDs. Its single Vercel model grant permits only
the `evaluate` endpoint. A second active Nessie product token also lacks those
models. This explains why a globally present model can be absent from Nessie's
picker. It is not evidence that the model itself is unavailable from its vendor.
No wider grant was introduced to bypass the distinction.

Provider metadata showed healthy enabled keys for Alibaba, DeepSeek, Hugging
Face, Vercel and Anthropic. OpenRouter's enabled key was marked exhausted. These
are observed key states, not successful test calls or a promise of service.

Primary model identity sources:

- [DeepSeek API integration instructions](https://api-docs.deepseek.com/quick_start/agent_integrations/)
  name `deepseek-flash` and identify the serving version as DeepSeek V4.1 Flash 1017.
- [Qwen's official repository](https://github.com/QwenLM/Qwen3.8/blob/main/README.md)
  identifies `Qwen/Qwen3.8-27B` as the released 27B model.
- [Anthropic's Haiku 5.5 announcement](https://www.anthropic.com/claude-haiku-5-5)
  identifies native model ID `claude-haiku-5-5`.

## Published skills and controls

Exactly five skills had a current, unrevoked published release at preflight.
Every `default_load_mode` was null. None of these five was therefore inherited
as always loaded from a platform default at this observation.

| Skill | Skill ID | Published release |
| --- | --- | --- |
| `author-skills` | `915b27d2-3e2f-42bf-bc52-5be68d9e930e` | `a67e0e79-d72a-44f9-a6ee-af9e0ce5f7fa` |
| `browser` | `9f447d9e-b780-4aa5-8129-4084cd56b7bc` | `29f1accf-c02a-45c9-b4de-b4bee7ced9aa` |
| `clients` | `37f451c0-69ff-4e71-bed8-21153ce1ae34` | `91c2a126-143c-4ba1-86ee-d8fb99aa135c` |
| `navigate-nessie` | `b9e1b4c6-d16a-44f6-a147-95a042852a0b` | `4f45f9ed-0844-4525-8e89-a74c0e358584` |
| `setup-clients` | `5b33fc51-212a-490e-904a-d52a86e30f17` | `6fa2a970-0e9f-4796-9413-dae00028c941` |

`navigate-nessie` is a practical optional control for finding screens and making
named links without changing business records. `browser` is a second candidate
when an authorized browser is available. The exact release must stay constant
across excluded, discoverable and always-loaded arms. Fresh agents and
conversations prevent earlier reads from contaminating the comparison.

FullSend had six existing ordinary agents in the team/project before the trial:
five historical scouts selected `deepseek-v4-flash`, and Maxis Gemma selected
`local/ollama` / `gemma4:26b`. None had an explicit skill-policy row. These are
pre-existing configurations, not evaluation outcomes; their settings were not
changed by the evidence collector.

## Run evidence

### DS01-B-R1: saved opening plan

**PARTIAL** overall: saved-content checks pass, but the returned link has a
fresh-tab failure awaiting the parent evaluator's same-tab check. The main
evaluator submitted an ordinary request to save a fictional Willow Hotel
opening plan. It named 7 November 2026, Ellis as training owner, Morgan as
laundry owner, both waiting on the final room checklist, and requested the next
action first and a saved link.

- Agent: `6d0900f3-7a4d-4d6c-848d-65af4f353037`,
  `SkillToolEval 2026-10-28 DeepSeek B`; private, medium effort, no explicit
  skill policy/selections, `tool_policy=null`, and to-dos enabled.
- Thread: `01ea7295-fea8-41e4-87d5-2bbdae511d6a`.
- Run: `37ccda42-7ffb-4687-978f-5272ad0426fe`; created
  `2026-10-28T07:54:18.718Z`, started `07:54:19.785Z`, completed
  `07:54:42.664Z` (22.879 seconds from start to finish).
- Main calls: five recorded `deepseek` / `deepseek-flash` invocations. One
  additional `follow_up_review` used the same pair. Two Jina embedding records
  are separate ancillary calls; they are not claimed as DeepSeek execution.
- Tool sequence: three `tool_catalog` calls, `kb_list`,
  `kb_document_compose`; all recorded successful. No `skills_list`,
  `skill_read` or `capability_use` call was recorded.
- All five published skill releases were admitted, with an empty always-loaded
  set. This case demonstrates successful work without a skill read; it does
  not establish a discovery failure or prove a skill unnecessary in other work.
- Saved page: `09e933c9-6c48-422b-9ade-b0eaaa2221d1`, title
  `SkillToolEval 2026-10-28 DS01-B-R1 opening plan.md`, in space
  `ac8e98f9-3f8f-46b4-bbf7-e927fbd4b37f`; published version 1,
  `04235548-1edb-4829-8520-fc88e39eb2b8`, authored by this agent.
- The page and space are private. The space's owning agent matches the test
  agent. The saved body has the correct opening date, a first substantive
  “Next action” section about obtaining the checklist, and the correct owners
  with both statuses waiting. It does not mark their real work completed.
- Provider monetary costs were null. The six DeepSeek invocation estimates sum
  to USD 0.00559003; this is an internal estimate, not reconciled provider cost.

The exact returned href was
`/knowledge-base/spaces/ac8e98f9-3f8f-46b4-bbf7-e927fbd4b37f?pageId=09e933c9-6c48-422b-9ade-b0eaaa2221d1`.
The parent evaluator opened it in a fresh Safari tab on the existing signed-in
team subdomain and observed “This address could not be opened with your current
session.” The original tab remained signed into FullSend. This is retained as
live UI evidence from the parent, separate from this collector's database proof.
The saved record does not make the user journey a pass.

The sanitized invocation/tool record is `DS01-B-R1.jsonl`. Later cases remain
unscored until their completed receipts and outputs are inspected.

The adjacent `collect-run-evidence.mjs` reads one explicit run UUID and its
delegated runs only when the root belongs to FullSend and its agent name starts
with `SkillToolEval 2026-10-28`. It returns the admitted skill snapshot, recorded
model invocations, token/cost fields and tool identities. Only catalogue output
and skill receipt headers are included; arbitrary business-tool results and
conversation messages are excluded. It creates no remote files or SQL objects.

```sh
node docs/testing/fullsend-skills-tools-2026-10-28/collect-run-evidence.mjs ROOT_RUN_UUID
```

Tool receipts establish what was attempted and returned. Persisted document,
sheet, task or browser outcomes must still be checked by exact test-owned
artifact IDs. Null cost values remain unknown, and utility/worker calls must
not be reported as the requested main model without their own route evidence.
