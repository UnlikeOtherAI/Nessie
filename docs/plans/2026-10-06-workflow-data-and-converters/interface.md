# Workflow data and converters — the interface

Chapter of [the design](overview.md). Every screen and state, with its
regions, controls, exact English copy, empty/error/loading states and
interaction details. Copy is plain and short; it is written here as it will
appear, and keyed in implementation.md. Mockups: `mockups.html`.

The baseline is the designer as built: a light whiteboard canvas with dotted
grid, 244 × 96 px rounded cards with a coloured border, a 36 px icon tile and
an uppercase badge, a 352 px inspector on the right with small uppercase field
labels, and the shared `ScreenHeader` with Auto save · Test run · Save.

## A. The designer after a test run

**Header.** Unchanged controls. The eyebrow status line reads, in order of
events: "Starting test run…" → "Running · step 3 of 6" → "Test run finished ·
2 replayed · 1 rehearsed" or "Test run failed at Shape" (the step's label).
The Test run action gains a menu arrow only when a card is selected; the menu
holds **Run all**, **Test to here**, **Test this step**. With no card selected
the button runs all, as today.

**Cards.** The footer line of every card is the **data strip**:

| Status | Strip text (dot colour) |
|---|---|
| completed, live, list | "Completed · 3 items" (success) |
| completed, live, object | "Completed · 4 fields" |
| completed, live, text | "Completed · 1.1 KB" |
| completed, classifier | "→ Needs research · 87%" (success); forced: "→ Needs research · forced" |
| completed, message_send rehearsed | "Rehearsed · not sent" (muted) |
| completed, state_put rehearsed | "Rehearsed · not written" |
| completed, agent rehearsed | "Rehearsed · not asked" |
| replayed | "Replayed · 3 items" (muted) with the pin mark |
| running | "Running…" (warning, pulsing dot) |
| failed | "Failed — open to see why" (danger) |
| skipped by guard | "Skipped · condition false" (muted) |
| skipped, path | "Skipped · another path" (muted) |
| not reached | "Not reached" (muted) |
| no run, pinned | "Pinned · replays in tests" (muted, pin mark) |
| no run, pinned, stale | "Pinned · changed since" |
| no run | the existing hint ("Drag to position…") |

The strip is a button (`aria-label="Open data for <label>"`); it opens the
step detail view (C). The pin mark is a 12 px pin glyph after the badge, with
`title="Pinned"`.

**Card menu.** Right-click or the `…` that appears on hover at the card's top
right: **Open data**, **Test to here**, **Test this step**, **Pin output** /
**Unpin**, **Remove step**. Keyboard: `Shift+F10` on a focused card.

**Cost popover.** Opened by any test-run control when the run would do
something live that costs or acts; otherwise the run starts at once. Anchored
`Popover` on the control, `role="dialog"`, title "This test run will":

- one line per live step: "Ask Specialist (an agent run)", "Post to #support",
  "Write last-price", "1 classifier call"
- "Run input" — a small JSON box, prefilled with the last input used (default
  `{}`), labelled "Run input (optional)"
- a warning line when a rehearsed step is read later: "Specialist is
  rehearsed, so Summarise has nothing to read. Pin a sample for Specialist or
  run it live." with a switch **Run Specialist live** beside it
- buttons **Run** (primary) · **Cancel**

## B. The inspector

Width and chrome unchanged. From the top: label, the type badge, **Label**,
the source select (as today), the step's fields, then the sections below in
this order. Each state shows exactly these parts.

### B1. No data yet

Fields, then a dashed box: "Run a test to see what comes in and goes out."
For a converter the box reads "Run a test, or paste an example, to build the
conversion from real data." with a link **Paste an example** (opens C in
By-example mode).

### B2. Has data

Fields, then **Data**:

```
DATA                                    Open ›
In   list · 3 items              Live · 2 min ago
Out  list · 5 items              Live
```

Two rows; the left cell is the shape summary, the right the provenance and
age. A pinned Out reads "Pinned · 2 days ago"; rehearsed "Rehearsed · not
sent". **Open** opens C on the Out pane. For a converter, **Data** is followed
by the **Conversion** section (D).

### B3. Changed since

As B2, with an amber `Notice` between the fields and Data: "Data is from
before your changes. Run again to refresh it." One link in it: **Test this
step**.

### B4. Running

Fields stay editable; a muted line above them: "Editing won't change the run
in progress." Data shows a single row "Running…" with a pulsing dot. Header
shows the step count.

### B5. Failed

Fields, then a red `Notice` with the error message verbatim and two links:
**Open** (C, Out pane) · **Test this step**. For a converter the expression
error is shown under the pipeline instead, at the operation that failed.

### B6. Read-only

Everything disabled with the existing "Read-only workflow step." line; Data
rows visible, Open works, pin actions absent.

**Advanced** (existing `details`): raw JSON; for a converter also "Source"
(the optional source binding) and "Expression" (compiled, read-only in
Pipeline mode, editable in Custom mode).

## C. The step detail view

`Dialog size="full"`. Title: the step's label. Subtitle: "<type> · Test run ·
2 min ago" or "<type> · Run 1a2b3c4d · yesterday". Close (×) top right;
Escape and Back close it. Footer: **Test this step** · **Test to here** on
the left, **Done** on the right (secondary; it only closes).

Three columns: In (3/8) · Step (2/8) · Out (3/8), each with its own vertical
scroller. **A pane never scrolls sideways**: every flex and grid child of a
pane carries `min-width: 0`, long values shorten with an ellipsis, Raw wraps
its lines, and `overflow-x: hidden` on the pane is a guard against a defect,
never the way a layout is made to fit. The three panes need a minimum of
**360 px** (In), **300 px** (Step) and **360 px** (Out) of content width —
1,020 px in all. When the dialog cannot give them that, the panes become one
column under a `TabBar` (In · Step · Out) beneath the title. The switch is a
measurement of the dialog's own width (a `ResizeObserver`, as `TabBar`'s
collapse is), never a viewport breakpoint; at `lg` and above the full dialog
always has the room, so in practice every layout below `lg` gets the strip.

### C1. The In pane

Header row: "IN" and a view strip (**Fields · Table · Raw**) that shows only
the views the shape allows. Below, blocks in order:

1. **What this step got** — the resolved input (tool arguments, the agent
   brief, the converter's source). Hidden for the first step with no input.
2. **From <upstream label>** — that step's output, the thing a binding reads.
   For a step with several upstream steps on its path, a select "From: Fetch
   page ▾" picks one; the default is the nearest.

Empty: "Nothing yet. Run a test to see what comes in." with **Test to here**.
Stale: an amber line above the blocks "From before your changes."

**Rows.** Each row of the Fields tree: expander, key, a muted preview, and on
hover or focus a row menu (`…`) whose items depend on the row:

| Row | Menu |
|---|---|
| any, on a non-converter step | **Insert into <last focused field>** (disabled with "Focus a field first" when none), **Copy path** |
| any leaf, on a converter | **Use this field** (fills the field control of the operation being edited, or adds Start from) |
| a list, on a converter | **Top N…** · **Sort by…** · **Keep where…** · **Pick fields…** · **Dictionary keyed by…** · **Count** |
| an object, on a converter | **Pick fields…** · **Keys** · **Values** |

Clicking a row's key does the first item of its menu. Rows are draggable
(`draggable`, text payload `{{steps.<id>.output.<path>}}`); every inspector
and Step-pane text field accepts the drop at the caret. The Table view's
column header has the same menu for the column's field.

### C2. The Step pane

Heading "STEP". The same `NodeConfigFields` as the inspector, plus Label.
For a converter it is the pipeline editor (D). The Advanced disclosure is
here too. A change here is a change to the canvas node — one state.

### C3. The Out pane

Header row: "OUT", the provenance badge, the view strip. Badges: **Live**,
**Replayed**, **Rehearsed**, **Forced**, and **Changed since** when stale.
Under the header a status line:

| State | Line |
|---|---|
| live | "Completed · 2 min ago · 1.1 KB" |
| replayed | "Replayed from a pin · pinned 2 days ago" |
| rehearsed message | "Rehearsed — not sent. This is the message it would post to #support." |
| rehearsed state | "Rehearsed — not written. It would store this under last-price." |
| rehearsed agent | "Rehearsed — not asked. This is the brief Specialist would get." |
| failed | the error in a red `Notice`; below it the input block repeated: "It was given:" |
| skipped guard | "Skipped — the condition was false." then the condition in a code line |
| skipped path | "Skipped — <classifier label> chose <outcome>." The outcome is a link that selects the classifier |
| not reached | "Not reached — the test stopped at <label>." |
| not run | "Not run yet." |

Actions row (bottom of the pane, workflow admins only): **Pin** / **Unpin**,
**Edit pin**, **Use as example**. Pin confirms nothing; it writes the pin and
the strip changes. **Edit pin** turns Raw into an editable JSON box with
**Save pin** · **Cancel**; an invalid document shows "Not valid JSON" under
the box and disables Save; a document the gate refuses shows "A value in this
pin looks like a secret reference and can't be stored." **Use as example**
opens the next step's By-example mode with this output as the input.

The classifier's Out pane replaces the data views with:

```
Needs research                                   87%
Needs a specialist ────────────── 11%
Needs research     ████████████████████████████ 87%
Nothing to do      ─ 2%  · stops
TRY ANOTHER PATH
[ Needs a specialist ▾ ]  [ Test from here ]
```

"Try another path" writes a forced pin for the chosen outcome; the headline
then reads "Needs research · forced" with **Unforce** beside it.

### C4. Views

- **Fields.** The existing tree (40 children, 6 levels; "Show 12 more" rows
  beyond the cap). Strings over 48 characters truncate in the preview and show
  whole on hover.
- **Table.** One row per item, one column per key in first-seen order, up to
  12 columns then a trailing "+3 more" header that opens Fields on that row.
  Cell values: scalars as text, objects and lists as "{…}" / "[2]" that open
  Fields on the cell. 50 rows a page with "Page 1 of 3" and the shared pager.
  Available only for a list whose items are objects.
- **Raw.** `pre`, first 64 KiB, "Showing 64 KB of 210 KB" when cut, **Copy
  all** copies the whole value.

A size line sits under every data block: "3 items · 1.1 KB" / "4 fields ·
320 B" / "text · 18 characters".

## D. Building a converter

The **Conversion** section (inspector) and the Step pane (detail view) show
the same editor; the inspector shows it compact (one line per operation, no
intermediate results) and the detail view shows it in full.

**Mode strip** at the top: **Pipeline · By example · Custom**. A step with an
expression and no recipe opens in Custom.

### D1. Pipeline

A list of operation rows; each row is a card-less bordered row (no nesting):

```
1  Start from        result.items                      list · 3 items
2  Sort by           price ▾   Highest first ▾         list · 3 items
3  First N           5                                 list · 3 items
4  Pick fields       title → name · price              list · 3 items
   + Add a step
```

The trailing text is the operation's live result summary (detail view only);
clicking it shows that intermediate value in the Out pane with a line
"After step 2 of 4". The final result is what the Out pane shows by default,
headed "Preview — from the sample" to say it is not a run.

**A row wraps; it never overflows.** The number and the operation name come
first, its controls flow after them on the same line and wrap onto further
lines as the column narrows, and the result summary sits on its own line
under the controls — never squeezed to the right of them. A control that is
still too wide shortens with an ellipsis (`min-width: 0`, `max-width: 100%`).
The Step pane never scrolls sideways at any width, in the detail view or in
the inspector's compact form, where a row is one line with the operation's
arguments shortened after the name.

**Add a step** opens a `Popover` menu grouped by what the current value is:

- *For a list*: Pick fields · One field as a list · First N · Last N · Skip N ·
  Sort by · Keep where · Count · Sum · Average · Lowest · Highest · Largest
  item · Smallest item · First item · Last item · Flatten · Join into text ·
  Dictionary keyed by ¹ · Group by ¹ · Unique values ¹
- *For an object*: Pick fields · Keys · Values · Wrap · Shape · Default when
  missing · Dictionary to list ¹
- *For text or a number*: As number · As text · Change text ¹ · Wrap
- *Always*: Custom expression

Operations the current shape cannot take are not listed. A row's `…` menu:
**Move up** · **Move down** · **Remove**. Rows reorder by drag too.

**Forms** (opened inline under the row when it is selected):

| Operation | Controls | Validation line |
|---|---|---|
| Start from | Field (picker) | "Pick where the data starts." |
| Pick fields | rows of Field (picker) → "Call it" (text, optional); switch "Keep the other fields" | "Pick at least one field." |
| One field as a list | Field | — |
| First N / Last N / Skip N | Count (number ≥ 1) | "Enter how many." |
| Sort by | Field; Direction: Lowest first / Highest first | "Sorting mixed text and numbers fails at run time." when the sample shows both |
| Keep where | "Keep items where **all** / **any** of these are true"; rows of Field · Test · Value. Tests: is · is not · is more than · is at least · is less than · is at most · contains · starts with · ends with · exists · is missing | "Add at least one rule." |
| Count | — | — |
| Sum / Average / Lowest / Highest | Field (number fields first) | "<field> isn't a number in the sample." |
| Largest item / Smallest item | Field | same |
| First item / Last item | — | — |
| Flatten | Field (optional, "the lists inside each item") | — |
| Join into text | Separator (text, default ", "); Field (optional) | — |
| Wrap | Key name | "Name the key." |
| Shape | rows of Key name → Field or a typed value (toggle "field / text") | "Add at least one key." |
| Keys / Values | — | — |
| Default when missing | Field; Value | — |
| As number / As text | Field | — |
| Dictionary keyed by ¹ | Field | "Keys must be text — add As text first." when the field is numeric |
| Group by ¹ | Field | same |
| Unique values ¹ | Field | same |
| Dictionary to list ¹ | — | — |
| Change text ¹ | Field; Change: lower case · UPPER CASE · trim spaces | — |
| Custom expression | Expression (mono text) | the compile error, verbatim |

The Field control is a `select` of the keys at the current level, read from
the sample, with "Other…" that turns it into a text input. With no sample it
is a text input with the placeholder "field or path".

### D2. Custom

The expression textarea (existing) with the live preview below it (existing),
and a line "Pipeline steps are off while you edit the expression by hand.
**Back to pipeline** rebuilds them from the last recipe." — present only when
a recipe existed. Switching *to* Custom asks once, inline: "Edit the
expression by hand? The pipeline steps will be dropped." **Edit by hand** ·
**Keep the pipeline**.

### D3. By example

Two boxes side by side (stacked below `lg`):

- **What comes in** — the upstream sample, Raw, read-only; "From Fetch page ·
  2 min ago". With no sample: an editable box "Paste an example of what comes
  in" with **Use this example**.
- **What you want** — editable JSON, prefilled with the current output or
  empty with the placeholder `{ "name": "…" }`.

Under them, **Work it out** (primary) and the result area:

| Result | Shown |
|---|---|
| matched | green `Notice` "Done — 3 steps: Start from items · Sort by price, highest first · First 5" and the pipeline is written; the mode switches to Pipeline |
| no match | muted line "Couldn't work this out from the shapes alone." and a button **Ask the model** |
| asking | "Asking…" with a spinner; the button disabled |
| model matched | green `Notice` "Matches your example." + **Use this** · **Try again** |
| model differs | amber `Notice` "Differs from your example in 2 places." + a diff list ("`total` is missing", "`items[0].name` is "Mug", you wanted "mug"", "order differs") + **Use anyway** · **Try again** |
| model failed | red `Notice` "The suggestion didn't compile. Try describing the shape more simply, or build it step by step." |
| invalid target | "What you want isn't valid JSON." under the right box |

**Ask the model** is labelled with its cost only when the organisation's
model settings show cost to this person: "Ask the model · 1 call".

## E. Test this step, test to here

Both appear on: a card's menu, the inspector (B3, B5), the detail view's
footer. Behaviour:

- **Test to here** — the run stops after this step; later cards read "Not
  reached".
- **Test this step** — every earlier step on the path with a sample or pin is
  replayed; the cost popover (A) lists any earlier step that will run live or
  be rehearsed without a sample.

While a test runs, every test-run control is disabled and reads "Running…".
A second test cannot be started until the first ends or is cancelled;
**Cancel test** replaces Test run in the header while a run is active and calls
the existing cancel route.

## F. The run page

`WorkflowRunDetail` (Admin › Automations › Workflows › a run, and the channel
run card's link): a test run carries a **Test run** `Pill` beside its status,
and a line "2 replayed · 1 rehearsed". Each step row's existing Input /
Output disclosures are replaced by one **Open** that opens the step detail
view (C) in read-only form (no pin actions, no Test buttons; the Step pane
shows the fields disabled). The page header gains **Open in designer with
this run's data** for workflow admins: it navigates to the designer with the
run id in `location.state`, and the designer loads the run's step outputs as
samples (`origin: "loaded"`) and shows "Showing data from run 1a2b3c4d" in
the header status until the next test run.

## G. Narrow widths

- Below `lg`, no inspector: tapping a card opens C (full screen on `single`,
  a full dialog on narrow `split`). The card's strip and menu are unchanged.
- The In · Step · Out `TabBar` sits under the dialog title; the footer keeps
  Test this step · Test to here · Done with 44 px targets under a coarse
  pointer.
- The Table view scrolls horizontally inside its block; Fields is the default
  below `md` even for lists of records.
- By example stacks its two boxes.

## H. Keyboard and screen readers

- Cards: `tabindex=0` in execution order; `role="group"` with the label and
  strip text as the accessible name ("Fetch page, tool, Completed, 3 items").
  Enter opens C; arrow keys move selection; `Shift+F10` opens the menu; `P`
  pins/unpins when the step has an output.
- C traps focus (`useOverlay`); initial focus on the pane that was asked for
  (Out from the strip, In from Insert). Order: title close → view strip → data
  rows → pane actions → next pane → footer.
- Fields tree: `role="tree"`, rows `role="treeitem"` with `aria-expanded`;
  Up/Down move, Right expands, Left collapses, Enter runs the row's first
  action, `Shift+F10` opens its menu. Table: `<table>` with `<th scope="col">`.
- Every badge and dot is accompanied by its word; the provenance badge has the
  full sentence as `title` and visually-hidden text ("Replayed from a pin").
- Pipeline rows: `role="listitem"` with the operation and its summary as the
  name; Move up/down are real buttons in the row menu, and drag has them as
  its keyboard equivalent.
- Live regions: the header status line is `aria-live="polite"`; the by-example
  result `Notice`s announce once.

## I. Copy

All strings, English source, keyed under the `workflows` namespace in
implementation.md. Short, plain, specific. Labels never carry a trailing
colon; sentences end with a full stop; a link is a verb phrase.

- Views: In · Step · Out · Fields · Table · Raw · Copy all · Showing {{shown}} of {{total}}
- Provenance: Live · Replayed · Rehearsed · Forced · Changed since · Pinned
- Strips: see table A
- Actions: Open data · Test run · Run all · Test to here · Test this step ·
  Cancel test · Pin output · Unpin · Edit pin · Save pin · Use as example ·
  Try another path · Test from here · Unforce · Open in designer with this
  run's data · Done
- Popover: This test run will · Run input (optional) · Run · {{agent}} will
  be asked (an agent run) · Will post to {{channel}} · Will write {{key}} ·
  1 classifier call · {{step}} is rehearsed, so {{reader}} has nothing to
  read. Pin a sample for {{step}} or run it live. · Run {{step}} live
- Status: Starting test run… · Running · step {{index}} of {{count}} · Test
  run finished · {{replayed}} replayed · {{rehearsed}} rehearsed · Test run
  failed at {{step}} · Another run is in progress — try again shortly. ·
  Showing data from run {{id}}
- Inspector: Data · Run a test to see what comes in and goes out. · Run a
  test, or paste an example, to build the conversion from real data. · Paste
  an example · Data is from before your changes. Run again to refresh it. ·
  Editing won't change the run in progress. · Conversion · Pipeline · By
  example · Custom
- Out pane lines: table C3
- Converter: Start from · Pick fields · Call it · Keep the other fields · One
  field as a list · First N · Last N · Skip N · Sort by · Lowest first ·
  Highest first · Keep where · Keep items where all of these are true · any
  of these · is · is not · is more than · is at least · is less than · is at
  most · contains · starts with · ends with · exists · is missing · Count ·
  Sum · Average · Lowest · Highest · Largest item · Smallest item · First
  item · Last item · Flatten · Join into text · Separator · Wrap · Key name ·
  Shape · Keys · Values · Default when missing · As number · As text ·
  Dictionary keyed by · Group by · Unique values · Dictionary to list · Change
  text · lower case · UPPER CASE · trim spaces · Custom expression · Add a
  step · Move up · Move down · Remove · After step {{index}} of {{count}} ·
  Preview — from the sample · field or path · Other…
- Converter validation: table D1
- Custom mode: Edit the expression by hand? The pipeline steps will be
  dropped. · Edit by hand · Keep the pipeline · Pipeline steps are off while
  you edit the expression by hand. · Back to pipeline
- By example: What comes in · What you want · Paste an example of what comes
  in · Use this example · Work it out · Done — {{count}} steps: {{steps}} ·
  Couldn't work this out from the shapes alone. · Ask the model · Ask the
  model · 1 call · Asking… · Matches your example. · Differs from your example
  in {{count}} places. · {{path}} is missing · {{path}} is extra · {{path}} is
  {{actual}}, you wanted {{expected}} · order differs · Use this · Use anyway
  · Try again · The suggestion didn't compile. Try describing the shape more
  simply, or build it step by step. · What you want isn't valid JSON.
- Pin editing: Not valid JSON · A value in this pin looks like a secret
  reference and can't be stored. · This pin won't fit — {{size}} of
  {{quota}} used.
- Run page: Test run · Open · Open in designer with this run's data
