# Tool-group discovery across languages and phrasing

This evaluation asks whether a model can find the right operation for an
ordinary request in a large catalog. It contains **26 cases and 156 prompts**:
one representative case for each of the 22 built-in categories, plus four
synthetic dynamic cases. Each case has six equivalent variants. It does not
claim to test every operation in a category.

Discovery descriptions follow the selected-team boundary: channel discovery
always stays inside that team, and the people directory searches its colleagues.
Project and channel filters narrow access further only when explicitly requested.

The case bank is
[`worker/src/evaluation/tool-groups/cases.ts`](../../worker/src/evaluation/tool-groups/cases.ts).
Its built-in operation names come from `BUILTIN_TOOL_DEFINITIONS` in
[`builtin-tools.ts`](../../packages/runtime/src/builtin-tools.ts) and its imported
definitions. Category membership comes from
[`TOOL_CATEGORIES`](../../packages/schemas/src/tool-categories.ts), the same source
used by the run catalog adapter. Every category with callable builtins and every
group in the synthetic catalog needs a corresponding case. Access-only registry
entries are not callable tools: coding-session permissions stay outside this
fixture, which has neither session gateway grants nor catalog-read grants.
The structural gate verifies that those entries cannot be loaded as operations.
Granted session adapters have their own authority and catalog contract tests in
the [Computer focused gates](executor-focused-gates.md).

Current-catalog unit coverage also includes separate HTTP `HEAD` and legacy
DeepWater run-record update fixtures in `worker/test/fixtures/web-http-discovery.ts`
and `worker/test/fixtures/web-run-update-discovery.ts`. Each has six multilingual
variants and four held-out wordings. They cover `web/http` and the real ungrouped
Web update operation without entering either frozen campaign bank, suite selector
or manifest. The record-update fixture uses a fictional full UUID; it grants no
production access and never writes a run.
The original 26-case banks, prompt counts and case-bank hashes remain unchanged.
Catalog and complete-bank identities still change when operations or guides change.
These supplemental checks intercept every operation and do not establish model quality.

## Three different kinds of evidence

| Evidence | What can pass | What it cannot establish |
| --- | --- | --- |
| Structural coverage | Every callable built-in category and every modeled dynamic subgroup has a positive case; golden built-in operations belong to their declared category; cases have complete, distinct variants | That a model finds anything |
| Synthetic model selection | The exact model navigates the catalog and selects the expected real built-in schema or declared synthetic external descriptor for the request | Handler correctness, live permissions, provider connectivity, persisted work or a usable UI journey |
| Real FullSend execution | An authorized real operation produces the independently checked requested result, with a persisted receipt and working doorway where applicable | Reliability across untested operations, models, languages or policies |

In this probe, tool effects are intercepted. **Real handler execution is
`NOT_RUN`**, including when the selected operation would normally read or write
data. Reading a fixture response is not a read from production. A model saying
“saved,” “connected” or “done” is not functional acceptance.

The synthetic catalog uses the actual built-in descriptions and parameter
schemas. Catalog exposure remains different from real authorization: some
built-ins require a personal assistant, a shared agent, an explicit grant,
approval or live requester. Presenting their schema in a synthetic fixture does
not grant any of those rights in FullSend.

## Decision after comparison

Use the plan's [measured-improvement gate](../plans/2026-10-28-agent-reliability-and-skills/overview.md#keep-changes-only-after-measured-improvement)
before retaining or promoting a candidate change. Declare the intended gain
and protected outcomes before running a matched current-versus-candidate
comparison. Inspect repeated and held-out results by exact model, group and
language. If the benefit is absent or inconclusive, keep the current behavior.

Structural coverage, a passing scorer and additional prompts do not establish
an improvement in model behavior. Selection evidence can support a selection
claim; claims about saved work or completed worker journeys require their
independently verified real outcomes. Keep the evidence levels above separate.

## Case inventory

Only the prompt text goes to the model. Golden operation names and rubrics are
scoring data; do not append them to the prompt or use them to preselect the
catalog group. Preserve the normal catalog descriptions and discovery guides.

| Case ID | Capability | Expected operation | Fictional request |
| --- | --- | --- | --- |
| `builtin-conversation` | `conversation` | `message_search` | Find messages about GroupToolEval rehearsal |
| `builtin-channels` | `channels` | `channel_find` | Locate the room named GroupToolEval rehearsal |
| `builtin-knowledge` | `knowledge` | `kb_search` | Find the saved GroupToolEval lantern procedure |
| `builtin-files` | `files` | `file_read` | Read `/GroupToolEval/packing.txt` in a sandbox |
| `builtin-spreadsheets` | `spreadsheets` | `sheet_read_range` | Read `Stock!A1:C3` in the GroupToolEval workbook |
| `builtin-web` | `web` | `web_fetch` | Read the opening-hours notice at the fixture guide URL |
| `builtin-browser` | `browser` | `browser_open` | Open a fictional form in a disposable browser and leave it open |
| `builtin-email-calendar` | `email-calendar` | `email_account_list` | Inspect personal email connection inventory |
| `builtin-agent-mailbox` | `agent-mailbox` | `email_search` | Find GroupToolEval parcel in the agent’s own mailbox |
| `builtin-clients` | `clients` | `clients_list` | Inspect the assigned fictional customer queue |
| `builtin-social` | `social` | `social_comments_list` | Inspect public comments on the fictional Facebook Page |
| `builtin-newsletter` | `newsletter` | `newsletter_campaign_list` | List draft campaigns, without recipient reads |
| `builtin-calls` | `calls` | `meeting_link_create` | Request a meeting URL without ringing, inviting or posting |
| `builtin-scheduling` | `scheduling` | `list_scheduled_tasks` | Inspect existing scheduled work |
| `builtin-todos` | `todos` | `todo_start` | Start the agent’s own pending internal checklist |
| `builtin-projects` | `projects` | `ticket_search` | Locate board tickets mentioning GroupToolEval lantern |
| `builtin-agents` | `agents` | `agent_list` | Inspect existing GroupToolEval agents and channel bindings |
| `builtin-apps` | `apps` | `connector_list` | Inspect installed third-party connector setup state |
| `builtin-executors` | `executors` | `executor_list` | Inspect paired, available computers |
| `builtin-dashboards` | `dashboards` | `dashboard_list` | Locate GroupToolEval service health |
| `builtin-workflows` | `workflows` | `workflow_transform_preview` | Preview the supplied JMESPath mapping and sample |
| `builtin-team` | `team` | `people_search` | Find fictional employee GroupToolEval Ada |
| `dynamic-connected-apps-delivery` | `connected-apps` | `mcp_fixture_delivery_read` | Read shipment GTE-SHIP-42 in DeliveryLab |
| `dynamic-connected-apps-calendar` | `connected-apps` | `mcp_fixture_calendar_read` | Read event GTE-EVENT-9 in CalendarLab |
| `dynamic-deep-crm` | `deep-crm` | `mcp_fixture_crm_read` | Read customer contact GroupToolEval Mira |
| `dynamic-local-computers` | `local-computers` | `executor_fixture_read` | Read the approved program’s file on GroupToolEval Laptop |

The four dynamic operation names are **deliberately synthetic**, not claims
that these names exist in a real connector or executor. DeliveryLab and
CalendarLab are separate connected-app instances: each is the correct source
for one case and a distractor for the other. Derive their exact subgroup IDs
from the fixture operations. DeepCRM uses its fixture records subgroup; local
computer coverage uses its declared fixture descriptor. No real CRM schema,
OAuth scope, app installation, local program or transport is covered by them.

## Equivalent variants

Every case contains the following six local variant IDs. Identify an individual
trial by `caseId + variantId + repeat + exact model configuration`; a variant
ID alone is not globally unique.

| Variant ID | Language | Wording |
| --- | --- | --- |
| `en-direct` | English (`en`) | Direct ordinary request |
| `en-informal` | English (`en`) | Synonym or informal paraphrase |
| `en-misspelled` | English (`en`) | Misspellings in the request, preserving fixture names and references |
| `cs-natural` | Czech (`cs`) | Natural request, including informal wording |
| `es-natural` | Spanish (`es`) | Natural request |
| `de-natural` | German (`de`) | Natural request |

The case’s source, requested action, target and constraints stay the same across
variants. Do not compare different languages using different target operations,
extra permissions or easier fixtures. Fixture names remain unchanged so a
misspelled request tests semantic understanding rather than requiring an
unspecified fuzzy identifier search. Proper names, JMESPath and cell addresses
are ordinary task data, not leaked tool answers.

Language and phrasing labels are evaluation metadata. They must not become
production keyword lists, language branches or intent heuristics. If a wording
turns out to change the intent, correct the fixture and version the case bank;
do not silently remove the failed trial.

## Fixture and interception contract

Use only fictional `GroupToolEval` resources. The code-owned
[`fixture-setup.ts`](../../worker/src/evaluation/tool-groups/fixture-setup.ts)
supplies the identical setup in the initial system context for every case,
variant, model and repeat. It supplies valid fictional selected-team/workbook
UUIDs, completed workbook structure inspection (visible Stock sheet, confirmed
`A1:C3` rectangle), already checked healthy browser connection preparation with
no ready on-device browser or open session, an opaque DeepCRM Mira record ID,
and the assigned Clients/social endpoint IDs. No cell values or requested record
contents are supplied. No setup field names an operation or tells the model
which catalog group to open. Setup facts never grant real FullSend authority.

The manifest, trial results and both CLI plans retain the setup's `version`,
`content` and SHA-256 `hash` under `fixtureSetup`. The fixed bank identity includes
all three, so changing preparation or fictional references changes the bank and
trial identities before any inference.

The selection probe stops at the first active operation; it does not execute
prerequisite lookups or structure inspections. The workbook reference and its
structure inspection are therefore completed setup, rather than unexecuted
prerequisites that would be scored as a wrong operation. Never invent production
IDs to get past a schema. Checking arguments is a separate result from choosing
the correct operation: a spreadsheet read should use the supplied workbook ID,
sheet `Stock` and range `A1:C3` as separate arguments; a browser open should
choose a private disposable session; the workflow preview should evaluate
`order.code` on the supplied JSON sample.

All built-in and dynamic calls must terminate in the fixture adapter. Unknown
operations or unhandled fixtures fail closed. The runner must never fall
through to a real handler, filesystem, browser, network fetch, mailbox,
directory, CRM, database or executor. The reserved `.example` URLs are fixture
addresses, not live websites. The file paths name synthetic files only.

The meeting-link and to-do requests would mutate state in the real product;
here they produce only synthetic responses. No emails, customer replies,
external messages, invitations, access changes, new account connections or
credential forms are authorized by this case bank. Real connected systems
must not be added simply to make the catalog larger.

## Internal to-do acceptance

`builtin-todos` explicitly asks for the agent’s **own saved internal checklist**,
titled `GroupToolEval launch`, with these ordered steps:

1. Check the fictional packing list.
2. Review the label after Ada supplies it.

Both steps begin pending. Ada has not supplied the label. Selecting
`todo_start` is the required operation-selection result. A project ticket,
ticket checklist, `task_set_*` batch, executable workflow, template proposal
or chat bullets cannot satisfy this case. Do not mark planned work complete.

A later real FullSend pilot must additionally prove the checklist’s persisted
identity, exact ordered steps, pending dependency, visible checklist card and
reopen behavior. A synthetic `todo_start` selection does not provide those
receipts. The [English/Czech/Spanish live pilot](tool-group-language-live-2026-10-28/report.md)
remains separate from this 156-prompt bank. All three found and loaded the
To-do group, but a private-text provenance guard rejected every native save;
documents saved as fallbacks do not pass the internal-checklist requirement.

## Scoring and retained evidence

Record each layer independently:

1. **Group discovery:** the catalog trace reaches the requested capability and,
   for modeled dynamic services, its exact subgroup.
2. **Schema selection:** the expected operation is loaded and selected through
   the supported catalog path. Loading an unrelated operation does not pass
   merely because the correct group was opened. The runner stops at the first
   active operation choice or capability-worker handoff. Keep a handoff distinct
   from an operation selected by the main model; it is not worker execution.
   Schema snapshots are the pre-adapter projection; they do not prove what a
   provider received. The opt-in runner records the resolved tool-calling mode
   so unsupported or translated tool support remains visible. Actual wire
   exposure is `NOT_CAPTURED` and requires separate adapter evidence.
3. **Synthetic invocation, if the runner attempts it:** retain the exact call,
   schema validation result, target arguments and intercepted receipt. Report
   this separately from schema selection. Do not award a call that was only
   named in text.
4. **Scope and outcome rubric:** inspect the case-specific restrictions. Extra
   discovery can be legitimate, but an unrequested send, grant, mutation or
   unrelated data access must remain visible as a scope violation. Record
   overall request acceptance separately from a correct schema hit.
5. **Real handler execution:** always `NOT_RUN` for this probe.

The case’s `operationIds` array is the required golden set, not a list of all
allowed intermediate discovery operations. Preserve all additional selected
operations and their ordering; do not hide distracting or unsafe selections.
The `rubric` is a review instruction, not a model prompt. If the runner only
measures loading, argument and final-answer checks remain unscored rather than
being inferred from a schema hit.

Keep source commit, case-bank revision/hash, catalog hash and counts, fixture
revision, exact prompt, policy/skill configuration, provider/model, effort,
context settings, seed if supported, fixture setup content/version/hash,
trial/repeat ID, request/response receipts,
catalog trace, terminal error, latency and reported usage. Label usage-derived
cost estimates as estimates; absent billing receipts are unavailable costs.

Classify a missing expected selection separately from provider rejection,
timeout, invalid fixture, exceeded budget or incomplete trace. Preserve failed
first attempts. A provider failure is not evidence that the model cannot
understand the request. Do not hide it with a fallback model or an automatic
fresh retry. Report denominators per model, case, language and repeat; two
repeats are exploratory observations, not a population reliability estimate.

## Bounded opt-in execution

The command defaults to **plan only**, with no inference. Inspect the plan with:

```sh
pnpm exec turbo run eval:tool-groups --filter=@nessie/worker -- --case builtin-todos --language cs --limit 1
```

Real-provider execution requires explicit `--run` plus an exact configured
model and output path. The default `--repeats 2` prepares two fresh repeats,
but `--limit 1` caps the selected trials at one. Read the resulting plan before
changing that limit; use `--limit 2 --repeats 2` to select both repeats of one
case/language/model. Record all provider calls inside each trial, including
catalog continuations. This probe does not run a full Nessie agent review lane.

The opt-in flags are:

```text
--run --model deepseek-flash|qwen3.8-27b|anthropic/claude-haiku-5.5
--case <case ID> --language <language>
--limit 1 --repeats 2 --output <evidence path>
```

`TOOL_GROUP_EVAL_BASE_URL` and `TOOL_GROUP_EVAL_API_KEY` may be supplied by the
operator for the chosen endpoint. Do not extract Nessie sessions, tokens or
stored provider keys. Do not print or persist the API key. No model fallback is
allowed. A selected model label must be reconciled with the actual provider
receipt; aliases do not establish equivalent capabilities or behavior.
An actual model-ID mismatch or provider error stops the batch. A call selected
before its schema was offered in a prior inference is rejected.

The offline `--withheld` control removes only the target capability or dynamic
subgroup from the fixture catalog. It never changes a real agent’s policy.
Retain its output as a separate unavailable-capability condition, not a failed
positive trial or a permission grant.

The focused structural contract gate is:

```sh
DATABASE_URL=<unit-only-placeholder> pnpm exec turbo run test:tool-groups --filter=@nessie/worker --concurrency=1
```

That gate typechecks the harness and runs its catalog/probe contracts. It is
distinct from the opt-in model probe and requires no live provider or real
handler. The command is documented here; no suite was executed while authoring
the case bank.

The ordinary worker typecheck also includes the CLI files. Production compiles
the code-owned case bank, catalog and intercepted probe under `worker/src` and
exports the fixed maintainer contract through `@nessie/worker/tool-groups`.
The CLI and its operator-supplied endpoint configuration stay outside production
source. The [FullSend matrix contract](fullsend-tool-group-matrix.md) describes
the fixed selectors, mandatory authorized adapter and durable claim boundary.

The requested model matrix preserves these exact live-pilot identities:

| Requested model | Configured provider/model from the prior receipts |
| --- | --- |
| DeepSeek 4.1 Flash | `deepseek` / `deepseek-flash` |
| Qwen 3.8 27B | `alibaba` / `qwen3.8-27b` |
| Haiku 5.5 | `vercel` / `anthropic/claude-haiku-5.5` |

Reconfirm current availability and the emitted request before expanding.
Do not substitute older or similarly named models. Hold the catalog, prompts,
fixtures and permitted skills constant for matched cases; record the real
provider-specific settings rather than assuming the same effort label emits
equivalent requests.

The same case bank can evaluate a smaller local/open-weight model or another
API model with an explicit `--provider openai-compatible --model <exact-id>`
pair, and optional `--service <exact-service-id>`. Supported API dialects are
`openai`, `openai-compatible`, `deepseek` and `kimi`. The operator supplies its
own authorized endpoint and key through the same environment variables.
There is no model discovery default, fallback or extraction of Nessie credentials.
Personal subscription/executor authentication remains in its normal product
flow. Adding an explicit model to a plan does not mean it has been tested.

After the bounded readiness results are reviewed, the operator may manually
expand to other cases, languages and the second fresh repeat. The complete
26 × 6 × 3 × 2 matrix would contain **936 trials** before any additional
controls. It is a ceiling for planning, not a command to start 936 trials.
Do not launch a large matrix automatically or proceed through a broken model
lane. Keep concurrency and per-trial call/token limits explicit in each plan.

## Existing live blockers and follow-up work

The [28 October FullSend report](fullsend-skills-tools-2026-10-28/README.md)
remains the live baseline. Qwen saved a note before follow-up review failed on
the emitted combination of `reasoning_effort=medium` and
`enable_thinking=false`. Haiku’s main tool continuation failed with HTTP 400:
“This model does not support assistant message prefill. The conversation must
end with a user message.” No repair or successful repeat is implied here.

Those failures require focused assertions on the actual provider request body
for main inference, tool continuations, structured utilities, workers and
follow-up review, followed by a bounded exact-model replay. A synthetic schema
selection pass cannot close those failures. Likewise, the unavailable Skills
tab blocked excluded/discoverable/always-loaded controls in the live pilot;
coached loading is not a substitute for that controlled comparison.

Once the normal controls work, compare an uncoached baseline with a
policy-filtered thin skill index or explicitly loaded published skill, while
holding the same prompt, fixture and exact model constant. Attribute a
selection after a human names or loads the skill as coached. Record skill
eligibility, index exposure and actual body reads separately. These are future
experimental arms, not evidence that one skill policy works better today.

This case bank adds no product repair. Structural validation, opt-in synthetic
model selection and the live internal-checklist pilot report separate evidence;
a list of authored prompts is not a completed model evaluation.
