# The workflow designer

Authoritative standard for the canvas on which a person lays out a workflow
(`/admin/automations/workflows/designer`, `admin/src/pages/WorkflowDesignerPage.tsx`
and `admin/src/components/features/workflow-designer/`). It states how the
canvas moves, what a step shows, where a step's settings live and how a
step is added or removed. What a workflow *is* — the graph contract, what the
runner executes, the trigger surfaces — is in
[the workflows plan](../plans/2026-08-12-workflows-first-class.md); this file
is about the picture a person works in.

## Where the designer is

- Open Workflows from Dev Work or Agents. A Dev ticket opens Ticket dependencies
  for that ticket. The v2 designer uses the same canvas as sequential workflows.
  Team and decisions edits the definition. Ticket dependencies edits the plan.
  Both views save the shared contract, including optional world coordinates.
  In Ticket dependencies, Work units switches the same canvas to repository
  branches. Waits for sets the predecessor and the state that releases the
  branch. Unit coordinates are keyed by logical ID in the plan. When a run
  starts it remaps units, edges and coordinates together.
- A staging wait checks each branch independently. A changed deployment ID
  reopens dependent decisions even when the head SHA stays the same.
  Opening a pending run shows the question or hold reason. Only the
  responsible person can approve a hold. Resuming a run leaves it in place.
- Every width draws the graph. Touch starts in Move mode. Tap a card to select
  it or choose it from the step picker. Select an output and destination, or
  choose a predecessor and required state in Waits for. Tap a line to select it,
  then use Remove connection. On phones the inspector sits below the canvas.
  Fit measures the space remaining after the sheet opens.
- A monitor watches nodes over dotted lines. It never participates in a join.
  A repair return belongs in a bounded loop with an exhaustion path. An ordinary
  edge cannot introduce a cycle. Review is a single role with ordered scenarios.
  A ticket writer keeps its original session through review and change requests,
  including those after publication. Done is the settlement boundary. Never
  draw a shorter session lane around an intermediate group of steps.
- A request in the responsible person's private conversation opens the pinned
  revision, even after another revision has been published. Close run returns
  to the editable draft. A child workflow has a manual entry and a published
  revision in the same team. Its approvals use a path within the parent run.
- The Security Audit starter asks a read-only question about projected ticket
  fields. The hosted classifier has no ticket, repository or session tools.
  A workflow that needs a repository review can use a T3 role instead.
- Signed alerts, repository events and UTC schedules go through the same
  bindings as ticket events. The installation grant identifies the responsible
  person. A missing or revoked grant cannot authorize execution. Repeated
  error reports share an issue key unless regression detection includes
  a different release SHA. Schedule ticks coalesce after downtime.
- V2 uses explicit Save and Publish. The following autosave rule applies to v1.
- **A saved workflow has no Save.** It saves itself shortly after each change
  (never mid-drag), and the header's line says where that stands. A new one is
  held as a local draft until **Create workflow**, the header's one button for
  it. A save refused as stale is answered in place with Keep mine or Take
  theirs.

## Installed mobile apps

Both designers use the proposed `NessieWorkflowCanvas` in `packages/mobile-ui`.
The installed app draws the graph and tracks the viewport and in-progress gesture.
Only final moves and connections reach the editor, which checks step identity, permissions
and graph constraints. A tap opens the step settings sheet. A tap on an output opens a
destination picker. The list below the canvas and the outgoing actions in the settings
sheet offer the same choices without aiming at a small connector.

The signed-in controller owns the graph, validation, version conflict choices and test runs.
A team change retires the controller. Creating a sequential template replaces the draft
address while retaining a test run already in progress. Ticket readers receive a read-only
diagram of the returned plan without management actions or a request for the context preview.

## The canvas moves, the steps do not

- A step's `x` and `y` are **world coordinates**, saved with the step
  (`workflowDesigner.position`) and never changed by looking around. One
  **viewport** (`admin/src/lib/workflow-designer/viewport.ts`) maps the world
  onto the screen: `screen = world × zoom + offset`. Every rule below is a pure
  function in that file; the hook that listens to the wheel, the pointer and
  the keyboard (`pages/workflow-designer/useWorkflowViewport.ts`) only decides
  which one to call. The canvas was a fixed box before this — a step dragged
  past its edge was clamped, and a workflow wider than the window could not be
  reached at all.
- **Zoom is bounded**: `MIN_ZOOM` is 0.2 and `MAX_ZOOM` is 2. Below one fifth
  a step is a sliver and its name is gone; above twice, three steps no longer
  fit a laptop window abreast. Every path to a zoom — wheel, pinch, keys, the
  cluster, fit — goes through `clampZoom`, so no gesture reaches past either
  end.
- **Moving around**, on every layout:
  - the wheel pans; Shift + wheel pans sideways where the device gives no
    horizontal delta of its own;
  - Ctrl (or ⌘) + wheel **zooms around the pointer**: the world point under
    the pointer stays under it (`zoomViewportAt`). A trackpad pinch arrives in
    Chromium as exactly this and in Safari as gesture events, and both are
    handled; one mouse-wheel notch is one zoom step (`ZOOM_STEP`, ×1.25);
  - what a **press** does is decided by the **tool** at the top of the palette:
    the **arrow** (Select, `V`, the default) leaves a press on a step to the
    step — it selects and drags it — and a press on the background moves
    nothing; the **hand** (Move around, `H`) pans from anywhere, step or
    background, and grabs no step. Space held is the hand for as long as it is
    held, and the middle button always pans. A press that never moved more
    than three pixels is a **click**, and a click on the background clears the
    selection with either tool. A finger on the background pans in either
    tool, since a phone has no wheel; a finger on a step is the step's under
    the arrow and the canvas's under the hand;
  - **two fingers** on the background pinch: the distance between them scales
    the zoom around their midpoint and their midpoint's movement pans;
  - with the canvas focused, `+`/`=` and `-` zoom one step around the centre,
    `0` returns to 1:1 around the centre, `1` fits.
- The wheel listener is attached **natively** with `passive: false`. React
  registers `onWheel` as passive, so a `preventDefault` there could not stop
  the page itself zooming; the desktop shell's own ctrl-wheel guard
  (`lib/disable-zoom.ts`) runs after it on the window and is harmless.
- **Fit** (`fitViewport`) is the largest zoom at which every step is inside
  the canvas with `FIT_PADDING` (48 px) around it, centred — **never above
  1:1**, so a workflow of two steps is not blown up to fill a wide screen, and
  never below the floor. The first time steps appear on a canvas — a loaded
  workflow, a restored draft — the canvas fits them once. A canvas that opens
  empty stays at 1:1 so the first step lands at a natural size.
- **The zoom cluster** sits in the canvas's bottom-left corner: zoom out, the
  level (which, pressed, returns to 100%), zoom in, and fit. It is the one
  visible doorway to what the wheel and the keyboard do, so it is small and
  never over the steps. Its buttons are 32 px under a cursor and 44 px under a
  finger (`.workflow-canvas-control` in `styles.css`, `(pointer: coarse)`).
- The dot grid is the **floor**: its pitch is `CANVAS_GRID_SIZE × zoom` and
  its origin is the viewport offset, so panning and zooming read as the floor
  moving under fixed steps. Connections, steps and the connection-remove
  button live in the world layer and scale with it; the remove button is
  counter-scaled so it stays the same size on screen.
- **Dragging a step** divides the pointer's movement by the zoom, so a step
  follows the pointer exactly at every zoom. A connection being drawn follows
  the pointer's world position the same way.
- **A new step lands in the middle of the view** (`insertionPoint`), its own
  size taken off so it is centred, stepped by `CANVAS_NODE_INSERT_OFFSET` on
  successive additions so two never stack exactly.

## A saved sequence is drawn as the chain it is

- A step saved **without a canvas position** — a sequence the Personal
  Assistant wrote, or a step added by hand — is placed **one column to the
  right of the step before it**, on the same row (`CANVAS_NODE_GAP_X`); a
  trigger without one sits one column **left of the first step it starts**, a
  second trigger aimed at the same step under the first. Loaded sequences
  therefore read left to right instead of piling up in one spot, and the
  canvas fits them into view.
- The runner executes the saved sequence, so where the author never drew an
  edge the canvas **draws that sequence**: each step that nothing leaves is
  joined to the next step that nothing enters. An agent-authored workflow
  opens as the chain it is, and re-saving it keeps its order; a step the
  author did connect keeps its edge and gets no implicit one. This is the
  truthfulness rule of W11 read the other way: the canvas draws exactly what
  executes, and nothing it draws fails to execute.
- A workflow with a **classifier** is a tree, not a chain, and none of its
  connections is implied: every one is read from the steps' own `branch`, and
  one with no saved positions is laid out as that tree, an outcome to a row.
  See [the workflow classifier standard](workflow-classifier.md).

## A step

- A step is a compact card (`CANVAS_NODE_WIDTH` × `CANVAS_NODE_HEIGHT`,
  208 × 56): its **kind's icon in its kind's colour** on a tinted tile, its
  **name**, and **one line of detail only when it says something the name
  does not** — an agent's role, a tool that is restricted, or the step's
  status in the last test run. The kind is said by the icon and its colour;
  there is no second badge for it. A sentence that would be the same on every
  step ("Drag to position…") is said nowhere on the canvas; the empty canvas
  says once how to move around.
- Kinds and colours are `nodeThemes` in `lib/workflow-designer/constants.ts`:
  a trigger is `--warning`, a tool `--info`, a transform `--success`, a
  classifier `--thinking`, an agent `--accent`, each a semantic token mixed
  onto the canvas's light `--surface-inverse` so it reads in every theme. The
  icons are the library's own marks (`zap`, `tools`, `arrowRightLeft`,
  `listTree`, `bot`), never a second drawing.
- A **classifier** is the one card that is not one size. Under its name it
  lists its paths out, a connector and a "+" to each, and names the outcomes
  that stop; `getNodeHeight` in `lib/workflow-designer/geometry.ts` is its
  height, and everything that measures a step — the bounds the view fits, the
  pan that keeps a step in sight — asks there rather than assuming 56.
- A **trigger** has a rounded leading edge and no input handle, because
  nothing runs before it. Every other step has an **input** on its left edge
  (a short bar) and every step an **output** on its right edge (a circle,
  filled when something leaves it). Handles have a 24 px target under a
  cursor and 32 px under a finger (`.workflow-node-handle`).
- **Selection** is a two-pixel outline in the step's own colour. Hovering or
  selecting a step shows its one action, **Remove**, in a small bar above it.
- Connections are drawn in `--border-strong`, lifting to `--accent` under the
  pointer, where a round Remove button appears at the midpoint. Colour is not
  spent on connections: the steps carry it.

## Step settings

- A step's settings open when the step is **selected**, beside the canvas in a
  336 px column (the designer draws on the `split` layout only, see above).
  Nothing is selected when a workflow opens; a settings panel for a step
  nobody chose is clutter, and a canvas with nothing selected is full width.
- The panel is one flat column with dividers: the kind and its detail, the
  **Name**, the source (which agent, tool or trigger kind), the fields its
  kind needs (`WorkflowNodeConfigFields.tsx`), the transform's sample picker,
  the last test run, the earlier outputs it can use, **Advanced JSON** under a
  fold, and **Remove step** at the foot. Nothing in it is a box inside the
  panel ([design system](design-system.md) → "no nesting").
- The panel sits on the designer's **light whiteboard surface**
  (`--surface-inverse`, `--ink`, `--muted`, `--line`), which stays light in
  dark themes by design, so its labels and controls take that surface's own
  tokens and not the app's (`--tx3`, `--panel`), which a dark theme would turn
  illegible on it. `WorkflowSamplePicker` already does the same.
- Closing the panel clears the selection.

## Adding and removing a step

- A step is added **where the work is**, never from the header. There is one
  menu — the shared `ContextMenu`, with the kinds of step as its first level
  and that kind's steps as its second (`step-menu-items.ts`:
  `buildStepMenuItems`, `buildStepGroupItems`) — and three doorways to it:
  - **the palette** on the canvas's left edge (`WorkflowStepPalette.tsx`):
    first the two pointer tools, the arrow and the hand (above), then a tile
    per kind — Triggers, Tools, Transform, Classifier, Agents — in the colour
    its steps wear, with its name under it. Pressing a kind opens a flyout of that
    kind's steps beside it, and the chosen step lands in the middle of the
    view, selected. It is the persistent, labelled doorway a first-time person
    sees; the empty canvas's words point at it;
  - **a right-click or long press on the background**: the menu at the
    pointer, first the kinds, then the steps; the chosen step lands at the
    pointer. A right-click or long press **on a step** opens the step's own
    actions instead — Open step settings, Remove step;
  - **the "+" on a step's open output** (`data-workflow-node-add`): the same
    menu without Triggers, since nothing runs before one; the chosen step is
    placed one column after the step and connected to it. It stays the same
    size at every zoom.
  Every tool row says what the tool does (`ToolDescriptor.description`), and
  an agent row its role. **New agent** is the one doorway out and comes back
  with a return address. The submenu is a drill-in, not a fly-out, so the
  same list reads the same way in the bottom sheet a phone shows; ArrowRight
  opens a kind and ArrowLeft or Back returns. This replaced a second header
  bar of four menus whose "New trigger" and "New tool" rows did nothing, and
  a header "Add step" menu that opened nowhere near where the step went.
- **Remove** asks first — the canvas has no undo and autosave would persist
  the loss within a second — through `ConfirmDialog`, from the step's hover
  bar, the panel's foot, or Delete/Backspace while a step is selected and no
  field has focus. Removing takes every connection into or out of the step
  with it; the steps on either side are then unconnected, and the header's
  structure error says so until they are joined again or the shape is
  otherwise valid (W11).

## Browser coverage

The Site Agent exposes current-page graph gestures through the same canvas and
interaction owner. Its inspection omits private objects, its connection action
uses the existing validity rules, and step removal and addition retain the
ordinary confirmation and menu. The [semantic canvas journey](../testing/site-agent-canvases.md)
also verifies horizontal SVG connections and classifier-port ownership. A layout
that does not render the designer registers no workflow capability.

`pnpm --filter @nessie/admin test:e2e:workflow-designer` runs the pure fixture
suite (`admin/e2e/workflow-designer/`, `NESSIE_WORKFLOW_DESIGNER_E2E_FIXTURE`
for a preview build) over the real page and a stubbed API, at 1280, 768 and
390 px — the last of which must draw no designer at all, only the sentence and
Back.
It pins what a settled screenshot cannot show: a saved workflow opening fitted
with every step on screen, an agent-written sequence opening as a chain with
its trigger first, the wheel panning and Shift + wheel panning sideways, Ctrl +
wheel zooming around the pointer and stopping at 200% and 20%, two fingers
pinching, the arrow leaving a background drag alone and the hand panning from
the background and from a step without grabbing it, `V`, `H` and Space held,
the keyboard's `-`, `0` and `1`, each control of the cluster, 44 px controls under
a finger, a step dragged at 51% moving the pointer's distance divided by the
zoom and that position being what autosave writes, a click or a tap opening
the settings beside the canvas, a phone drawing the same canvas, a step added from
the palette landing in the middle of the view, from a right-click landing at
the pointer, and from a step's "+" landing one column after it and connected
with no trigger offered, a step's own menu on right-click, and Delete asking
first, then removing the step with its connection and autosaving the shorter
chain. `?scenario=preview` draws the chat's compact card and opened
diagram over the same renderer. The unit tests are
`admin/test/workflow-viewport.test.ts` (the viewport's arithmetic) and
`admin/test/workflow-designer-structure.test.ts` (parsing, layout and the
chain rule).

### Active session supervision

A top-level `monitor_progress` observer watches a running T3 writer outside
the DAG. It cannot supply readiness, launch work, send instructions, approve a
change or merge a pull request. When several observers watch the same writer,
the shortest applicable interval wins, with a minimum of 15 minutes.

The worker tracks the current turn's position and last activity. After a full
quiet interval it checks one bounded forward page for in-place changes. The
configured position remains a lower bound. No activity text goes to a model.
An unchanged turn produces one alert until activity resumes. Partial reads,
questions, snoozes, waits and background tasks interrupt the quiet interval.
The coordinator checks for legitimate long-running work before intervening.

## Recovery and permissions

The selected team and ticket entitlement control reads of a ticket plan, blockers
and evidence. Only managers may change a plan. The designer keeps pan and zoom
available on a read-only plan. Dashed arrows show bounded returns and dotted
lines show observers. Neither kind counts as a dependency.

A failed validation or read retains a step error and supports Retry. Denied
authority pauses the run until the original person restores access and resumes.
A lost commit reply requires reconciliation. Resume checks the same operation
and its durable receipt before continuing. Cancel stops the workflow without
claiming to undo a committed action. A missing notification destination fails
the step and marks the installation for repair.

Waiting edges recheck merged, deployed and approved evidence. Each unit gets
its own current context. A ticket-wide decision requires agreement across the
units. Staging guards remember deployment identity even on approval steps.
