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

- The visual designer **needs a wide screen**: it exists on the two-column
  (`split`) navigation layout only. The one answer is
  `useWorkflowDesignerAvailable()`
  (`components/features/workflow-designer/designer-availability.ts`), and
  **every doorway reads it**: Automations' New workflow, a workflow's Open in
  designer, the list's empty line (which says to build one on a tablet or a
  computer instead of "in the designer") and a chat card's Open in Admin. On a
  phone none of them is drawn. A doorway that decides this for itself is the
  fork Rule zero forbids.
- The designer's **own address** on a phone — a deep link, a bookmark — draws
  no canvas: a header with Back and one sentence saying the designer needs a
  larger screen and to open the workflow on a tablet or a computer
  (`workflow-designer-unavailable`). It never half-renders; a canvas that
  cannot be panned with a thumb while a sheet covers it is not a smaller
  designer, it is a broken one.
- A tablet (`split`, 768 px and up) is the smallest screen that draws it,
  with the settings beside the canvas and the palette's flyouts and the step
  menu as bottom sheets under a finger.
- **A saved workflow has no Save.** It saves itself shortly after each change
  (never mid-drag), and the header's line says where that stands. A new one is
  held as a local draft until **Create workflow**, the header's one button for
  it. A save refused as stale is answered in place with Keep mine or Take
  theirs.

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
- **Zoom is bounded**: `MIN_ZOOM` is 0.4 and `MAX_ZOOM` is 2. Below two fifths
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

`pnpm --filter @nessie/admin test:e2e:workflow-designer` runs the pure fixture
suite (`admin/e2e/workflow-designer/`, `NESSIE_WORKFLOW_DESIGNER_E2E_FIXTURE`
for a preview build) over the real page and a stubbed API, at 1280, 768 and
390 px — the last of which must draw no designer at all, only the sentence and
Back.
It pins what a settled screenshot cannot show: a saved workflow opening fitted
with every step on screen, an agent-written sequence opening as a chain with
its trigger first, the wheel panning and Shift + wheel panning sideways, Ctrl +
wheel zooming around the pointer and stopping at 200% and 40%, two fingers
pinching, the arrow leaving a background drag alone and the hand panning from
the background and from a step without grabbing it, `V`, `H` and Space held,
the keyboard's `-`, `0` and `1`, each control of the cluster, 44 px controls under
a finger, a step dragged at 51% moving the pointer's distance divided by the
zoom and that position being what autosave writes, a click or a tap opening
the settings beside the canvas, a phone's address drawing no canvas, a step added from
the palette landing in the middle of the view, from a right-click landing at
the pointer, and from a step's "+" landing one column after it and connected
with no trigger offered, a step's own menu on right-click, and Delete asking
first, then removing the step with its connection and autosaving the shorter
chain. `?scenario=preview` draws the chat's compact card and opened
diagram over the same renderer. The unit tests are
`admin/test/workflow-viewport.test.ts` (the viewport's arithmetic) and
`admin/test/workflow-designer-structure.test.ts` (parsing, layout and the
chain rule).

Test run looks up installations for the template just saved, using the existing
server filter and bounded continuation before deciding that an installation
is missing. A failed or incomplete inventory never creates another copy.
Channel Automations reads only its current installation page; current template
names join that entitled read rather than requiring the full authoring catalogue.
The installation record schema is shared by API and clients in
`packages/schemas/src/workflow-installation.ts`.

That page also projects only the latest run's status and creation time, using
the shared run-status vocabulary. One PostgreSQL statement looks up the newest
`createdAt DESC, id DESC` row for each displayed installation, after the page's
sentinel is removed. Inputs, outputs and history remain at the owning run surface.
The server enables this projection only when the installation-list actor and
scope also satisfy its canonical history-read policy. Legacy non-admin
agent/service metadata reads omit it. An absent summary is unknown, including
older servers; `null` means the entitled read found no run. The panel never
mounts a per-row history reader to fill an omitted summary.
The list intersects its visible-channel audience with the same installing-team
predicate as the history gate. A channel visible in the selected team cannot
expose an installation explicitly owned by another team, even if its channel
reference is inconsistent with that owner.

Installation lists have a nested `workflowKeys.installationLists` prefix inside
the existing installation query family. Run now refreshes that list prefix and
its exact installation history. An observed status change in the owning
run-detail reader refreshes only the list prefix, without refetching unrelated
histories, triggers or selected records. Existing pause/resume, cancel and retry
retain their broader family invalidation, including selected detail reads.
Both the former row queries and the bounded list inherit the application's
five-minute stale time and disabled window-focus
refetch. There is no new polling or completion event for unobserved background
runs; those retain the existing freshness limit.

Open carries the owning template and installation IDs through Automations'
existing URL selection. An admin explicitly opening a template absent from
the current catalogue page reads that one canonical record, without adding it
to the paged catalogue or changing its count. Members keep the installation's
read-time template label and do not fetch the authoring record.
If the explicit installation is outside its template's current page, one
`installationId` + `workflowTemplateId` lookup on the existing installation
list uses `limit=1`. The shared selector schema validates both identifiers;
the same selected-team/channel entitlement intersects the primary-key and
owning-template predicates with `AND` before count and page reads; an authority
fragment cannot replace an explicit filter or organisation scope. Missing,
revoked or mismatched selections remain missing. The selected record is never appended
to the ordinary list page, so its pager and count retain their meaning.
The template's owning installation column also uses the existing footer to
reach every sibling installation. Its total comes from the admitted server
count; when that count is absent, the existing page-local label describes only
the visible rows. Paging remains URL state and preserves an explicit selected
installation, including one opened outside the visible page.
