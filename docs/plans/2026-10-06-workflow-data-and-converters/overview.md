# Workflow data and converters — the design

Status: design, 2026-10-06. Written for the implementer; no product code was
changed. Where this document and the shipped code disagree, the code wins and
the deviation is reported. It sits inside the decisions of
[the workflows plan](../2026-08-12-workflows-first-class.md) — JMESPath plus a
typed picker that compiles to it (§5), no code node ever (§10), persisted
samples as a sensitive store (§5) — and inside
[the classifier standard](../../standards/workflow-classifier.md). Where a
decision there should change, it is an open question here, never designed
around in silence.

## Table of Contents

| File | Concern |
|---|---|
| [interface.md](interface.md) | Every screen and state: regions, controls, exact copy, empty/error/loading states, click, drag and focus behaviour |
| [implementation.md](implementation.md) | The build plan: ordered slices, files, contracts, validation, tests and translation keys |
| `mockups.html` | Static mockups of the key screens at desktop width; opens from disk |

## What the owner asked for, in three sentences

1. **Data at every point.** Run the workflow, or a step, and see at each step
   what came in, what went out, and whether it worked.
2. **Friendly converters.** Reshape data between steps without writing
   expressions: pick fields, rename, top N, sort, filter, list ↔ dictionary,
   flatten, count and sum — and transform by example: this JSON in, that JSON
   out.
3. **An inspector that stays simple.** Show only what the step's current state
   needs, not every option at once.

One design covers all three, because they are one mechanism seen from three
sides: a step has a **sample** of its data, the canvas and the inspector show
that sample, and a converter is built *from* that sample.

## Principles

1. **One test run, three ways to start it.** "Test run" stays the one verb. Run
   all, test to here, and test this step are the same run with a stop point and
   a replay set, never three features.
2. **A test run never sends, writes or asks an agent unless you say so. Reads
   and conversions run for real.** This is the rule a person can hold in their
   head, and the rule the executor enforces.
3. **Pins are the mechanism; everything else is a view of them.** A pinned
   output replays instead of running (n8n's pinned data). Forcing a classifier
   outcome, testing one step with its upstream reused, and pasting an example
   are all pins or samples.
4. **Every converter compiles to the `transform` step.** There is no new
   runtime: a friendly operation is a JMESPath fragment, a pipeline is fragments
   joined by `|`, and the step stores both the recipe and the expression it
   compiled to. The validator refuses a recipe and expression that disagree.
5. **A model never writes an expression the person has to trust.** By-example
   inference is deterministic first; a model is asked only on request, and its
   answer is run against the sample and diffed against the target before it is
   shown.
6. **Reuse the surface.** The step detail view is one component, opened from
   the canvas, the inspector and the run page. Its Step pane is the inspector's
   own fields. The data views are the ones the run page shows.
7. **A number names the decision it drives.** Cost and side effects appear
   where a person decides to run live; nothing else is annotated.

## What n8n does, and what to bring over

n8n's model, concretely (the pages relied on are listed at the end):

- **Items.** Every node receives and returns an array of items; an item is
  `{ json: {…}, binary?: {…} }`, and a node "processes each item individually".
  There is no single document; "data" is always a list.
- **Node detail view.** Opening a node shows **INPUT | parameters | OUTPUT**
  side by side; both data panes offer **Table**, **JSON** and **Schema** views.
  Dragging a field from the INPUT pane into a parameter writes the expression
  for it (`{{ $json.body.city }}`); the expression editor evaluates against
  the input item and shows the result as you type.
- **Test step vs test workflow.** *Execute workflow* runs everything; *Execute
  step* runs one node "plus any preceding nodes required to fill in its input
  data", reusing the previous execution's output where it exists. A test still
  needs a trigger attached.
- **Pinned data.** A node's output can be pinned; later test runs use the
  saved data instead of running the node — to avoid repeated external calls,
  quota use, and to keep the dataset constant. Pinned data can be edited as
  JSON, and is never used in production. Binary outputs and nodes with more
  than one main output cannot be pinned.
- **Executions.** A past execution opens in the editor: *Debug in editor* for
  a failed one, *Copy to editor* for a successful one; both copy the execution
  data in and pin it on the first node.
- **Errors.** A failed node is marked on the canvas and its error shown in the
  node view; node settings offer On Error (stop, continue, continue with an
  error output) and Retry On Fail; an error workflow can be attached.
- **Transformation nodes.** Item Lists was removed in 1.21 and replaced by
  Split Out, Aggregate, Limit, Sort, Remove Duplicates and Summarize; beside
  them Edit Fields (Set, with drag mapping and a JSON mode), Filter (typed
  conditions, AND or OR but not both), Rename Keys (pairs or a regex), Merge
  (append, combine by field/position/all, SQL, choose branch) and Compare
  Datasets.
- **Code and AI.** The Code node (JavaScript or Python, once for all items or
  per item) is the escape hatch; the AI Transform node (cloud only) writes
  read-only code from a prompt, and the assistant helps with expressions and
  debugging. n8n's own guidance is: expressions first, data nodes for common
  operations, code only when needed.

| n8n | Here | Why |
|---|---|---|
| INPUT · parameters · OUTPUT side by side | **Bring.** The step detail view: In · Step · Out | The 352 px inspector cannot hold three panes; a full dialog can |
| Table · JSON · Schema views | **Adapt.** Fields (tree) · Table · Raw, defaulted by shape | A schema view is a tree with values hidden; the tree with values is the picker we already have |
| Drag a field into a parameter | **Bring**, with a keyboard route | Same binding grammar (`{{steps.x.output.path}}`) the picker already inserts |
| Expression editor with live result | **Already here** (`previewWorkflowJmespath`) | Extend to every operation of a pipeline, not only the final expression |
| Execute step / execute workflow | **Bring** as Test this step / Test to here / Run all | One run with a stop point and a replay set |
| Pinned data | **Bring**, as pins in the existing sample store | Same reasons n8n gives: side effects, quota, constancy. Pins never reach a production run |
| Edit pinned data as JSON | **Bring** | A pin written by a person passes the secret write gate |
| Debug in editor / copy to editor | **Bring** as "Open in designer with this run's data" | Samples, not pins: loading a past run must not silently replay in the next test |
| Node error on canvas and in node view | **Bring** | The card already shows status; the Out pane shows the error beside the input that caused it |
| On Error, Retry On Fail | **Skip here** | Error routing is plan §4.2 (Stage 2), not this feature |
| Items as the data model | **Skip.** A step's output is one document | The runtime, bindings and JMESPath are document-shaped; the Table view handles "a list of records" without changing the model |
| Per-item nodes (Split Out, Aggregate) | **Adapt.** Flatten / wrap / pluck operations on a document | Without items there is nothing to split; the operations still exist as shapes of one value |
| Summarize (pivot) | **Adapt.** Count / sum / average / largest / smallest, and group by | Group by needs one JMESPath function beyond the strict spec — open question 1 |
| Filter, Sort, Limit, Remove Duplicates, Rename Keys | **Bring** as operations | All compile to JMESPath; unique needs `group_by` |
| Merge, Compare Datasets | **Skip** | A guarded sequence has no second branch to merge (plan §2) |
| Code node, AI Transform's generated code | **Never** (plan §10) | A sandbox escape is RCE in the worker; JMESPath is closed and pure |
| AI assistant writing expressions | **Adapt** as verified transform-by-example | A model's answer is evaluated and diffed, never trusted |
| Error workflows | **Skip** | W23 failure push and the failed-runs triage already exist |

## The test-run model

### Words

- **Test run** — a run the designer starts to see data. Runs the saved graph
  through the real executor. Never named "dry run" in copy; it is not dry,
  reads and conversions genuinely run.
- **Live** — a step that executed for real (default for reads and conversions).
- **Replayed** — a step that did not execute; its pin was written as its
  output.
- **Rehearsed** — a side-effecting step that did everything but the side
  effect: the message was rendered but not posted, the state write computed but
  not committed, the agent's brief composed but not sent.
- **Sample** — the data a step produced the last time it ran, kept on the
  template. Expires. Feeds the picker, the preview and the In/Out panes.
- **Pin** — an output the person froze for test runs. Does not expire by age.
  Also a sample.

### What executes

A test run is an ordinary `WorkflowRun` with a `rehearsal` snapshot, taken
from the template's pins when the run is created, so a run is self-contained
exactly as its graph snapshot is (W4):

```jsonc
// WorkflowRun.rehearsal — null for a production run
{ "pins": { "fetch": { … } },           // step id → pinned output
  "stopAfterStepId": "shape",           // optional: Test to here
  "liveStepIds": ["notify"] }           // steps the person chose to run for real
```

Per step, in order:

| Step | In a test run | Provenance |
|---|---|---|
| any step with a pin | Output written from the pin, status `completed`, nothing executed | `replayed` |
| `transform`, `classify`, `tool_call` with `web_fetch`, `web_search`, `state_get`, `change_detect` | Runs as in production | `live` |
| `tool_call` with `message_send` | Body and target resolved exactly as live, persisted as `{ rehearsed: true, body, channelId, threadId }`; nothing posted | `rehearsed` |
| `tool_call` with `state_put` | Value and key resolved, persisted as `{ rehearsed: true, key, value, expectedVersion }`; nothing written | `rehearsed` |
| `agent_task` | Brief composed and persisted as `{ rehearsed: true, agentId, channelId, body }`; no mailbox message, no agent run | `rehearsed` |
| `environment_launch` | Always rehearsed in a test run | `rehearsed` |
| any step after `stopAfterStepId` | `skipped`, summary "Not reached: the test stopped at <step>" | — |

A step in `liveStepIds` runs as in production — the only way a test run
sends, writes or asks. An `agent_task` run live suspends and resumes the run
exactly as today.

The rule's one sharp edge: a later step that binds a rehearsed agent's answer
(`steps.ask.output.result`) finds nothing and fails with the existing
"binding not found" error. The designer says so **before** the run starts:
"Specialist is rehearsed, so Summarise has nothing to read. Pin a sample for
Specialist or run it live." (interface.md, screen F).

**Why rehearse rather than skip.** A skipped `message_send` shows nothing; a
rehearsed one shows the exact message that would have gone out, which is the
thing a person testing a watcher wants to read. Same for the agent brief.

**Why reads run live.** Pinning everything by default would make the first
test run show nothing. n8n runs everything live by default and lets you pin
what hurts; the rule here is narrower only where a run has a side effect.

**Why the classifier runs live.** Its whole purpose in a test is to see which
path the real model takes, with what confidence. It costs one decision call,
shown as such. To exercise the other paths the person **forces an outcome**,
which is a pin whose output is `{ outcome, label, value: null, forced: true,
confident: true, kind }`; the card shows "forced" where it would show "87%".

### Three ways to start

| Control | Where | What it does |
|---|---|---|
| **Test run** | Designer header (existing) | `rehearsal: { pins: <template pins> }` |
| **Test to here** | A card's menu, the inspector, the detail view | adds `stopAfterStepId` |
| **Test this step** | Same places | adds `stopAfterStepId` and, for every earlier step on the path that has a sample or pin, a pin from it — n8n's Execute step. An earlier side-effecting step with no sample is rehearsed; an earlier read with no sample runs live |

All three obey the installation's overlap policy (W26): a test run on a watcher
whose scheduled run is in flight is skipped with "Another run is in progress —
try again shortly". A test run **never** posts a run card (W21) and is
**excluded** from the channel Automations tab's "last run" and the failed-runs
triage, because `rehearsal != null` is the one structural fact that says it
was a test. The run page labels it "Test run".

### Where the data is kept — the sample store, version 2

`WorkflowTemplate.stepSamples` stays the one store (plan §5: redacted on
write and read, provenance, quota, retention, deleted with the template,
admin-gated). It gains a shape:

```jsonc
{ "version": 2,
  "steps": {
    "fetch": {
      "sample": { "input": {…}, "output": {…}, "capturedAt": "…", "runId": "…",
                  "installationId": "…", "pathHash": "a91f…", "provenance": "live",
                  "origin": "run" },                // run | pasted | loaded
      "pin":    { "output": {…}, "pinnedAt": "…", "pathHash": "a91f…",
                  "origin": "sample" }               // sample | edited | forced
    } } }
```

- A version-1 store (`steps: { id: output }`) reads as version 2 with
  `origin: "run"` and no input; nothing is migrated in place until the next
  write.
- **Every** test run records samples for its completed, replayed and rehearsed
  steps — not only a fully completed run, as today — so a run that fails at
  step 4 still leaves steps 1–3 with data to work from.
- **Samples expire** (30 days, per entry). **Pins do not**: an expired pin
  would silently turn a replayed message send into a real one on the next
  test. Both count toward the one 256 KiB quota; a pin that will not fit is
  refused with the size, never silently dropped.
- **A pin a person edits passes the secret write gate** (`secret_*`-shaped
  strings are refused, as in `config`), and is redacted on read like everything
  else. A pasted example is a sample with `origin: "pasted"`.
- **Who may read it** is unchanged: the workflow-admin role that opens the
  designer. The run page's step input/output stays readable by entitled
  members through the existing redaction; a test run's page is readable by the
  same people as any run of that installation.

### Staleness

Each sample and pin records a `pathHash`: a 32-bit FNV-1a over the canonical
JSON of `{ id, type, input without workflowDesigner, when, branch }` for the
step and every step on its path back to the start. The designer computes the
same hash from the canvas (one function in `@nessie/schemas`, used by admin,
API and worker). A sample whose hash differs from the current one is **stale**:
shown, used for previews, and labelled "From before your changes — run again".
A stale pin still replays — the person froze it on purpose — and the card says
"Pinned · changed since". The hash answers "did this change", nothing more.

### Cost

Nothing is annotated that does not drive a decision. The one decision is
"run this live?", so the test-run popover lists only what will happen that
costs or acts: "1 classifier call · Specialist will be asked (an agent run) ·
Notify will post to #support". A default test run (nothing live) starts
without a popover. After the run, the header status line names what happened:
"Test run finished · 2 replayed · 1 rehearsed".

## Data at every point

### On the canvas

Every card already has a footer line that shows the step's run status. After
a test run it becomes the **data strip**: a status dot, the status word, and
one short fact about the output — "3 items · 1.1 KB", "→ Needs research 87%",
"message to #support", "Replayed", "Rehearsed", "Skipped · path not taken".
Clicking the strip opens the step detail view. Card size does not change; a
strip never wraps (it truncates). A pinned step carries a small pin mark beside
the badge, visible before any run.

### In the inspector

The inspector's "Last test run" box becomes a **Data** section: two rows, In
and Out, each a one-line summary of shape ("object · 4 fields", "list · 3
items") with the state word, and one **Open** button to the detail view. It
never renders the JSON itself; the 352 px column is for configuring, and a
person who wants to read data gets the room to do it.

### The step detail view

A `Dialog size="full"` through `useOverlay` — the one dialog shell, an Overlay
over the designer Flow, so Back and Escape close it and nothing new is added
to the navigation framework. Title: the step's label; subtitle the step type
and the run it shows ("Test run · 2 min ago"). Three regions at desktop width,
a TabBar (In · Step · Out) below `lg`:

- **In** — what the step received: for a tool or agent step the resolved
  input (arguments, the brief) and, in a second block, the upstream step's
  output it can bind; for a converter the upstream output only. Every field row
  is actionable (below).
- **Step** — the same `NodeConfigFields` the inspector renders, in a wider
  column. One component; the inspector and the dialog cannot drift.
- **Out** — what the step produced, with its state word, provenance badge and
  the actions Pin / Edit pin / Unpin / Use as example.

Not a nested stage: on `split` a stage renders inline where it stands and the
designer has no column to host it; not a sheet: a side sheet is a narrow edge
panel and three panes need the width. The full dialog is already a sanctioned
size.

### Views of the data

| Shape of the value | Default view | Others |
|---|---|---|
| list of flat records (every item an object, mostly scalar fields) | **Table** — one row per item, one column per key (≤ 12, then "+N more"), 50 rows a page | Fields, Raw |
| object, or a list of mixed values | **Fields** — the existing expandable tree with values, 40 children and 6 levels deep, then "Show more" | Table (when a list), Raw |
| string, number, boolean, null, short | **Raw** | — |

The view choice is remembered per step while the designer is open; it is
never a URL param (it is a transient form choice, §1 of page types). Raw shows
the first 64 KiB with "Copy all"; a size line always states the whole:
"3 items · 1.1 KB". Nothing is downloadable — the store is capped and
sensitive.

### Empty, error and skipped

| State | In pane | Out pane |
|---|---|---|
| never run, no samples | "Nothing yet. Run a test to see what comes in." | "Not run yet." |
| step failed | its input as received (the thing to look at) | the error, in full, above a "Test this step" button |
| skipped by a guard | the input the guard saw | "Skipped — the condition was false." |
| skipped, path not taken | — | "Skipped — the classifier chose Needs research." with a link to that step |
| not reached (test stopped) | — | "Not reached — the test stopped at Shape." |
| replayed | upstream as usual | the pin, badge "Replayed from a pin · 2 days ago" |
| rehearsed | the resolved input | what would have happened, badge "Rehearsed — not sent" / "not written" / "not asked" |

### The classifier after a run

The card already marks the taken outcome with its value. The Out pane shows
the outcome as a headline ("Needs research · 87%"), every outcome with its
probability as a thin bar, and the stopped outcomes greyed. One control: **Try
another path** — a list of the outcomes; choosing one writes a forced pin and
offers "Test from here". Steps on the other paths read "Skipped — the
classifier chose …", and a forced run reads "forced" on the card where the
value was.

## Converters

### One card, a pipeline

A converter is one `transform` card holding an ordered list of operations.
"Top 5 by price, then keep name and price, then rename" is one card, not three:
three 244 px cards for one reshape is the canvas clutter the owner named, and
JMESPath's `|` makes a pipeline the natural compilation. Each operation shows
its own intermediate result against the sample — data at every point inside
the converter too — which n8n's per-node model gives only at node boundaries.

The step stores:

```jsonc
{ "type": "transform",
  "input": {
    "source": "{{steps.fetch.output}}",
    "recipe": { "version": 1, "operations": [
      { "op": "at", "path": "result.items" },
      { "op": "sort", "path": "price", "direction": "desc" },
      { "op": "take", "count": 5, "from": "start" },
      { "op": "pick", "fields": [{ "path": "title", "as": "name" }, { "path": "price" }] } ] },
    "expression": "result.items | reverse(sort_by(@, &price)) | [:5] | [].{name: title, price: price}" } }
```

The runtime reads `expression` only, as it does today. `recipe` is authoring
data the validator checks at save time: `compileWorkflowConverter(recipe)`
must equal `expression`, or the save is refused — a recipe and an expression
cannot drift. **Custom expression** is a mode: switching to it keeps the
compiled expression as the starting text and drops the recipe (one-way,
confirmed); a step with an expression and no recipe is simply in custom mode,
which is every existing transform step.

### The catalogue

Operations apply to the current value (`@`), starting from the source. Sample
for the examples: `{ "items": [ {"title":"Mug","price":12,"stock":0},
{"title":"Lamp","price":40,"stock":3}, {"title":"Desk","price":220,"stock":1} ] }`.

| Operation | Form | In → out | Compiles to |
|---|---|---|---|
| **Start from** (`at`) | a field, picked from the sample | the document → `items` | `items` |
| **Pick fields** (`pick`) | field → name rows; "keep the other fields" | list of 3 → `[{name:"Mug",price:12},…]` | `[].{name: title, price: price}`; keep others: `[].merge(@, {name: title})` |
| **Pick fields** on an object | same | `{title,price,stock}` → `{name,price}` | `{name: title, price: price}` |
| **One field as a list** (`pluck`) | a field | → `["Mug","Lamp","Desk"]` | `[].title` |
| **First N / Last N** (`take`) | count, from the start or end | → first 2 | `[:2]` · `[-2:]` |
| **Skip N** (`skip`) | count | → all but the first | `[1:]` |
| **Sort by** (`sort`) | field, ascending or descending | → by price, highest first | `sort_by(@, &price)` · `reverse(sort_by(@, &price))` |
| **Keep where** (`keep`) | rows: field · test · value; "all of these" or "any of these" | → in stock | `[?stock > `0`]` · `[?status == 'open' && price < `50`]` · text: `[?contains(title, 'a')]`, `starts_with`, `ends_with`; exists: `[?field]`; missing: `[?!field]` |
| **Count** (`count`) | — | → `3` | `length(@)` |
| **Sum / Average / Lowest / Highest** | field | → `272` · `90.67` · `12` · `220` | `sum([].price)` · `avg([].price)` · `min([].price)` · `max([].price)` |
| **Largest / Smallest item** (`largest`) | field | → the Desk record | `max_by(@, &price)` · `min_by(@, &price)` |
| **First item / Last item** | — | → the Mug record | `[0]` · `[-1]` |
| **Flatten** (`flatten`) | optional field | `[[1],[2,3]]` → `[1,2,3]` | `[]` · `[].tags[]` |
| **Join into text** (`joinText`) | separator, optional field | → `"Mug, Lamp, Desk"` | `join(', ', [].title)` |
| **Wrap** (`wrap`) | a key name | → `{ items: […] }` | `{items: @}` |
| **Shape** (`shape`) | key → path or constant rows | → `{ count: 3, top: "Desk" }` | `{count: length(@), top: max_by(@, &price).title}` |
| **Keys / Values** | — | object → its keys / values | `keys(@)` · `values(@)` |
| **Default when missing** (`default`) | field, value | missing `stock` → `0` | `[].merge(@, {stock: not_null(stock, `0`)})` |
| **As number / As text** | field | `"12"` → `12` | `to_number(price)` · `to_string(price)` |
| **Dictionary keyed by** (`toDictionary`) ¹ | field | → `{ Mug: {…}, Lamp: {…} }` | `from_items([].[title, @])` |
| **Group by** (`groupBy`) ¹ | field | → `{ "0": [Mug], "3": [Lamp], "1": [Desk] }` | `group_by(@, &to_string(stock))` |
| **Unique values** (`unique`) ¹ | field | → `["Mug","Lamp","Desk"]` | `keys(group_by(@, &title))` |
| **Dictionary to list** (`entries`) ¹ | — | `{a:1}` → `[{key:"a", value:1}]` | `items(@)[].{key: [0], value: [1]}` |
| **Change text** (`text`) ¹ | field; lower, upper, trim | `"Mug"` → `"mug"` | `[].merge(@, {title: lower(title)})` |
| **Custom** (`custom`) | an expression | — | the text, verbatim, as one pipe stage |

¹ needs the JMESPath Community functions (`from_items`, `group_by`, `items`,
`lower`, `upper`, `trim`, `split`, `replace`, `zip`, `let`, arithmetic). See
open question 1. Without them these five rows are absent from the catalogue
and "Dictionary keyed by" — the owner's own example — cannot be built.

Every operation's form has at most three controls, and the field control is a
picker over the sample (a dropdown of the keys at that level, or a click in the
In pane). Nothing asks for a path to be typed when a sample exists.

### What JMESPath cannot express, and the answer

| Need | Why not | Answer |
|---|---|---|
| Date math (add days, format, compare "last week") | No date type or functions | An agent step for one-off judgement; later a pure `date_*` builtin if usage shows it — recorded, not built |
| Arithmetic between fields (`price * qty`) | Not in the strict spec; in the community spec | Open question 1; until then an agent step or a tool |
| Regular expressions | None | `contains` / `starts_with` / `ends_with` cover the common cases; the rest is model judgement |
| Unique by a number field | `group_by` keys are strings | `to_string` first; say so in the form |
| Remove one key, keep the unknown rest | No key removal | Pick the fields you want; the form says "list the fields to keep" |
| Per-item side effects (send one message per item) | A workflow step is one action | Plan §2: bounded `map` is a Stage 3 decision point; never a loop node |
| Merge two branches | Paths never join (classifier standard) | Repeat the work on both paths, or widen an outcome |
| Anything needing a clock, I/O or randomness | By construction (§5 envelope) | Never |

### Building a converter from the data

In the detail view's In pane (and the inspector's picker), every row of the
sample tree is a doorway:

- Click a leaf → the converter's current operation gets that path, or, when no
  operation is being edited, a **Start from** is added.
- A list row offers: **Top N…**, **Sort by…**, **Keep where…**, **Pick
  fields…**, **Dictionary keyed by…** (¹), **Count**. Choosing one appends that
  operation with the list as its start and opens its form with the field
  picker filled from the list's first item.
- An object row offers **Pick fields…** and **Keys / Values**.
- On a non-converter step the same rows **Insert** a `{{steps.<id>.output.<path>}}`
  binding into the last focused field, and can be dragged onto any field.

## Transform by example

A third mode of the converter, beside Pipeline and Custom: **By example**.

1. **Left: what comes in** — the upstream sample, read-only. With no sample, a
   "Paste an example" box that stores a sample with `origin: "pasted"` (a
   sample, never a pin: pasting must not make the next test run replay).
2. **Right: what you want** — an editable JSON box, prefilled with the current
   output when one exists.
3. **Work it out** runs the deterministic matcher *in the browser*, no
   request: it tries, in order, pick/rename (match each target leaf to a source
   leaf by value), pluck, take/skip (the target is a prefix, suffix or slice),
   sort (a permutation ordered by one field), keep where (a subset explained by
   one equality or comparison on one field), count/sum/avg/min/max, flatten,
   wrap/shape, and compositions of two. A hit is a recipe, shown as the
   pipeline with every intermediate value, and the person is in Pipeline mode
   already.
4. If nothing matches: "Couldn't work this out from the shapes alone." with
   one button, **Ask the model**. The request carries the sample, the target
   and the catalogue; the answer must be a recipe or an expression. The server
   **evaluates it against the sample and diffs it against the target** before
   replying; the client shows **Matches your example** or **Differs in 2
   places** with the diff (missing keys, extra keys, different values, order),
   the recipe or expression, and Use / Try again. A model answer that does not
   compile is never shown.
5. The result stays editable: a recipe is a pipeline, an expression is custom
   mode. Nothing is locked.

The model is reached through Ledger on the organisation's credential, as the
Agent Designer's generation is, and is not named anywhere (the classifier
rule). The Personal Assistant gets the same function as `workflow_transform_suggest`.

## The inspector state model

The inspector shows the selected step in exactly one of these states, for
every card type, and each state lists what it shows and nothing more:

| State | When | Shows |
|---|---|---|
| **No data yet** | no sample, no pin, no run | Label, type, the step's own fields, and one line: "Run a test to see what comes in and goes out." A converter adds "or paste an example". |
| **Has data** | a sample or pin, fresh | Fields; the Data section (In / Out summaries, Open); a converter adds its pipeline with live results |
| **Changed since** | the sample's path hash differs | As Has data, with an amber line "Data is from before your changes · Run again" |
| **Running** | the card's step is `running` | Fields (editable, with "Editing won't change this run"); Data shows "Running…" |
| **Failed** | the last run failed at this step | Fields; the error in a red notice with **Open** (the Out pane shows it beside the input) |
| **Read-only** | the preview canvas, or no authoring right | Everything disabled; Data visible where entitled |

Replayed and rehearsed are badges inside Has data, not states. Behind
**Advanced**, for every card: the raw JSON (existing), the converter's `source`
and compiled expression, and — recorded here, built later — the `when:` guard.

## Permissions, redaction and cost in one place

- Authoring, samples, pins, test runs: the workflow-admin role (`isWorkflowAdmin`),
  as today for the designer and the sample store.
- Reading a run, including a test run: any member entitled to the installation
  (W19), through the existing server-side redaction.
- The sample store is redacted on write and on read; a pin passes the secret
  write gate; the executor redacts a replayed pin exactly as it redacts a live
  output, because a pin from an older binding set must not resurrect a value.
- Quota and retention as stated above; a template's samples die with it.
- Cost appears once: in the test-run popover when something live will cost or
  act, and in the Out pane of a classifier ("1 decision call") and a live agent
  step ("agent run"). No cost on the canvas.

## Entry points

**A person.** The designer header's Test run; a card's menu and strip; the
inspector's Open; the detail view's Test this step / Test to here; the run page
(the same detail view on every step row, and **Open in designer with this
run's data**, which loads the run's step outputs as samples with
`origin: "loaded"`); the channel Automations tab's run card → run page.

**The Personal Assistant.** It authors with `workflow_create` / `_update`,
runs with `workflow_run`, and previews an expression with
`workflow_transform_preview` today. It gains:

- `workflow_test_run(workflowInstallationId, { stopAfterStepId?, liveStepIds? })`
  — the designer's test run exactly (same function, same workflow-admin gate,
  same live-requester rule as `workflow_run`), waiting up to 20 s and returning
  each step's status, provenance and a redacted, size-capped output. Nothing a
  person cannot do by clicking.
- `workflow_transform_suggest(sample, target)` — the by-example function, with
  the same verified diff in its result.

`workflow_run_status` stays status-only.

## Narrow widths, keyboard, screen readers, translations

- Below `lg` there is no inspector today. The step detail view **is** the
  inspector there: tapping a card opens it with the In · Step · Out TabBar, full
  screen on `single`. Nothing below `lg` is designed twice.
- Cards are focusable in execution order; Enter opens the detail view, the
  arrow keys move the selection, `P` pins or unpins the focused step's output
  when it has one. The dialog traps focus through `useOverlay`; focus order
  inside it is In → Step → Out, then the footer actions.
- The sample tree is `role="tree"` with arrow navigation; the Table has real
  headers; every strip and badge is text, never colour alone; the status dot
  carries no information the word beside it does not.
- Translation impact: short labels only — In, Out, Step, Fields, Table, Raw,
  Pin, Unpin, Replayed, Rehearsed, Forced, Test to here, Test this step, the
  operation names. The full key list is in implementation.md; every key ships
  in all seven locales.

## Out of scope

- Editing `when:` guards in the inspector (recorded as an Advanced field for
  later); error routing, retries and timeouts (plan §4.2); bounded `map`
  (plan S3.5); binary data of any kind; realtime run updates (polling stays,
  §8); run-detail replay of runs older than sample retention; a marketplace of
  converter recipes; date and regex functions; any change to production runs.

## Open questions for the owner

Each has a default; work proceeds on it.

1. **Adopt the JMESPath Community edition** (`@jmespath-community/jmespath`,
   a superset of the spec: `group_by`, `items`/`from_items`, `lower`/`upper`/
   `trim`/`split`/`replace`, `zip`, `let`, arithmetic)? Without it a list
   cannot become a dictionary and there is no group-by, unique or text case.
   It is still a closed, pure, side-effect-free language; existing expressions
   keep working; the swap is one import in the sandboxed evaluator and the
   admin preview. **Recommendation: yes**, in its own slice, with the
   catalogue's ¹ rows gated on it. This amends plan §5's "closed spec" wording
   from "JMESPath" to "JMESPath Community".
2. **Should a pin ever apply in a production run?** n8n never does. A
   watcher's author might want to pin a fetch while the site is down.
   **Recommendation: no** — pins are test-only, and the production case is a
   paused installation.
3. **Should "Test this step" rehearse or refuse when an earlier agent step has
   no sample?** **Recommendation: rehearse and warn before starting** (the
   popover names the step), because a refusal blocks a person who only wants
   to see the first three steps.
4. **Should test runs be visible on the installation's run list at all?**
   **Recommendation: hidden by default, with a "Show test runs" filter**, so a
   channel's Automations tab never reports a rehearsal as its last run.
5. **Should the model-assisted by-example be available to every workflow
   admin, or gated like other Ledger-billed admin generations?**
   **Recommendation: every workflow admin**, since it is one bounded call per
   explicit press and the answer is verified before it is shown.

## Findings in the existing code

Reported, not fixed:

- **The classifier runtime and validation are not on this branch.** The
  delivery log (Section I) and the standard describe the worker executing
  `classify` and the validator checking `branch`, but `worker/src`, `api/src`
  and `packages/team-admin/src` contain no reference to `classify`, `branch`
  or `isWorkflowBranchTaken`; only `packages/schemas`, the admin and the docs
  do. `worker/src/control/workflows.ts` falls through to "Unsupported workflow
  step type: classify", and `WORKFLOW_EXECUTABLE_STEP_TYPES` in
  `packages/team-admin/src/workflow-template-validation.ts` would refuse the
  step at save time. This design assumes the runtime from the log; its first
  slice depends on that landing.
- `admin/src/pages/workflow-designer/useWorkflowDesignerState.ts` lines
  215 and 218 contain a dangling `faShuffle,` shorthand property inside the
  tools toolbar object literals (and an unused `faShuffle` import), which adds
  an unknown key to `ToolbarAction` / `ToolbarMenuItem` objects.
- `worker/src/control/workflows.ts` is 1,180 lines against the 500-line cap;
  the rehearsal branches in this design go in a sibling module, and the
  executor itself should be split before the classifier branch joins it.
- `admin/src/components/features/workflow-designer/WorkflowNodeInspector.tsx`
  (430 lines) renders a `transform` node's picker **below** its config fields
  and the last-run box, and the `noTransformSamples` key duplicates
  `noSamples` word for word.
- `useWorkflowTestRun.ts` records samples only when the whole run completes,
  so a run that fails at its last step leaves no samples for the steps that
  worked; and the test run uses `input: {}`, so a workflow reading
  `workflow.input.url` cannot be tested from the designer at all. The design
  adds a run input box to the test-run popover.
- `WorkflowSamplePicker.tsx` accepts an `onExpressionChange` prop it never
  calls, and uses its presence only to decide whether to echo the expression.
- The delivery log's Section A and Section B both describe W4 and W6, in
  slightly different words.

## Sources

n8n documentation (fetched 2026-10-06; the site moved every page under
`/build/`, so older links are dead):

- Data structure: <https://docs.n8n.io/build/work-with-data/understand-n8ns-data-structure.md>
- The UI mapper (INPUT pane, drag to a parameter): <https://docs.n8n.io/build/work-with-data/reference-data/use-the-ui-mapper.md>
- Expressions and the editor: <https://docs.n8n.io/build/work-with-data/transform-data/expressions-for-data-transformation.md>
- Pin and mock data: <https://docs.n8n.io/build/work-with-data/pin-and-mock-data.md>
- Types of executions (manual, partial, production): <https://docs.n8n.io/build/understand-workflows/understand-executions/types-of-executions.md>
- Debug executions (debug in editor, copy to editor): <https://docs.n8n.io/build/understand-workflows/understand-executions/debug-executions.md>
- Handle errors (error workflows): <https://docs.n8n.io/build/flow-logic/handle-errors-gracefully.md>
- Approaches for transforming data, and expressions vs data nodes: <https://docs.n8n.io/build/work-with-data/transform-data/approaches-for-transforming-data.md>, <https://docs.n8n.io/build/work-with-data/expressions-versus-data-nodes>
- Item Lists removed in 1.21: <https://docs.n8n.io/nodes/n8n-nodes-base.itemLists>
- Nodes: Edit Fields (Set), Split Out, Aggregate, Limit, Sort, Filter, Remove Duplicates, Summarize, Rename Keys, Merge, Code, AI Transform — `https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.<set|splitout|aggregate|limit|sort|filter|removeduplicates|summarize|renamekeys|merge|code|aitransform>.md`
- The assistant: <https://docs.n8n.io/build/ways-of-building-workflows/n8n-assistant.md>
- JMESPath Community TypeScript implementation: <https://github.com/jmespath-community/typescript-jmespath>

The per-node On Error and Retry On Fail settings are stated from the product
itself; the error-handling page fetched covers error workflows only.
