# Workflow data and converters — the build plan

Chapter of [the design](overview.md); the interface is in
[interface.md](interface.md). Slices are ordered and each leaves the product
working and mergeable on its own. Every slice names the files to change or
add, the contract changes, validation, tests and translation keys. Paths are
from the repository root. Files already over or near the 500-line cap are
split in the slice that touches them, never grown.

> **Since this was written.** PR UnlikeOtherAI/Nessie#1133 (open on
> 2026-10-06, branch `claude/workflows-interface-redesign-c36313`) redesigns
> the designer: a pannable, zoomable canvas (`lib/workflow-designer/viewport.ts`,
> `pages/workflow-designer/useWorkflowViewport.ts`, `WorkflowCanvasControls.tsx`),
> compact 208 × 56 px cards, a step palette (`WorkflowStepPalette.tsx`,
> `step-menu-items.ts`) in place of the toolbar, `WorkflowNodeConfigFields.tsx`
> already extracted, the settings panel as a 336 px aside or a `Sheet`, a
> `docs/standards/workflow-designer.md`, and an `admin/e2e/workflow-designer/`
> fixture suite. What that changes in the references below, nothing else:
>
> - **S2.** The extraction of `NodeConfigFields` into
>   `WorkflowNodeConfigFields.tsx` is done; reuse that file. The data strip was
>   drawn for the 244 × 96 card's footer line; on a 56 px card it is the card's
>   second line (status word and one fact) and the pin mark sits in the title
>   line — `WorkflowCanvasNodeStrip.tsx` still applies, its height does not.
>   Keyboard selection joins the redesigned `useWorkflowCanvasInteractions.ts`
>   beside pan and zoom, and a strip click must not start a pan. "The 352 px
>   inspector" reads as the 336 px aside, and "no inspector below `lg`" no
>   longer holds: the settings `Sheet` exists there, so the Data section goes
>   in the aside and the Sheet alike while the detail view stays the data
>   surface. The browser fixture may extend `admin/e2e/workflow-designer/`
>   rather than start `admin/e2e/workflow-data/`.
> - **S3.** `WorkflowToolbar.tsx` is replaced by the palette; the Test run
>   menu and Cancel test stay in `WorkflowDesignerHeader.tsx`, which the PR
>   also touches — merge, do not move them to the palette.
> - **S4.** `WorkflowConverterEditor compact` renders in the aside or Sheet;
>   its full form in the detail view, unchanged.
> - **Mockups.** Screens 1 and 7 show the pre-redesign canvas and inspector;
>   the dialog screens (2–5) and the inspector states (6) are unaffected in
>   substance.

## Table of Contents

Read in order: S0 (prerequisite), S1 (store and executor), S2 (data views),
S3 (pins and partial runs), S4 (converter pipeline), S4a (JMESPath Community),
S5 (by example), S6 (run page and the Personal Assistant). Reuse is listed
at the end.

## What is reused as-is

- `packages/team-admin/src/sandboxed-jmespath.ts` — the evaluator and its
  envelope; S4a swaps its implementation import only.
- `admin/src/lib/workflow-designer/jmespath-preview.ts` —
  `previewWorkflowJmespath`, `treePathToJmespath`, `buildWorkflowSampleTree`
  (the Fields view and every live preview).
- `WorkflowSamplePicker.tsx`'s `SampleTreeRow` — moves to the shared Fields
  view (S2) rather than being rewritten.
- `WorkflowNodeInspector.tsx`'s `NodeConfigFields` — extracted (S2) and
  rendered by both the inspector and the detail view's Step pane.
- `useWorkflowTestRun.ts` — extended, not replaced: it already persists the
  graph, installs, starts and polls.
- `WorkflowCanvasNode.tsx`'s footer line and `STEP_RUN_COLORS` — the strip is
  that line with more states.
- `WorkflowClassifierPorts.tsx`'s `readTakenOutcome` — the card's taken
  outcome; forced pins only change the trailing text.
- `components/shared/Dialog.tsx` (`size="full"`), `components/overlays/Popover.tsx`,
  `primitives/TabBar.tsx`, `primitives/Notice.tsx`, `primitives/Pill.tsx`,
  `shared/PaginationFooter.tsx` (the Table view's pager).
- `api/src/services/workflow-step-samples.ts` — the store's redaction, quota
  and provenance rules; S1 changes its shape, not its rules.
- `worker/src/run/pa-tools/workflow-transform.ts` — `workflow_transform_preview`
  stays as it is.
- The classifier fixture pattern `admin/e2e/workflow-classifier/` — the new
  suite copies its stubbed-client approach and `simulateRun`.
- `packages/schemas/src/workflow-classifier.ts` — `listWorkflowClassifierOutcomes`
  for the Out pane's outcome list and forced pins.

## S0 — Prerequisite: the classifier runtime on this branch

Not part of this feature, but S1 cannot be verified without it: the worker's
`classify` executor, the `branch` check before `when:`, and the validator's
branch rules described in
[the delivery log](../2026-08-12-workflows-delivery-log.md) Section I are
absent from `worker/src`, `api/src` and `packages/team-admin/src` on this
branch. The orchestrator lands that first. While splitting
`worker/src/control/workflows.ts` (1,180 lines) for it, keep a seam
`executeWorkflowStep(kind, …)` that S1's rehearsal module can wrap.

## S1 — The store, the run snapshot and the rehearsing executor

Outcome: a test run rehearses side effects, replays pins and stops where
asked; every step's provenance is persisted; the sample store holds per-step
samples and pins with staleness hashes. Nothing changes on the canvas yet
except that samples are recorded on every test run.

**Contracts** (`packages/schemas/src/`):

- `workflow-step-samples.ts` (new): `WorkflowStepSamplesStoreSchema` (version
  2), `WorkflowStepSampleEntry`, `WorkflowStepPinEntry`, `parseWorkflowStepSamplesStore`
  (reads version 1 as version 2), `hashWorkflowStepPath(graph, stepId)` (FNV-1a
  32-bit over canonical JSON of the path), `WORKFLOW_STEP_SAMPLE_RETENTION_MS`,
  `WORKFLOW_STEP_SAMPLES_MAX_BYTES` (moved here from the API service so the
  admin can show "won't fit").
- `workflow-rehearsal.ts` (new): `WorkflowRunRehearsalSchema`
  `{ pins, stopAfterStepId?, liveStepIds }`, `WorkflowStepProvenanceSchema`
  `'live' | 'replayed' | 'rehearsed'`, `WORKFLOW_SIDE_EFFECT_TOOL_IDS`
  (`message_send`, `state_put`), `isWorkflowSideEffectStep(step)` (those tools,
  `agent_task`, `environment_launch`), `WorkflowTestRunRequestSchema`
  `{ stopAfterStepId?, replayUpstreamOf?, liveStepIds?, input? }`.
- `api-workflow-types.ts` (`packages/client-core`): `WorkflowStepRunRecord.provenance`,
  `WorkflowRunRecord.rehearsal`, the version-2 `WorkflowStepSamplesRecord`.

**Database** (`api/prisma/schema.prisma` + one migration):
`workflow_step_runs.provenance text not null default 'live'`,
`workflow_runs.rehearsal jsonb null`. Migration immutability rules apply.

**Worker:**

- `worker/src/control/workflow-rehearsal.ts` (new): `resolveStepRehearsal(run, step)`
  → `replay | rehearse | live | notReached`; `writeReplayedStep`,
  `rehearseMessageSend`, `rehearseStatePut`, `rehearseAgentTask`,
  `rehearseEnvironmentLaunch` — each resolves input exactly as the live path
  does (same `resolveWorkflowStepInput`, same redaction) and finishes the step
  through `markWorkflowStepRunFinished` with `provenance`.
- `worker/src/control/workflows.ts`: before the type switch, consult
  `resolveStepRehearsal`; `notReached` marks the step skipped with the
  "Not reached" summary; a replayed pin passes `redactWorkflowSecretValues`
  with the run's taint set before it is written.
- `worker/src/run/workflows.ts`: `markWorkflowStepRunFinished` /
  `markWorkflowStepRunSkipped` accept `provenance`.
- `worker/src/control/workflow-run-events.ts`: `postWorkflowRunCard` returns
  early when `run.rehearsal` is set.

**API / team-admin:**

- `packages/team-admin/src/workflow-runs.ts` (`startWorkflowRunForActor`):
  accepts `rehearsal`; snapshots the template store's pins (and, for
  `replayUpstreamOf`, each earlier path step's sample as a pin) into
  `run.rehearsal`; refuses `liveStepIds` naming a non-side-effecting step
  (`WORKFLOW_REHEARSAL_INVALID`). Gate: the run entitlement **and**
  `isWorkflowAdmin` when `rehearsal` is present.
- `api/src/routes/workflows/installations.ts` (the `/run` route): parse
  `WorkflowTestRunRequestSchema` under `rehearsal`.
- `api/src/services/workflow-step-samples.ts`: version-2 read/write;
  `recordWorkflowStepSamples` takes per-step `{ input, output, provenance, pathHash }`;
  `upsertWorkflowStepPin` / `deleteWorkflowStepPin` with the secret write gate
  (`validateWorkflowSecretWrite` over the pin document) and the quota check
  that reports size; retention per entry; pins exempt from retention.
- `api/src/routes/workflows/templates.ts` → move the step-samples routes into
  `api/src/routes/workflows/step-samples.ts` (new) and add
  `PUT /api/workflows/:id/step-samples/:stepId/pin`,
  `DELETE /api/workflows/:id/step-samples/:stepId/pin`.
- `api/src/services/workflow-runs.ts`: `listWorkflowRuns` gains
  `includeTestRuns` (default false); `getWorkflowRun` maps `provenance` and
  `rehearsal`.
- Channel Automations and failed-runs reads pass nothing, so test runs vanish
  from them by default.

**Admin (minimal):** `useWorkflowTestRun.ts` sends `rehearsal: { }` on Test
run (so the default run rehearses), records samples per step at every
terminal state, computes `pathHash` with the shared function, and accepts an
`input`. `WorkflowCanvasNode.tsx`'s footer shows "Replayed" / "Rehearsed"
words from `provenance` (the full strip is S2).

**Validation:** rehearsal body schema; `liveStepIds` ⊆ side-effecting steps;
pin document passes the secret gate and the quota; `stopAfterStepId` names a
step of the graph.

**Tests:**

- `packages/schemas/src/__tests__/workflow-step-samples.test.ts`: version-1
  store reads as version 2; hash changes when the step or an upstream step
  changes and not when a downstream one does; retention per entry, pins exempt.
- `worker/test/db/workflow-rehearsal.test.ts` (Postgres): a test run with a
  pinned fetch never calls the tool and writes `replayed`; `message_send`
  rehearsed creates no message row; `state_put` rehearsed leaves no state
  entry and the next `state_get` is unchanged; `agent_task` rehearsed creates
  no mailbox message; a later binding of a rehearsed agent fails with the
  existing not-found error; `stopAfterStepId` marks the rest skipped with the
  summary; `liveStepIds` with `message_send` posts exactly one message; a
  replayed pin containing a tainted ref is redacted; no run card for a test
  run; overlap policy still applies.
- `api/test/workflow-step-samples.test.ts` (extend, Postgres): per-step
  write; pin write refused for a secret-shaped value and for over-quota with
  the size; pin survives the retention window; samples do not; list excludes
  test runs unless asked.
- `admin/test/workflow-test-run.test.ts`: the hook records after a failed run
  the steps that completed.

**Keys** (`workflows.json`, all seven locales): `provenance.live`,
`provenance.replayed`, `provenance.rehearsed`, `provenance.forced`,
`stepSkipped.notReached`, `testRun.anotherRunInProgress`.

**Docs:** `docs/standards/workflow-test-runs.md` (new, the rules in overview
§"The test-run model"), a one-line signpost in `AGENTS.md`'s routed list, and
a Section J entry in the delivery log.

## S2 — Data on the canvas, in the inspector, and the step detail view

Outcome: after a test run a person sees in and out for every step, on the
card, in the inspector, and in a full detail view; below `lg` the detail view
is the inspector.

**Admin, new:**

- `admin/src/lib/workflow-designer/step-data.ts`: `resolveStepDataState(node,
  stepRun, sampleEntry, currentPathHash)` → the six inspector states plus
  provenance; `summarizeShape(value)` → "list · 3 items" / "object · 4
  fields" / "text · 18 characters" and bytes; `defaultDataView(value)`.
- `admin/src/components/features/workflow-data/` (new directory, shared by
  the designer and the run page): `WorkflowDataView.tsx` (view strip +
  Fields/Table/Raw), `WorkflowDataTree.tsx` (from `SampleTreeRow`, with the
  row menu and drag), `WorkflowDataTable.tsx`, `WorkflowDataRaw.tsx`,
  `WorkflowStepDetailDialog.tsx` (the `Dialog size="full"` with the three
  panes and the TabBar below `lg`), `WorkflowStepInPane.tsx`,
  `WorkflowStepOutPane.tsx`, `WorkflowClassifierOutcomePane.tsx`,
  `WorkflowProvenanceBadge.tsx`.
- `admin/src/components/features/workflow-designer/WorkflowNodeConfigFields.tsx`:
  `NodeConfigFields` extracted from the inspector (which is at 430 lines).
- `admin/src/components/features/workflow-designer/WorkflowCanvasNodeStrip.tsx`:
  the strip, from the footer line.
- `admin/src/components/features/workflow-designer/WorkflowCanvasNodeMenu.tsx`:
  the `…` menu (`Popover`, `role="menu"`).

**Admin, changed:** `WorkflowNodeInspector.tsx` renders the Data section per
state and the Open button; `WorkflowDesignerPage.tsx` owns the open step id
for the dialog and passes samples, pins and run steps; `WorkflowCanvasNode.tsx`
gets `tabIndex`, `role="group"`, the accessible name, keyboard handlers and
the strip; `useWorkflowCanvasInteractions.ts` adds arrow-key selection;
`WorkflowSamplePicker.tsx` becomes a thin wrapper over `WorkflowDataTree`
(and drops the unused `onExpressionChange`).

**Contracts:** none new; the dialog reads `WorkflowRunDetail` and the store.

**Validation:** none server-side.

**Tests:**

- `admin/test/workflow-step-data.test.ts`: every state from every input
  combination; shape summaries; the default view by shape; the 12-column and
  50-row caps; the 64 KiB raw cut.
- `admin/test/workflow-data-tree.test.ts`: row menus by row kind and step
  kind; the drag payload; keyboard tree navigation.
- Browser fixture `admin/e2e/workflow-data/{fixture.tsx,index.html,run.mjs}`
  and `package.json` script `test:e2e:workflow-data`: the designer over a
  stubbed API whose `/run` honours `rehearsal` by walking the saved graph as
  the worker does (replay pins, rehearse side effects, stop after). Cases:
  strips after a run for every state; Open from a strip, the inspector and
  the run page; the three panes and the TabBar at 900 px; Table default for a
  list of records and Fields for an object; a failed step's Out pane; a
  path-not-taken step linking to its classifier; the classifier's outcome
  bars; keyboard: Enter on a card opens the dialog and Escape closes it;
  screenshots into `e2e/screenshots/workflow-data/`.

**Keys:** `data.title`, `data.in`, `data.out`, `data.step`, `data.open`,
`data.views.fields|table|raw`, `data.copyAll`, `data.showing`,
`data.sizeItems`, `data.sizeFields`, `data.sizeText`, `data.moreColumns`,
`data.showMore`, `data.noDataYet`, `data.noDataYetConverter`, `data.notRunYet`,
`data.nothingCameIn`, `data.whatThisStepGot`, `data.fromStep`,
`data.fromBefore`, `data.changedSince`, `data.editingWontChange`,
`data.outLine.live|replayed|rehearsedMessage|rehearsedState|rehearsedAgent|skippedGuard|skippedPath|notReached`,
`data.itWasGiven`, `data.pageOf`, `strip.*` (one per row of interface table
A), `cardMenu.openData|removeStep`, `cardAria.openData`,
`classifier.tryAnotherPath`, `classifier.testFromHere`, `classifier.stops`,
`classifier.decisionCall`.

## S3 — Pins, forced outcomes and partial runs

Outcome: Pin / Edit pin / Unpin in the Out pane, forced classifier outcomes,
Test to here and Test this step, the cost popover, staleness shown.

**Admin:** `admin/src/facades/workflows/hooks.ts` gains `usePinWorkflowStep`,
`useUnpinWorkflowStep`; `WorkflowStepOutPane.tsx` gains the actions and the
pin editor (a JSON textarea validated client-side, errors from the route
mapped to the two copy lines); `WorkflowClassifierOutcomePane.tsx` writes a
forced pin; `useWorkflowTestRun.ts` gains `startTestRun({ stopAfterStepId,
replayUpstreamOf, liveStepIds, input })`, the "rehearsed but read later"
check (walk later steps' bindings for `steps.<rehearsed>.output`), and a
`cancelTestRun`; `WorkflowDesignerHeader.tsx` gains the Test run menu and
Cancel test; `WorkflowTestRunPopover.tsx` (new) is the cost popover;
`WorkflowCanvasNodeStrip.tsx` shows the pin mark and stale text; the card's
`P` key.

**Contracts:** the pin routes and `WorkflowTestRunRequestSchema` from S1.

**Validation:** client-side JSON validity before the request; the server's
answers (`WORKFLOW_STEP_PIN_SECRET`, `WORKFLOW_STEP_PIN_QUOTA` with
`{ size, quota }`) mapped to copy.

**Tests:**

- `admin/test/workflow-test-run-plan.test.ts`: which steps a Test this step
  replays; the rehearsed-but-read warning finds a binding in nested input;
  the popover lists exactly the live steps.
- `worker/test/db/workflow-rehearsal.test.ts` (extend): `replayUpstreamOf`
  pins every earlier sampled step and rehearses an unsampled agent; a forced
  classifier pin selects the path and the other path is skipped with the
  classifier's label.
- Fixture `admin/e2e/workflow-data/run.mjs` (extend): pin from the Out pane
  → the strip reads Pinned → a test run replays it; edit a pin with invalid
  JSON; Try another path → the other path runs; Test to here leaves later
  cards Not reached; the popover appears only when a step is live; Run
  Specialist live is posted in the request.

**Keys:** `pin.pin`, `pin.unpin`, `pin.edit`, `pin.save`, `pin.useAsExample`,
`pin.notValidJson`, `pin.secretRefused`, `pin.wontFit`, `pin.pinned`,
`pin.replaysInTests`, `pin.changedSince`, `testRun.menu.runAll|toHere|thisStep`,
`testRun.cancel`, `testRun.popover.title|runInput|run|agentAsked|willPost|willWrite|classifierCall|rehearsedReadLater|runLive`,
`testRun.status.starting|running|finished|failedAt|showingRun`,
`classifier.forced`, `classifier.unforce`.

## S4 — The converter pipeline

Outcome: a converter is a pipeline of friendly operations compiled to the
existing `transform` expression; the inspector shows it compact and the
detail view in full with intermediate results; operations are created from
the sample.

**Contracts** (`packages/schemas/src/workflow-converter.ts`, new):
`WorkflowConverterRecipeSchema` (version 1, the operation union from overview
§"The catalogue" without the ¹ rows), `compileWorkflowConverter(recipe)` →
expression, `describeWorkflowConverterOperation(op)` → the summary words
(keys, not English), `operationsForShape(value)` → which operations a value
admits, `WORKFLOW_CONVERTER_FIELD_PATTERN` for identifier quoting (reuse
`formatPathSegment`'s rule — move it here from `jmespath-preview.ts` so the
admin and the compiler quote identically).

**Validation** (`packages/team-admin/src/workflow-template-validation.ts`):
when `input.recipe` is present on a `transform` step, parse it and require
`compileWorkflowConverter(recipe) === input.expression`; the issue reads
`Transform step "<label>" has a recipe that does not match its expression.`
The PA's `workflow_create` / `_update` get the same issue through the same
validator (`WorkflowGraphParameter`'s description mentions `recipe`).

**Admin, new:** `admin/src/components/features/workflow-converter/`
`WorkflowConverterEditor.tsx` (mode strip and the three modes),
`WorkflowConverterPipeline.tsx`, `WorkflowConverterOperationRow.tsx`,
`WorkflowConverterOperationForm.tsx` (one form per operation, table D1),
`WorkflowConverterAddMenu.tsx`, `admin/src/lib/workflow-designer/converter-preview.ts`
(evaluate each prefix of the pipeline against the sample with
`previewWorkflowJmespath`; the intermediate values).

**Admin, changed:** the inspector's transform branch renders
`WorkflowConverterEditor compact`; the detail view's Step pane renders it in
full; `WorkflowDataTree.tsx`'s row menu gains the converter items that append
operations; `useWorkflowDesignerState.ts`'s config patch keeps `recipe` and
`expression` in step (every recipe change recompiles).

**Tests:**

- `packages/schemas/src/__tests__/workflow-converter.test.ts`: every
  operation compiles to the expression in the catalogue table and evaluates
  (with `jmespath`) to the "out" column on the sample; identifier quoting for
  keys with spaces; `operationsForShape` for list/object/scalar; a pipeline of
  four; a `custom` stage passes verbatim.
- `api/test/workflow-graph-validation.test.ts` (extend): recipe/expression
  mismatch is a save error; a recipe-less transform still saves.
- `admin/test/workflow-converter-preview.test.ts`: intermediate values per
  prefix; an error at stage 3 reports stage 3.
- Fixture (extend): build "top 5 by price → pick name, price" from the In
  pane's list-row menu; each row's live summary; the posted step carries
  `recipe` and the compiled `expression`; switch to Custom and back; the
  Keep-where form with two rules and "any".

**Keys:** `converter.title`, `converter.mode.pipeline|byExample|custom`,
`converter.addStep`, `converter.op.<each op>` (the names in interface §I),
`converter.form.*` (the control labels), `converter.test.<each test>`,
`converter.problem.*` (table D1's validation lines), `converter.afterStep`,
`converter.previewFromSample`, `converter.fieldOrPath`, `converter.other`,
`converter.moveUp|moveDown|remove`, `converter.custom.confirm|editByHand|keepPipeline|stepsOff|backToPipeline`.

## S4a — JMESPath Community (open question 1, default: yes)

Outcome: `from_items`, `group_by`, `items`, `lower`/`upper`/`trim`/`split`/
`replace`, `zip`, `let` and arithmetic are available to every expression; the
catalogue's ¹ rows appear.

- `packages/team-admin/package.json` and `admin/package.json`: replace
  `jmespath` with `@jmespath-community/jmespath`; `sandboxed-jmespath.ts`'s
  import and the worker-thread `require`; `jmespath-preview.ts`'s import;
  `worker/src/run/pa-tools/workflow-transform.ts` unchanged (it imports the
  evaluator).
- `workflow-converter.ts`: the five ¹ operations and `operationsForShape`
  listing them; `WorkflowConverterAddMenu.tsx` shows them.
- Tests: the existing evaluator tests pass unchanged (superset); new cases
  for each ¹ operation; a save-time compile of `group_by(@, &x)` succeeds.
- Docs: plan §5's "JMESPath" becomes "JMESPath Community" with one sentence.

If the owner answers no, S4a is dropped and the five rows stay out of the
menu; nothing else changes.

## S5 — Transform by example

Outcome: a person pastes or picks the shape they want; a deterministic matcher
builds the pipeline; on request a model suggests one, verified by evaluation
and diff.

**Contracts** (`packages/schemas/src/`):
`workflow-transform-inference.ts` (new): `inferWorkflowConverter(sample, target)`
→ `{ recipe } | null`, pure, bounded (at most two composed operations, 40
candidate fields, 2,000 leaves); `diffWorkflowValues(actual, expected)` →
`{ equal, differences: [{ kind: 'missing'|'extra'|'different'|'order', path, actual?, expected? }] }`
capped at 20 differences.

**Server:** `packages/team-admin/src/workflow-transform-suggest.ts` (new):
`suggestWorkflowTransform(ledger, { sample, target })` — a fixed prompt
carrying the catalogue and the recipe schema, asking for a recipe or an
expression; parse, compile, evaluate against the sample through the sandboxed
evaluator, diff, and return `{ source: 'model', recipe?, expression, evaluated, match }`;
a non-compiling answer returns `{ source: 'model', error: 'did_not_compile' }`.
Route `POST /api/workflows/:workflowTemplateId/transform-suggest`
(`requireWorkflowAdmin`), body `{ sample, target }` capped at the evaluator's
input size. The Ledger path and signing follow the Agent Designer's avatar
generation (`generateAgentAvatar`'s client), not a new credential.

**Admin:** `WorkflowTransformByExample.tsx` (new): the two boxes, Work it out
(client-side `inferWorkflowConverter` first), Ask the model, the diff list;
`useSuggestWorkflowTransform` in the hooks; "Use as example" in the Out pane
(S3) opens it prefilled; "Paste an example" writes a sample through the
step-samples route with `origin: "pasted"`.

**Validation:** target is JSON; sample and target under the input cap; the
route's answer carries `match` so the client never evaluates a model answer
itself.

**Tests:**

- `packages/schemas/src/__tests__/workflow-transform-inference.test.ts`: each
  single operation inferred from its catalogue example; two compositions
  (sort + take, take + pick); an impossible target returns null; the diff
  reports missing, extra, different and order with paths.
- `api/test/workflow-transform-suggest.test.ts` (Postgres, mock Ledger): a
  model answer that compiles and matches; one that differs; one that does not
  compile; the gate.
- Fixture (extend): By example with a target the matcher solves → the
  pipeline appears; a target it cannot → Ask the model (stubbed) → "Differs in
  1 place" with the diff → Use anyway.

**Keys:** `example.whatComesIn`, `example.whatYouWant`, `example.pasteIn`,
`example.useThisExample`, `example.workItOut`, `example.done`,
`example.couldNot`, `example.askModel`, `example.askModelCost`,
`example.asking`, `example.matches`, `example.differs`,
`example.diff.missing|extra|different|order`, `example.useThis`,
`example.useAnyway`, `example.tryAgain`, `example.didNotCompile`,
`example.targetInvalid`.

## S6 — The run page and the Personal Assistant

Outcome: a past run's steps open in the same detail view; a run's data can be
loaded into the designer; the Personal Assistant can start a test run and ask
for a by-example suggestion.

**Admin:** `WorkflowRunDetail.tsx` renders the Test run pill, the replayed/
rehearsed line, Open per step (`WorkflowStepDetailDialog readOnly`), and Open
in designer with this run's data (navigates with `{ workflowRunId }` in
state); `WorkflowDesignerPage.tsx` reads it, fetches the run, records its
step outputs as samples with `origin: "loaded"` and shows the status line.

**Personal Assistant:** `packages/runtime/src/builtin-workflow-authoring-tools.ts`
adds `workflow_test_run` (`personalAssistantOnly`, `projectOperator`,
`requiresLiveRequester`, `safe: false`) and `workflow_transform_suggest`
(`safe: true`); `worker/src/run/pa-tools/workflow-authoring.ts` implements
them over `startWorkflowRunForActor` with `rehearsal` and
`suggestWorkflowTransform`; `workflow_test_run` polls the run for up to 20 s
and returns per-step `{ id, title, status, provenance, output }` with each
output redacted and cut at 4 KiB; `worker/src/run/tools.ts` adds the two
cases; `personal-assistant-tools.md` lists them.

**Tests:** `worker/test/workflow-authoring-tools.test.ts` (extend): the test
run mirrors the route's gate and refuses on a scheduled fire; its result
carries provenance; outputs are cut. `admin/test/workflow-run-detail.test.ts`:
the pill and the per-step Open. Fixture (extend): Open in designer with this
run's data shows the status line and the strips.

**Keys:** `runPage.testRun`, `runPage.open`, `runPage.openInDesigner`,
`testRun.status.showingRun` (from S3).

## Translation and documentation discipline

Every slice ships its keys in `admin/src/i18n/locales/{en-GB,en-US,cs,de,fr,it,es}/workflows.json`
with `pnpm lint:translations` green and the Czech `_few` forms where a count
appears (`data.sizeItems`, `example.differs`, `testRun.status.finished`).
Each slice updates `docs/standards/workflow-test-runs.md` (S1 creates it),
the delivery log, and — for S4a — the workflows plan §5. Browser
verification of every slice is the `test:e2e:workflow-data` suite run
headless from the worktree's dev server, screenshots under
`e2e/screenshots/workflow-data/`.
