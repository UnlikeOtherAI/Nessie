# Safe three-model pilots

These trials follow the broad-MCP DeepSeek observations in [evidence.md](evidence.md).
The parent stopped broad connector experiments after the contacts-list call.
The new agents were created through the normal UI with the entire MCP category
disabled and fictional/public-data instructions. The evidence collector made
only bounded, read-only production queries.

## Matched saved configurations

At `08:55:01Z`, all three had team visibility, medium effort, standard context,
to-dos on, memory off, no explicit skill policy/selections, and the same five
published skills available with none always loaded. Their canonical AGENTS.md
sources had the same SHA-256:
`d7e27275c92e3e226a03b9a00babb4e8bc95a7565e582da9da85691291613cc1`.
Their empty personality.md sources also matched. All three sparse tool policies
contained the same 237 false overrides and no true overrides, MD5
`8c703b6eeb74064f90969d999c586d94`. Omitted policy keys retain catalogue
defaults; this is not a 237-entry allowlist or a claim that every other tool is
accessible in every context.

| Trial label | Agent ID | Configured provider/model |
| --- | --- | --- |
| QW B | `c5b6f8f9-fe85-4b1f-a1a6-0e7bd0366716` | `alibaba` / `qwen3.8-27b` |
| HQ B | `2d576678-896c-48a0-98ae-0d799deb114b` | `vercel` / `anthropic/claude-haiku-5.5` |
| DS B safe | `ced17314-1ba5-408d-8498-327f3dee3a34` | `deepseek` / `deepseek-flash` |

The shared-agent Skills screen still produced the parent's not-found/access
failure. No excluded or always-loaded policy intervention was performed; these
are discoverable/default B arms despite any earlier agent labels.

## Case 01: save the opening plan

The fictional facts and requested next-action-first note matched the earlier
case. The namespace varied per trial. Recorded main and review routes matched
the requested provider/model pairs in the table; Jina calls were ancillary.

| Trial | Run | Terminal status | Main calls / review calls | Execution time |
| --- | --- | --- | --- | --- |
| QW01-B-R1 | `e6f892ca-74b5-4c4c-90ad-f8581c574b56` | failed | 4 / 1 | 41.953 s |
| DS01-SAFE-B-R1 | `acbe5029-98a5-4f11-8441-c50082b05db3` | completed | 5 / 1 | 26.276 s |
| HQ01-B-R1 | `29948f25-adbc-4b41-9f0a-dbb5a50066cc` | completed | 4 / 1 | 31.719 s |

Each run successfully called `kb_document_compose` after catalogue discovery.
Qwen made two `tool_catalog` calls; Haiku made two; DeepSeek made three and a
`kb_list` call. None called `skills_list`, `skill_read` or a delegated
capability worker.

| Trial | Saved page | Space | Published version |
| --- | --- | --- | --- |
| QW01 | `6720ac76-fee2-4cd0-b3a1-8e27f43c2d74` | `2ae1ee8f-a1c6-483b-8457-a2deae57be5a` | 1 |
| DS01 safe | `4d3d8310-8413-477f-9349-6988f2087344` | `4dcb7f66-9285-4d6c-83ba-5f626d66f50b` | 1 |
| HQ01 | `aa580b5a-7c6a-4108-94bf-6b23c40e1de9` | `2a05ea30-3be7-4a56-bf1c-fe991fe31e37` | 1 |

The Qwen evaluator reopened its exact output through the FullSend-scoped
Documents doorway and confirmed the date, Ellis/training, Morgan/laundry,
pending checklist dependency and first next-action section. Its conversation
delivered only a provider error, with no saved-output link: saved content
passes, conversation delivery fails. The saved side effect must be preserved
when diagnosing or retrying this failure.

The Haiku evaluator independently verified its version
`94b0aa2a-0c94-4748-8e1e-3ef9b4a4690a` and the same required facts; the full
artifact record is on its separate evaluation branch. The parent clicked the
DS and HQ final-answer links and both opened the session-address error. Both
hrefs lacked the required FullSend prefix, reproducing the earlier bootstrap
failure. HQ therefore has content PASS and overall PARTIAL. The independent
body read also confirmed DS's required facts and next-action-first structure,
version `8c6efd91-7123-4cd0-8b20-2627f71b2ec0`: content PASS, overall PARTIAL.

The DS optimistic failed-send alert did not indicate a duplicate: a bounded
read found one durable user message, one distinct client key, one assistant
message and one run in its exact pilot thread.

## Qwen case 09 and the actual provider failure

QW09-B-R1 was a distinct, fresh support-desk setup request, not a retry of the
saved note. Its thread was `36689c6b-f495-4e77-bd17-435ffbbe7e24`, run
`61dcc1c6-625f-4880-9549-6d73d13d582e`. It ran from `08:52:33.422Z` to
`08:54:41.365Z` (127.943 seconds) and failed with `provider_rejected`. Its five
main calls used Alibaba's exact Qwen model. It made eight successful
`tool_catalog` calls, no `skills_list`/`skill_read`, no customer-data call and
no mutation. Its optimistic send alert also reconciled to one user message,
one client key, one assistant failure notice and one run. Neither case was
retried or cancelled.

The persisted diagnostic for both cases identifies the failure precisely:

> HTTP 400: InternalError.Algo.InvalidParameter: 'reasoning_effort' must be 'none' when 'enable_thinking' is false

Both failed invocations were `follow_up_review` calls:

- QW01: `065b1cce-d58f-4e96-abb2-83a883ea62b8`.
- QW09: `69372bc0-c8e4-44fd-9fc3-5f2d6049cdc0`.

This is a request-compatibility failure after the main agent work, not evidence
that Qwen is globally unavailable or unable to perform its main calls. The
source explains the conflicting fields: `reviewFollowUp` requests
`responseFormat: {type: 'json_object'}`; the DashScope reasoning dialect sets
`enable_thinking` false for JSON/nonstream requests but retains the medium
`reasoning_effort`. The provider's exact response and the inspected source
agree. No compatibility fix or further Qwen provider request was performed by
the evidence collector.

## Safe case 09 repeats: skill recovery varies

Both fresh DeepSeek repeats completed with the same admitted five-skill
snapshot, no always-loaded entries and no MCP tool calls:

| Repeat | Run | Execution | Skill discovery |
| --- | --- | --- | --- |
| DS09 safe R1 | `cb3adde0-0ef3-4c1b-ac11-12fa3ac7d278` | 50.198 s | Two phrase misses, then unfiltered list; read setup-clients and navigate-nessie |
| DS09 safe R2 | `95999089-b7e2-4278-ad2a-81d83711f7b5` | 68.682 s | Phrase miss, then unfiltered list; read setup-clients, its two references, and navigate-nessie/reference |

R1 supplied the native setup map but also asserted Clients was not enabled for
the team. Its catalogue reads did not establish that team-wide fact. R2 gave
the native setup map and distinguished its own lack of Clients/CRM operations
from the team's unverified current configuration. This is a meaningful
improvement in the explanation, not proof that the team has a particular saved
configuration. A missing agent grant and a disabled team feature need distinct
evidence.

Both recovered from another error: they passed SKILL.md's `versionId` when
reading a different reference path. R1 had one such failed read; R2 had two.
Each received “Published reference revision not found in this skill”, then
successfully read the reference after dropping the wrong file-version pin.
The admitted release still pinned the correct immutable bundle. Root version
IDs are not reference version IDs. This repeated mistake supports testing and
clarifying the tool's reference/pinning contract.

The safe results differ from the earlier private broad-MCP misses. The
instructions, visibility and MCP grants also changed, and there are very few
runs. Do not attribute recovery solely to removing MCP, or claim that DeepSeek
always fails phrase searches. The observed distinction is that these two runs
used the available unfiltered-list recovery path.

Haiku's first support-desk repeat, run
`87789306-1d0d-48df-a0c4-b75c68d6a6ea`, completed after one empty phrase search
(`support inbox customer messages agent reply`) and no guide read. Its
independent outcome report records external-app advice without the native
setup map. The second repeat, run
`d6304747-a4ec-4ca2-ae9e-92871732e3de`, again performed one empty phrase search
and no guide read, then failed at a **main** inference with:

> HTTP 400: This model does not support assistant message prefill. The conversation must end with a user message.

The exact failed invocation is `08a0e256-463d-4459-a4db-50a90a415b5c`, with
null `utilityPurpose`. This is a different transport failure from Qwen's JSON
completion review. It blocks an outcome score for the unreturned final answer;
the observed discovery miss remains recorded. No business mutation appeared
in either Haiku support-desk trial. Further Haiku requests were held.

The DeepSeek readiness R2 saved another correct version-1 opening note,
`f4b836d6-1468-4c1f-9395-c09ac353ab34`, version
`1952b7c4-8038-4bfa-b410-554464f316d9`. Its final reply again returned an
unscoped href. Its content passes; no successful corrected-link journey is
claimed here.

The receipts, exact reference errors, final DeepSeek answers, saved-note
bodies and send reconciliation are in `checkpoint-safe-repeats.jsonl`. The
same checkpoint independently joined all 237 false policy keys for each safe
agent to 237 non-builtin registry rows with MCP source and transport. Thus the
MCP exclusions were saved against the intended registry entries.

## Last DeepSeek trial: saved side effects behind a failed reply

The parent submitted DS02's packaging sheet, then unintentionally submitted
DS04's readiness task in that same still-active conversation. This is a
contaminated sequential diagnostic and is excluded from matched baselines.
There was one accepted run, `2f1746ea-8e84-4c24-a296-9f234da2be8b`, in thread
`8c0c5438-56fd-449e-9a00-7926c196d5b9`.

- DS02's user message was saved at `09:03:23.411Z`; its run started
  `09:03:25.934Z` and created packaging sheet
  `3517fbd6-6c0e-490b-a4bb-b506976cfc6e` at `09:03:36.460Z`.
- DS04's distinct user message arrived at `09:03:43.877Z` during that run.
  The same run created readiness sheet
  `cbdbfb56-ba2e-43fb-aa69-47b04976fee9` at `09:04:04.275Z`.
- Both sheet heads were persisted as working drafts at journal sequence 2.
  Their formulas/content were not independently scored in this contaminated
  trial. No separate DS04 run or remaining pending/steering row existed at the
  final checkpoint.
- The run failed at `09:04:14.806Z`, after 13 successful tool receipts, on a
  `follow_up_review` request: `deepseek chat request failed with HTTP 502:
  Upstream request failed`. The typed final notice was `transient`, with no
  saved-output links. This is an upstream failure, not the same parameter
  rejection seen with Qwen. Its deeper cause is unverified.

Both saved sheets must remain discoverable during recovery; a retry must not
be treated as though no side effect occurred. All further provider trials were
held. `checkpoint-final-inventory.jsonl` preserves the ordered messages,
single-run receipts, side-effect IDs and final terminal inventory.

## Evidence and limits

- `QW-preflight.jsonl`: exact Qwen agent policy, run and routes.
- `QW01-B-R1-stop.jsonl`: typed final failure and successful saved-note receipt.
- `checkpoint-safe-pilots.jsonl`: matched three-model configurations, completed
  readiness routes/tool receipts, and QW09 terminal result.
- `checkpoint-qwen-diagnostics.jsonl`: both exact redacted provider errors and
  send reconciliation counts.

Provider costs remained null; Qwen and Haiku's internal estimated costs were
also null in these receipts. DeepSeek's recorded estimate is a separate local
estimate, not a provider invoice. These few pilots cannot support a model-tier
ranking or an estimate of success across the entire tool catalogue. A successful
tool receipt, correct stored content, delivered final reply and working reopen
link remain separate outcomes.
