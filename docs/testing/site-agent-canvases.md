# Site Agent canvas gestures

The workflow designer, dashboard grid and project Kanban board register semantic
WebMCP capabilities through their existing UI owners. Their ordinary routes and
in-context entry points remain the capability homes. The Site Agent's current-page
index discovers these registrations without requiring the experimental native
browser API.

| Surface | Inspection | Actions and existing owner |
| --- | --- | --- |
| Workflow designer | Visible steps, classifier output ports and painted connections | Select and move through `useWorkflowCanvasInteractions`; connect through its shared graph validation; remove a connection through its ordinary canvas action; step removal opens the existing confirmation; Add opens the existing step menu |
| Dashboard | Visible widget references, current grid positions and size limits | Move and resize through `DashboardGrid`, its existing vertical compactor and exactly one layout commit/change callback |
| Kanban | Visible columns, ticket cards and epic groups | Reorder, group, detach and move through the same final drop operation as pointer/keyboard dragging, with fresh managed-column admission and the existing task facade mutations |

Inspections return temporary opaque references. Names, record IDs and labels do
not enter generic tool names or schemas. A canvas keeps at most 400 references
in memory. An item observed on the same active page may be used after ordinary
scrolling; the source and destination need not fit on a phone simultaneously.
The UI owner and entity must still exist, and private/hidden content remains
excluded. Entity/layout/column changes, mutations, read-only changes and owner
unmounts retire references. Navigation and selected-team retirement retain the
SDK's current-page fences. Guessed IDs and a classifier port belonging to another
node are refused.

Read-only dashboards and boards advertise inspection without mutation tools.
A phone layout that does not render the workflow designer advertises no workflow
capabilities. A dispatched callback does not prove a committed business effect;
the assistant must inspect the resulting visible state. Confirmation and menu
choices use fresh observed SDK control references and `page_click` against their
ordinary rendered overlays. The fixture uses the same foremost-overlay root
selection as the protected frame, then verifies the resulting graph.

Run the local headless journey from the source worktree:

```powershell
$env:SITE_AGENT_CANVAS_EVIDENCE_DIR = 'C:\path\outside-worktree\canvas-evidence'
$env:CHROMIUM_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
pnpm.cmd --filter @nessie/admin test:e2e:site-agent-canvases
```

The worktree's resolved admin port must be free. The runner starts its own Vite
source server, refuses to adopt another checkout's server and stops its process
tree in `finally`. It drives the real workflow page, graph renderer/gesture owner,
dashboard grid and Kanban board at 1280 and 390 px. Upstream API answers and
persistence callbacks are controlled fixtures. There is no live UOA billing,
privacy-model classification or production-write proof in this journey.

The durable cases cover moves/resizing and constraints, actual layout commit
callbacks, same-column order, grouping/detaching, a phone move between paged
columns, managed-board refusal, read-only capability removal, private descendants,
stale/guessed references, horizontal SVG connection removal, graph reconnection,
the ordinary step-removal confirmation and Add menu, and classifier port ownership.
Screenshots and finite receipts are written outside the worktree. This UI suite
is manual/local only and never runs in GitHub Actions.
Failure receipts identify the exact stage and viewport, completed cases and
bounded rendered path/widget geometry. Dashboard screenshots wait for layout
transitions and assert that the settled widgets do not overlap. The horizontal
connection case aligns the actual rendered port coordinates through the ordinary
move owner before testing a painted zero-height SVG path.
Clipping uses the registered root's document client geometry, including when the
component lives in an iframe; it does not create a separate responsive-layout store.
