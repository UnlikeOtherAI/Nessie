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
failure. HQ therefore has content PASS and overall PARTIAL. DS has a saved
receipt and failed returned-link journey; its independent body read is recorded
at the next artifact checkpoint.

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
