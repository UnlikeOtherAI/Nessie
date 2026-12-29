# The workflow designer

Canvas standard: `/admin/automations/workflows/designer` (`admin/src/pages/WorkflowDesignerPage.tsx`, `admin/src/components/features/workflow-designer/`).

## Where the designer is

- Open from Dev Work/Agents; Dev ticket opens Ticket dependencies. v2 shares sequential canvas: Team and decisions edits definition, Ticket dependencies edits plan; both save shared contract incl. optional world coordinates.
- Ticket dependencies: Work units switches canvas to repo branches; Waits for sets predecessor+release state. Unit coords keyed by logical ID; run start remaps units, edges, coords together.
- Staging waits check branches independently; changed deployment ID reopens dependent decisions even w/ unchanged head SHA. Pending run shows question/hold reason; responsible person alone approves hold; resume leaves it in place.
- All widths draw graph. Touch starts in Move mode. Tap card/step picker→select; pick output+destination (or predecessor+state in Waits for); tap line→Remove connection. Phone: inspector below canvas; Fit measures space after sheet opens.
- Web connector buttons support pointer, Enter, Space and assistive activation. The selected output (including a particular classifier outcome) is outlined and pressed. Choose a destination input, or cancel with Escape or the same output. Sequential workflows also allow starting at the input. A drag checks the release point. Pointer cancellation and window blur discard an unfinished drag without connecting. Both interaction paths use the same graph validation.
- Monitor watches via dotted lines (never joins). Repair return = bounded loop w/ exhaustion path; ordinary edges forbid cycles. Review = 1 role w/ ordered scenarios. Ticket writer keeps original session through review+change requests (incl. post-publish); Done = settlement boundary (no shorter intermediate lane).
- A private-conversation request opens its pinned revision even after a newer publish. Wait for capabilities and all linked plan, run and definition reads before mounting the editor. On failure Retry repeats the reads. Close run returns to the editable draft and clears the browser's `run` parameter with a history replacement. Child workflows need manual entry and a published revision in the same team. Approvals route via the parent run.
- V2 approval and hold decisions require a waiting run and a waiting step. A pause or cancellation preserves the step cursor for history. Web, iOS and Android use the status and version returned by the control command before refreshing the run, so a failed refresh cannot bring back a decision for the previous version.
- Security Audit starter: read-only question on projected ticket fields; hosted classifier lacks ticket/repo/session tools (use T3 role for repo review).
- Signed alerts, repo events, UTC schedules share ticket-event bindings. Installation grant names responsible person (missing/revoked cannot authorize). Repeated errors share issue key unless regression check adds different release SHA. Schedule ticks coalesce after downtime.
- V1 **Test run** (web+native) starts `…/workflow-installations/:id/run` with `useSavedGraph` (workflow admins only): the run takes the graph just saved; the installation keeps its pinned graph for triggers and ordinary starts. A retry repeats the retried run's graph snapshot.
- V2: explicit Save+Publish. V1: no Save; autosaves after change (never mid-drag), status in header; new = local draft until **Create workflow**; stale save→Keep mine / Take theirs.
- V2 Publish takes a saved definition ID and version. A name, diagram or Advanced JSON edit must be saved or undone before publishing. A publication receipt or the revision list prevents resubmitting that version. Publishing does not install or start a run.
- Leaving a saved sequential workflow flushes a pending edit through the shared autosave queue. While a write is pending, compare further edits with the value being sent. Returning to the original value is itself a change. Send it with the new version after the first save succeeds. Reopen from the latest acknowledged version in the selected team.
- After an uncertain update, Retry repeats the versioned save of the displayed graph without installing or running it. A conflicting version still requires Keep mine or Take theirs. Validation, creation and test run failures have their own controls. On iOS and Android, detach the completed debounce timer before settling so the writer cannot cancel itself.
- On web, the failed graph and name keep their error until another save attempt. Returning to the saved version hides the error. Restoring the failed edit shows the same explanation and Retry again without sending another update.
- On web, a new sequential workflow uses the shared draft buffer under its existing team and person key. Back and page hide flush the name, steps and connections. Opening the draft leaves it in storage until creation succeeds or the canvas returns to its empty default.
- If Create finishes after Back, cache the accepted template without navigating. Clear the local draft only if it still matches the submitted name, steps and connections. Later edits remain available in New workflow.
- A saved sequential workflow opens its canvas only after the requested template has loaded. A failed first read, a different template ID or loss of access shows Back and Retry. Retrying only reads that workflow. A transient refresh failure leaves a loaded canvas intact.

## Installed mobile apps

- Proposed `NessieWorkflowCanvas` (`packages/mobile-ui`): native draws graph & tracks viewport/gesture; only final moves/connections reach editor (validates identity, perms, constraints). Tap step→settings sheet; tap output→destination picker; list below canvas+outgoing actions match.
- Signed-in controller owns graph/validation/conflicts/test runs; team change retires it. Creating sequential template replaces draft address, keeps active test run. Ticket readers get read-only diagram (no management actions or context preview req).

## The canvas moves, the steps do not

- `x`/`y` = world coords on `workflowDesigner.position`. Pure math: `admin/src/lib/workflow-designer/viewport.ts` (`screen = world * zoom + offset`); listener hook: `pages/workflow-designer/useWorkflowViewport.ts`.
- Zoom: `MIN_ZOOM=0.2`, `MAX_ZOOM=2`, `ZOOM_STEP=×1.25` via `clampZoom`.
- Wheel pans; Shift+wheel pans sideways; Ctrl/⌘+wheel zooms at pointer (`zoomViewportAt`; Chromium pinch + Safari gesture events). Native wheel listener `passive: false` (desktop `lib/disable-zoom.ts` harmless after).
- Palette tools: Select (`V`, default: drags step, bg noop), Move (`H`: pans anywhere). Space held = hand; middle btn always pans. Press <=3 px = click (bg click clears selection). Touch: bg finger pans either tool; step finger follows tool; 2-finger bg pinch zooms at midpoint + pans. Keys (focused): `+`/`=`/`-` zoom 1 step at centre, `0`=1:1, `1`=fit.
- `fitViewport`: max zoom fitting all steps+`FIT_PADDING` (48 px), centred, clamped `[MIN_ZOOM, 1]` (fits once on first steps; empty opens 1:1).
- Zoom cluster (bottom-left): out, level (click→100%), in, fit. `.workflow-canvas-control` (`styles.css`): 32 px pointer / 44 px `(pointer: coarse)`.
- Dot grid: pitch `CANVAS_GRID_SIZE × zoom`, origin = offset. World layer holds connections/steps/counter-scaled remove btn. Drags divide pointer delta by zoom. New step (`insertionPoint`): view centre minus size, stepped by `CANVAS_NODE_INSERT_OFFSET`.

## A saved sequence is drawn as the chain it is

- Unpositioned steps: 1 col right of prior (`CANVAS_NODE_GAP_X`), same row; unpositioned trigger: 1 col left of first target (2nd stacked below).
- Implied edges (W11): step w/ nothing leaving joins next w/ nothing entering (explicit edges override).
- Classifier workflows = trees (no implied edges; read from `branch`; unpositioned = 1 outcome/row; see [workflow classifier](workflow-classifier.md)).

## A step

- Card: `CANVAS_NODE_WIDTH × CANVAS_NODE_HEIGHT` (208×56): tinted kind icon+colour, name, optional 1 detail line (agent role, restricted tool, last test status); no duplicate kind badge or per-step drag hint (empty canvas explains movement once).
- `nodeThemes` (`lib/workflow-designer/constants.ts`) mixed onto light `--surface-inverse`: trigger `--warning`/`zap`, tool `--info`/`tools`, transform `--success`/`arrowRightLeft`, classifier `--thinking`/`listTree`, agent `--accent`/`bot`.
- Classifier height: `getNodeHeight` (`lib/workflow-designer/geometry.ts`; lists outputs w/ connector+`+` and stop outcomes; all fit/pan checks use it).
- Trigger: rounded leading edge, no input handle. Others: left input bar. All: right output circle (filled when connected). `.workflow-node-handle`: 24 px pointer / 32 px touch.
- Selection: 2 px step-colour outline; hover/selected bar above: Remove. Connections: `--border-strong`, hover `--accent` + midpoint Remove btn.

## Step settings

- On the web, the name of an editable step is a button. Enter, Space and direct assistive activation open its settings. With a pointer, the name remains part of the card for dragging or panning. Read-only previews have no settings buttons.
- In a version 2 gate, the condition, corresponding outcome and remove action use the same one-based number. Removing a condition preserves the order of the remaining pairs. Web keyboard focus returns to the add button so it cannot stay on another remove action.
- 336 px flat column beside canvas (`split` layout only) when step selected (none selected on open; close clears).
- No nested boxes ([design system](design-system.md)): kind/detail, **Name**, source, `WorkflowNodeConfigFields.tsx`, transform sample picker, last test run, earlier outputs, folded **Advanced JSON**, foot **Remove step**.
- Transform samples store the redacted output itself per step ID. Web, iOS and Android rebuild `steps.<id>.output` from upstream steps on this path. An exact output binding in Source narrows both the preview and inserted paths to that value. Hide the picker for inputs the samples cannot resolve. Clearing Source restores the default context on save.
- Light whiteboard tokens (`--surface-inverse`, `--ink`, `--muted`, `--line`), never dark app tokens (`--tx3`, `--panel`); matches `WorkflowSamplePicker`.

## Adding and removing a step

- Canvas-only (never header). Shared `ContextMenu` (`step-menu-items.ts`: `buildStepMenuItems`, `buildStepGroupItems`), 2-level drill-in (kinds→steps; phone sheet; ArrowRight opens, ArrowLeft/Back returns). Doorways:
  1. Left palette (`WorkflowStepPalette.tsx`): `V`/`H`, then Triggers/Tools/Transform/Classifier/Agents→flyout→insert centred selected.
  2. Bg right-click/long press→insert at pointer. (On step→Open step settings, Remove step.)
  3. Step open output `+` (`data-workflow-node-add`): omits Triggers; inserts 1 col right connected; constant screen size.
- Each choice shows its name once. Tool rows show `ToolDescriptor.description` and agent rows show the role when it differs from the name. **New agent** keeps the return address.
- **Remove** (hover bar, panel foot, Delete/Backspace when step selected & no field focused): `ConfirmDialog` (no undo; autosave persists). Strips incident edges; W11 header error flags disconnected shape.

## Browser coverage

- Site Agent exposes current-page graph gestures via same canvas/owner (omits private objects; keeps validity/confirm/menu). See [semantic canvas journey](../testing/site-agent-canvases.md) (horizontal SVG connections, classifier-port ownership); layouts w/o designer register no capability.
- `pnpm --filter @nessie/admin test:e2e:workflow-designer` (`admin/e2e/workflow-designer/`, `NESSIE_WORKFLOW_DESIGNER_E2E_FIXTURE`): 1280/768/390 px (covers fit, chain, wheel/Shift/Ctrl 20–200%, 2-finger pinch, `V`/`H`/Space/`-`/`0`/`1`, cluster, 44 px touch, drag at 51%+autosave, settings, palette/bg/`+` w/o triggers/step menu, Delete confirm+autosave; note source specifies both 390 px sentence+Back only and phone drawing same canvas). `?scenario=preview`: chat compact card+diagram.
- Unit: `admin/test/workflow-viewport.test.ts`, `admin/test/workflow-designer-structure.test.ts`.

### Active session supervision

- Top-level `monitor_progress` watches running T3 writer outside DAG; cannot supply readiness, launch, instruct, approve, or merge PR. Multi-observer: shortest interval wins (min 15 min).
- Tracks turn position+last activity; after quiet interval checks 1 bounded forward page for in-place changes (configured pos = lower bound; no activity text to model). Unchanged turn = 1 alert until activity resumes; partial reads, questions, snoozes, waits, background tasks interrupt quiet interval. Coordinator checks legitimate long-running work first.

## Recovery and permissions

The Admin frame hides the header eyebrow. A version conflict therefore belongs in an alert below the title, with **Take theirs** and **Keep mine** together at every width. Take theirs applies the name, graph and version from the same successful refetch before dismissing the alert. The next edit uses that version for `If-Match`. Only an explicit Keep mine sends an unconditional update.

- Selected team+ticket entitlement gate plan/blockers/evidence reads; managers only edit plan; read-only keeps pan/zoom. Dashed = bounded returns, dotted = observers (neither is dependency).
- Failed validation/read retains step error+Retry. Denied authority pauses until original person restores+resumes. Lost commit reply→reconcile same op+durable receipt on resume. Cancel stops without claiming undo of committed action. Missing notification destination fails step+marks install for repair.
- Waiting edges recheck merged/deployed/approved evidence; each unit gets own current context; ticket-wide decision requires cross-unit agreement; staging guards remember deployment identity even on approval steps.
