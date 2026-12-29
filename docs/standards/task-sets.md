# Sequential task sets

People see one name for the feature: **Batch job**. `task set` is the name in code, routes, tool ids and here.

Task Sets live at **Admin › Automations › Batch jobs** (`/admin/automations?tab=batch-jobs`). A Documents
file version has a **Process with Batch Job** entry. The same set detail owns
configuration, its paginated Items table, progress, processor availability,
Pause/Resume/Cancel/Retry/Skip and the saved output link. Health alerts link
back to this detail. A receiver is optional. An unfinished set's configuration
and its items save as they change — a choice at once, typed words and the
field mappings when typing rests — sending only what differs, and a set or
item that does not validate is held with its rules on their fields; creating
a set or adding an item keeps its button.

While Add item is pending, web, iOS and Android lock the instructions, input,
prerequisites and dialog dismissal. A refusal reopens those controls with the
same draft and client key. Only success clears the draft and closes the editor.

Creating a job also locks its fields until the request settles. A successful
create opens the job only from the form that sent it. If the person left,
the job is available in the list. Web removes a matching local draft and
keeps any newer edits. Native forms clear corrected validation errors as
the person edits, in line with the web form.

Clearing a required field or breaking the JSON retires earlier edits still
waiting for the typing delay or a previous request. A request already sent
can finish. The editor keeps changed fields together until the latest valid
edit succeeds. A superseded save cannot report success or offer a stale retry.

The web form maps local validation issues to the control that can correct them.
The processor picker represents both provider and model, so it has one message.
The receiver conversation and instructions each have their own. A failed create
keeps the draft and clears each corrected field's message without another submit.

Opening an item or following a prerequisite changes only `item` in the job's
query string. Close removes that key. The Items table keeps its page, cursor,
direction and page size even when the prerequisite belongs to an earlier page.

## Execution contract

One set processes one item at a time, in its persisted sequence. Dependencies
may name distinct earlier items in that set. Every dependency must have a
committed result; explicitly skipping it leaves dependents blocked until the
person changes their prerequisites. No model decides which row runs next.

`maxParallelRequests` limits concurrent sets sharing a processor resource.
The smallest active set limit applies to that resource. Local inference also
uses its physical resource limit, default one, shared with ordinary agent
calls and with Desktop/executor hosts running as the same OS account.
The signed resource key and durable local coordinator are documented in
[local Ollama agents](local-ollama-agents.md). They do not govern unrelated
programs calling Ollama directly. Hosted limits govern Task Sets, not unrelated
provider clients. Lowering capacity drains occupied slots.

An item gets a Run and Task only when admitted. Database locks and a partial
unique index enforce one running item per set. The run executor token fences
step-journal and result commits. Result, provenance, item status, cursor,
counts and the next queued wakeup commit in one transaction. A bounded sweep
recovers stranded work; it never imports a whole dataset into queue payloads.

The step journal saves model and tool results. A completed step replays its
receipt. Local generation is additionally idempotent by its durable invocation
identity. An answer cut off at the model's output capacity is continued in the
next step and the pieces are joined into the one committed result; a cut-off
tool call is incomplete and is never dispatched. An item has no step count and
no total time. It blocks as `processor_no_progress` only when three steps in a
row add nothing new — the same call with the same result, or no new answer text
(`worker/src/task-sets/progress.ts`). A hosted call or executor search whose outcome was lost after
dispatch blocks as `processor_outcome_unknown`; an explicit Retry is needed
because the provider may already have performed the request. Nessie promises
one committed item result, not exactly one remote execution without a receipt.

## Inputs and outputs

Manual tasks carry a client key, prompt, input, earlier dependencies, creation
time and last status time. Reusing a client key with different content is a
conflict. Editing an unfinished task preserves its prior revision; attempts
retain the item/configuration snapshot used for execution.

File sources pin a Documents page, version and attachment. CSV, TSV, XLSX,
SQLite, JSON and JSONL become ordinary items in batches of 200, with a durable
source ordinal. A restart reopens the pinned source and resumes after the
committed ordinal. No new source version is substituted. Manual creation and
paged append are also the input door for other data-source adapters.
The parser and output limits are in [task-set artifacts](task-set-artifacts.md).

Results remain in the database journal. Optional output writes one new text,
JSONL or XLSX file in the chosen Documents folder. XLSX retains source input
and raw result and adds explicitly mapped result fields; it does not modify a
live workbook. The output receipt and deterministic page identity make a
finalization retry recover the same visible file. Output processing is code,
not an agent run.

A receiver names an existing agent, explicit conversation and
instructions. One durable mailbox message carries references to paged
results and the complete disclosure lineage. A delivery failure can be
retried independently of finished items. A finished job whose delivery is
blocked keeps one field open to its owner, the receiver: replacing it
retires the old handoff and **Retry delivery** sends the saved results to
the new one, with the same disclosure checks as before. Nothing else about
a finished job changes. Broader conversation membership is not permission
to disclose a private dataset there.

## Authority and processors

Task Sets belong to a responsible human. API and native agent tools call the
same `@nessie/team-admin` services, preserving that person's live entitlement.
Agent-authored instructions and item mutations inherit their consumed-source
lineage. Reads stamp that lineage before returning data to a model. Native
tools do not expand paired external MCP credentials' existing scopes; paired
MCP execution needs a separately defined scope.
The native tool contracts are in [task-set agent tools](task-set-agent-tools.md).

After checking the responsible person's access, the processor picker loads
organisation models, personal plans and local bindings concurrently. The local
list joins active bindings to the person's live agents that still select them
and to unrevoked hosts in their custody in the same organisation. Paused and
offline hosts stay visible with the reason they cannot run work.
Selection pins the local binding revision/model digest or subscription epoch.
Only an explicit processor edit repins it. Each dispatch revalidates authority,
source access, destination/custodian and dependencies. A machine processing a
source must also satisfy its agent restrictions; human-only documents do not
become model input merely because their owner created the set.

Every item, dependency and source-version read enters `ConsumedSourceSink`
before inference. Missing classification blocks dispatch. Saved outputs and
receiver messages retain both basis scopes and exact private authors.

Local processors never fall back to cloud. Processor search uses only the
selected executor's approved `ollama-search` server, exposing
`ollama_web_search` and `ollama_web_fetch`. The host configures
`serve-ollama-search-mcp` and its Ollama account credential. This uses
[Ollama's own search API](https://docs.ollama.com/capabilities/web-search),
whose availability and quota are separate from local generation. Direct
Desktop-only hosts without that executor bridge report setup required.
Missing search does not invoke Nessie's paid search.

Input is checked against the processor context before every inference,
including tool results, with room left for an answer to start. Overflow blocks
as `input_too_large`: no truncation, extra summarizer or substituted model. The
window is the local binding's or the subscription's, else what the provider
reports, else the per-model figure every agent run plans against. Task Sets set
no output ceiling of their own: the model's output capacity applies, and a
cut-off answer is continued, never committed partial. Each call streams to
nobody and is ended only by the shared idle limit when it shows no sign of
life; there is no per-call wall clock.
Organization usage targets and the deployment run targets are advisory. They
never block the next item or tool call, or change the pinned processor. Usage
accounting and actual provider credit availability still apply.

## Recovery and health

Set pause and host/resource pause are independent durable controls. Pausing
requests that the current call stop; resuming one does not resume the other.
Confirmed finished work is retained. A local slot remains occupied until
termination is confirmed, even after cancellation, timeout or worker restart.
Losing the HTTP poll response replays the exact poll token and admission.

Temporary offline/capacity waits do not consume the item's failure allowance.
Actual processor failures retry with bounded delay up to the configured
attempt allowance: error recovery for a failing item, not a budget on its work. Explicit Retry starts a new allowance without renumbering
history. Unknown termination, revoked authority, unusable search, dependency
failure, context overflow, no progress and exhausted retries have durable remedy
states.
Alerts are deduplicated per health transition. Continuous unpaused offline
waiting alerts after 30 minutes; routine capacity waits and intentional pauses
do not alert.

## Verification

`worker/src/task-sets/*.test.ts` exercises competing database clients, shared
capacity, ordered dependencies, fence takeover, receipt replay, continuation of
cut-off answers, the no-progress guard and health transitions. Run it through Turbo with `DATABASE_URL`:
`pnpm exec turbo run test:task-sets --filter=@nessie/worker`.
The normal worker suite also discovers these tests.

Processor search parses the executor toolset's raw `dispatch` document — the
`ollama-search` catalog and each call's failure code. The agent loop shapes
executor results for its model after dispatch, never inside it;
`worker/test/task-set-search-dispatch.test.ts` pins search against a real MCP
server subprocess so a change to that order fails CI rather than every
research step.

Knowledge tests stream 80,000 JSONL records and an 80,000-row XLSX, verify
restart, selected sheets and read-only SQLite, and replay output receipts.
Local-host/executor tests exercise signed resource identity, shared capacity,
pause persistence, lost poll responses and uncertain termination.

The headless UI evaluation is described in
[task-sets-e2e](../testing/task-sets-e2e.md) and runs in Browser Suites. Its
stateful transport fixture proves production UI contracts, not live Ollama
quality or an installed Mac's performance. Live model/device validation must
be reported separately; synthetic large-file checks are not an 80,000-prompt
live model run.

The advisory review and accepted fixes are recorded in
[Task Sets implementation review](../testing/task-sets-review.md).
