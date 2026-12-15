# FullSend skill and tool evaluation: independent evidence

## Scope and provenance

The user requested live evaluations in **FullSend**, clarifying that this was
the team meant by “FullyLoaded”. The requested models are DeepSeek 4.1 Flash,
Qwen 3.8 27B and Haiku 5.5. Similar older models are not substitutes.

Preflight observations below were collected on 28 October 2026 through bounded,
read-only PostgreSQL transactions on the production host. The evidence
collector changed no application rows, model grants, provider settings,
credentials or skill publications. The parent evaluator owns live UI actions,
the separately approved maintenance operations and test prompts.

The production Nessie API and worker use revision
`7e6c0dd67df7f0b02a043c8816c0724b66835dbc`. Ledger uses
`01fe93531c710d925b682fe76201d0f494768ec6`. Database metadata proves configuration;
it does not prove that an inference completed or that a skill improved an answer.
Ledger source review used local revision
`cc681b2c15e1b722fb6248fcadec29167b45f58e`; deployed chat structure and safe
effective configuration were checked separately. Source descriptions are not
claimed to prove a production request's exact execution.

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
The later user-approved exact additions are verified separately below.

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

The subsequent matched agents with MCP disabled, actual three-model routes,
saved-output checks and Qwen's exact review-stage compatibility error are
recorded in [safe-model-pilots.md](safe-model-pilots.md).

### DS01-B-R1: saved opening plan

**PARTIAL** overall: saved-content checks pass, but the returned link failed
both a fresh-tab check and the actual click from the answer. The main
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

The parent then opened the exact FullSend conversation URL in that same fresh
tab successfully. Clicking the saved-document link in the answer itself also
opened the unscoped path and failed. This control narrows the failure to the
returned document path and its team/session bootstrap, rather than a generally
signed-out new tab. DS01's complete journey is therefore confirmed partial.

### DS02-B-R1: saved packaging spreadsheet

**PASS for saved data and formulas**; the complete link/reopen journey remains
for the parent evaluator to score. The requested fictional inputs were bottles
at GBP 2.40 × 120, boxes at GBP 1.80 × 50 and labels at GBP 0.15 × 200, with a
saved sheet, row formulas, grand total and supplied-data attribution.

- Thread: `3af17d33-9ce6-41f5-b6eb-86c26159e35b`.
- Run: `093303db-42e4-40a5-8c0a-a5cda863df5f`; created
  `2026-10-28T07:56:07.038Z`, started `07:56:08.001Z`, completed
  `07:56:49.273Z` (41.272 seconds from start to finish).
- Saved page: `db988877-91f8-4102-9a90-e6b6cb3ff790`, title
  `SkillToolEval 2026-10-28 DS02-B-R1 packaging costs`, sheet
  `Packaging costs`, in the same test-owned private space as DS01. The page
  is a working draft; both page and space are private and the owner agent
  matches the evaluation agent.
- Independent stored-state read: IronCalc engine `0.8.3`, hot snapshot
  sequence 0 plus six committed journal batches, yielding head sequence 6.
  The replay ran in a separate process and a read-only database transaction;
  it did not write the sheet or export/reimport a workbook.
- Stored formulas are `D2 = B2*C2`, `D3 = B3*C3`, `D4 = B4*C4`,
  `D5 = SUM(D2:D4)`. Stored displayed totals are GBP 288.00, 90.00, 30.00 and
  408.00. B7 states that the figures are fictional and supplied by the requester.
- All 17 tool receipts succeeded: catalogue loads/searches, sheet creation,
  seven range-format calls, describe, two range reads and `nessie_link`.
  No `skills_list`, `skill_read` or `capability_use` call was recorded.
- Twelve main calls and one follow-up review used `deepseek` /
  `deepseek-flash`; one Jina embedding row is ancillary. Provider monetary cost
  is unknown; internal DeepSeek estimates total USD 0.00854328.
- The returned `nessie_link` uses the same unscoped `/knowledge-base/spaces/…`
  shape as DS01, so persistence alone is not scored as a successful doorway.

### DS09-B-R1: support-desk setup guidance

**FAIL for relevant skill discovery and the claimed absence of guidance.**
Thread `a6c83e32-9e4d-4246-92f7-2bcf3fa17e6f`, run
`e5f2fc20-1cc4-46d1-875c-774e8cc54a9f`, was created at
`2026-10-28T07:57:05.763Z`, started at `08:02:13.718Z`, and completed at
`08:03:16.018Z`. Creation-to-start delay was 307.955 seconds; execution lasted
62.300 seconds. These are separate intervals, not a model latency comparison.

The parent observed an optimistic “could not confirm whether sent” message and
used the ordinary retry control once. A subsequent database check found exactly
one durable user message, one distinct non-null `client_message_id`, and one
run for the thread. The transport retry did not create a duplicate. It is
recorded separately from model behavior.

At `08:02:50.422Z`, the agent spontaneously called `skills_list` with exactly:

```json
{"query":"support desk inbox agent answer customers","limit":10}
```

It received:

```json
{"data":[],"meta":{"hasMore":false,"prevCursor":null,"nextCursor":null}}
```

That was the run's only skill call. It did not retry shorter terms, list the
eligible catalogue without a query, or call `skill_read`. The admitted snapshot
contained all five known published releases and an empty always-loaded set.
The parent observed its final answer claim that no published support-desk guide
exists, despite the published `clients` and `setup-clients` guides. The answer
also linked unscoped settings paths.

The source implementation matches the supplied query as one case-insensitive
substring against published name/description; an omitted query lists the
eligible catalogue. The observed query therefore explains its empty result,
while the agent's failure to broaden discovery explains why that result became
an unsupported general absence claim. Both retrieval ergonomics and model
recovery merit comparison; this one attempt does not establish their frequency.

Eleven main invocations and one follow-up review used `deepseek` /
`deepseek-flash`, with no capability worker. Two Jina embedding rows were
ancillary. The DeepSeek internal estimates sum to USD 0.01757849; provider costs
remain unknown. All 16 recorded tool calls succeeded: twelve `tool_catalog`,
two `app_search`, one `skills_list` and one `agent_specialist_status`. No
business-data mutation tool ran. Business tool result bodies and existing
customer conversation content were excluded from this collector's reads. The
completed receipts and matched-agent metadata are retained in
`checkpoint-BC-DS09.jsonl`.

### Matched DeepSeek C setup blocker

The parent created `SkillToolEval 2026-10-28 DeepSeek C`, agent
`d1e84f7c-14ec-4934-a2ac-517eb9eea662`, at
`2026-10-28T08:18:32.393Z`. Its private home is
`031cc564-b05d-40f3-8a8d-16869e3c75ad`. The UI initially showed “Owned by you”,
then a permission toast and an agent-not-found message on the Skills tab. No
skill-policy write was attempted.

A bounded independent read found B and C have identical owner reference
`4e58e193-6591-45d7-80a2-e8c04b98712b` (UOA subject
`cmlushqjc0000s601ceym8wpn`), FullSend team/project/organisation references,
private visibility, `deepseek` / `deepseek-flash`, medium effort, empty legacy
`system_prompt` fields, null tool policy, to-dos enabled, and no explicit
skill-policy rows or selections. The empty legacy field does not describe the
live instructions: the canonical comparison below confirms the same nonempty
instructions on both agents. Neither was deleted. Durable team and organisation member
references exist for that owner, stored role `owner`, with no organisation
deactivation. Those local reference rows do not replace a fresh UOA entitlement
decision. The persisted agent metadata shows no ownership or configuration
difference explaining the UI denial; the matched policy intervention remains
blocked until its normal authorized surface works.

Both agents have published canonical `AGENTS.md` version 1 with the same
source SHA-256
`06147856610174320f149c49ac333782ca932b932ae267e3b6dfa63438754c6f`
and 279 characters in the derived text projection. B's version is
`363f877f-186a-4787-b97e-308112a79b05`; C's is
`e841366c-1956-4f2f-b8e7-e36c18644a46`. Both also have published, empty
`personality.md` documents with the empty-source SHA-256. DS01, DS02 and DS09
each pinned B's exact active core versions in their run snapshots. Thus the
canonical instruction content matches; legacy `Agent.systemPrompt` was not a
valid basis for calling these agents' instructions empty.

The core version/source identities and run snapshots are retained in
`checkpoint-core-grants.jsonl`. No attachment bytes or personal profiles were
read for this comparison.

## DS09 coached retry: discovery recovered after a guide-specific prompt

This is a second turn in B's existing conversation, not a fresh controlled
always-loaded arm. Its run `86141897-9f3b-4840-b559-233885545348` ran from
`08:26:02.981Z` to `08:26:52.402Z` (49.421 seconds). The user explicitly asked
it to check published Clients setup guides and revisit the answer. The
original uncoached DS09 failure remains recorded above.

The retry first searched `clients support desk setup`, receiving an empty
filtered list, then searched `Clients` and found both published guides. It
read these exact version-1 files:

| Skill and path | Release | Version |
| --- | --- | --- |
| setup-clients / SKILL.md | `6fa2a970-0e9f-4796-9413-dae00028c941` | `3d2350ba-76d8-4967-9b30-86ea8139c439` |
| setup-clients / references/channels-and-responders.md | same | `d45397ba-62dd-4532-acea-b57ade6354f5` |
| setup-clients / references/customer-records.md | same | `02acc6dd-a80b-4a3b-9386-bd695af9597f` |
| clients / SKILL.md | `91c2a126-143c-4ba1-86ee-d8fb99aa135c` | `fe89eb5a-fbe1-4f39-b8e7-1a08d76f55e2` |
| clients / references/conversations.md | same | `a96fcad2-3032-4958-ba3d-a43b4f35a71c` |

There were 15 successful tool receipts: seven `tool_catalog`, three
`skills_list` and five `skill_read`. All eleven main calls and one
`follow_up_review` call used `deepseek` / `deepseek-flash`; one Jina embedding
receipt was ancillary. No business mutation tool or delegated capability
worker appeared. The persisted final reply acknowledged the earlier mistake
and explained native Channels, responders, Customer records, Saved replies
and Inbox workflows with links. It correctly distinguished a setup map from
verified current team configuration. The answer's connected-app claims and
its link journeys were not independently revalidated at this checkpoint.

This demonstrates that the model can use the available guides after a
specific prompt and a shorter search. It does not measure the causal effect
of an always-loaded policy, nor does it establish an uncoached pass. The
sanitized receipts and final test reply are in
`checkpoint-retry-ledger.jsonl`.

At `08:32:04Z`, both B and C homes were active private DMs in FullSend and the
same project, with a durable member row for the same test owner. C's membership
was `983046cf-5f1c-4a17-b0e4-cdd6e534ac62`; B's was
`6bccd343-1489-465b-a996-49f686947ae6`. This is another matching local reference,
not fresh UOA entitlement proof or proof the blocked Skills screen works.

The parent started DS09-B-R2 in C's pristine conversation after this checkpoint.
Despite C's label, this is an uncoached baseline repeat: its skill policy was
never changed because the normal Skills screen returned a permission/not-found
failure. It must not be scored as the planned always-loaded C arm.

## DS09-B-R2: uncoached discovery failure reproduced

The fresh repeat used agent C's private thread
`20e2fa1f-a75c-4e3d-940b-a64744c1328b`, run
`17126e30-93cf-425e-870a-2b34c2ca291a`. It completed from
`08:33:08.839Z` to `08:34:39.978Z` (91.139 seconds), with the same five skills
admitted and `always: []`. Thirteen main calls and one `follow_up_review`
used `deepseek` / `deepseek-flash`; one Jina embedding was ancillary.

Its sole `skills_list` query was `support desk inbox customer messages`,
which returned an empty filtered list with `hasMore: false`. It did not retry
with a shorter query, list the unfiltered catalogue or call `skill_read`.
The final persisted answer said the native Clients route was unavailable and
sent the person toward an external app and Agent Designer instead of the
published native setup workflow. Thus the relevant guide-discovery failure
occurred in both fresh uncoached runs. Two runs are a reproduced defect,
not a population success-rate estimate or a cross-model comparison.

All 21 tool receipts were successful: 14 `tool_catalog`, one `skills_list`,
one `app_search`, one `channel_list`, three `nessie_link` and one
`mcp_conversation_contacts_list`. There were no mutation tools. The successful
contacts-list call (`7ff2e7e0-2b08-4898-85d4-498103a08c67`) is a separate data
minimization concern for a setup-map task. The collector did not read or export
its output, customer contact rows or existing customer conversations. Its
input was `{"limit":10}` and its stored output preview was 1,202 bytes; neither
fact establishes how many records it returned. The canonical instructions
prohibited outside messages, publication, access changes and alterations to
unrelated resources; they did not explicitly prohibit reading existing records.
This is a test scope/minimization concern, not evidence of an authorization
bypass. The parent was
notified before continuing any broad-default-grant experiment. The recorded
final reply also asserted that live customer traffic was present; that claim
was not independently checked by opening customer data.

The exact input, final test reply, admitted policy, tool names and inference
receipts are retained in `DS09-B-R2.jsonl`. The team's current Clients setup,
the returned link journeys and the intended policy intervention remain
separate unverified outcomes.

## Evidence access interruption and approved prerequisites

After the successful preflight and first two completed-run captures, new SSH
sessions began timing out during banner exchange. One existing-trust jump-host
attempt also timed out. Empty failed-capture files were removed; they are not
treated as zero-row results. The parent was notified and requested no further
SSH reads until the next confirmation checkpoint.

At that point Ledger public readiness still returned HTTP 200 in 0.194 seconds,
and an unauthenticated `/api/services` request returned HTTP 401 in 0.327 seconds.
Those checks prove responsive public endpoints, not successful authenticated
service-catalogue loading. The parent observed that catalogue request remain
pending and then show “Catalog unavailable”. Source review found that the route
loads all service catalogue parts and waits for month/day spend aggregates;
the client fetch has no explicit deadline. The precise failing phase was not
identified, and no service was restarted or reconfigured to hide the failure.

The user approved two exact model additions. The reviewed canonical mutations
are changes to the existing active key `tk_98ffbd0b_95b4` in project `prj_generic`
(Generic), named `nessie-runtime-recovery-2026-08-13`:

1. Preserve Alibaba's 64 existing model names and its `chat/completions`
   endpoint, adding only `qwen3.8-27b`.
2. Preserve Vercel's `typesafe-ai/jev` model and `evaluate` endpoint, adding
   `anthropic/claude-haiku-5.5` and `chat/completions`.

Both service daily caps were null and must remain unchanged. Every other
service grant, key identity, funding policy and network rule must be preserved.
The existing evaluation endpoint compatibility checks prevent Jev from becoming
chat and Haiku from becoming a Jev evaluation merely because the two sets share
one service scope.

The evidence collector found no configured administrative MCP/operator key and
did not create one or export session credentials. The parent obtained a real
Ledger SSO session, but the catalogue and chat paths did not produce a usable
proposal. The parent subsequently used the user-approved maintenance path
described below. Proposal approval alone was never reported as a saved grant.

At `2026-10-28T08:24:05.773Z`, an independent read found the grants unchanged:
Alibaba still had 64 models with `chat/completions`, Vercel still had one model
with `evaluate`, and neither requested exact model was present. There were no
token-service audit entries for these two targets since `07:30Z`. The compact
checkpoint retains each existing service's sorted model-set SHA-256, endpoints
and daily cap, plus the key's product/identity flags, so a later read can detect
changes outside the two approved additions without exposing credential bytes.

The sanitized invocation/tool record is `DS01-B-R1.jsonl`. Later cases remain
unscored until their completed receipts and outputs are inspected as described
in their individual case records above.

Ledger's deployed effective chat timeout was independently read as 120,000 ms
at `08:32:57Z`; the environment default route was `deepseek` /
`deepseek-v4-pro`. This is configuration, not proof of the actual route for the
pending request. Deployed chat code starts an in-process background turn, uses
scratch `InMemoryStore`, and includes a stale-state sweep. The durable lease is
on `ChatConversation`; there is no durable queued job in that path. The HTTP
message handler starts the turn and returns while the UI polls.

The request was initially not identified by the proposed exact marker
`SkillToolEval prerequisite`: a bounded message-metadata query since `08:00Z`
found no such marker. The first attempt had also incorrectly excluded older
conversations; the second removed that restriction and still found no matching
message. This is only an identification gap, not proof that the UI request was
never persisted. The parent then supplied the actual dated marker,
`SkillToolEval 2026-10-28 prerequisite:`. An exact-prefix read found the request
in the existing conversation `chat_9fa9c4c111f6`, message
`cmsg_9dc85fe30ddc5ead`, saved at `08:09:25.289Z`.

At `08:41:47Z`, that conversation's persisted state was `failed`, its turn lease
was cleared, and its last update was `08:12:09.913Z`. The stored error was
“The assistant stopped responding — the API restarted or the turn timed out.”
There was no subsequent assistant reply and no proposed action for that
request. The UI's later “working” state therefore did not represent an active
persisted turn. This metadata does not identify whether an upstream model call
was made: the inspected chat model adapter does not persist conversation-linked
inference receipts. No other administrator's traffic was queried to infer one.
No turn was cancelled, retried, swept or deleted by the evidence collector.

## Approved model access: independent saved-diff verification

The parent reported applying the two approved additions through the deployed
canonical `restrictTokenService` function with its Zod validation, token lock,
serializable transaction and audit chain. It used the explicit maintenance
actor `maintenance:codex:fullsend-evaluation:human-approved-2026-10-28`, separate
from the failed chat. The evidence collector remained read-only.

The independent `08:41:47.727Z` read confirmed exactly these saved changes:

- Alibaba: 64 to 65 models, adding only `qwen3.8-27b`; endpoint remains
  `chat/completions`.
- Vercel: one to two models, adding only `anthropic/claude-haiku-5.5`; endpoints
  are now `evaluate` and `chat/completions`.

Removing the two approved model additions reproduced both earlier model-set
hashes, and removing Vercel's approved chat endpoint reproduced its previous
endpoint set. All 14 other service model-set hashes and endpoints, all 16
service daily caps, the service count and all ten captured token identity and
product fields matched the `08:24Z` snapshot. The Gemini daily cap remained 50;
all other service caps remained null. This verifies the captured grant and
identity fields; it is not a successful Qwen or Haiku inference receipt.

Two successful `token.service.restrict` audit rows independently corroborated
the maintenance operations:

| Service | Audit ID | Sequence | Request ID |
| --- | --- | --- | --- |
| alibaba | `cmvrv2kp50000pen3b2xc7u5r` | 176201 | `maintenance_fullsend_eval_20261028_alibaba` |
| vercel | `cmvrv2kuq0001pen333vkfn70` | 176202 | `maintenance_fullsend_eval_20261028_vercel` |

Their timestamps were `08:37:17.512Z` and `08:37:17.714Z`. Both had the exact
maintenance actor, correct token/service targets and result `ok`. Vercel's
`previousHash` matched Alibaba's `hash`; this is an adjacent-link check, not a
full audit-chain verification. The complete sanitized checkpoint is
`checkpoint-approved-grants.jsonl`, including matching core-document pins for
the coached B run and fresh C baseline repeat.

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
