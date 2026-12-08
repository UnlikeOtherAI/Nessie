# Dev machines and monitor

The fleet monitor (Dev › Machines › Live load) and individual computer monitors
reuse the [three-layout dashboard](computer-dashboard.md). A computer is reached
from its row in the Machines Capacity table, which also says how many coding
sessions it runs of how many it allows and, for one not answering, says it is
offline instead of showing a reading.

On-demand collection and the real-host, signed-relay browser journey follow
[computer monitoring](../executor-protocol/computer-monitoring.md).

Run `pnpm --filter @nessie/admin test:e2e:dev` locally and headless, with
a free worktree port pair. This fixture uses mock API responses and needs no
database. It covers desktop (1280) and phone (390) menu states, the Machines
table, individual computer readings, offline/unavailable/missing computers,
session watching, computer switching through Machines and independent menu folds.
The fixture answers Dev's ticket and machine reads (`/api/dev/*`) from the mock
values in `admin/e2e/dev/work-data.ts`, through `admin/e2e/dev/work-answers.ts`. Sample readings live only in
`admin/e2e/dev/monitors.ts`; they do not ship as live telemetry.
The `test:e2e:computer-dashboard` journey also holds inventory and monitor reads
on desktop and phone, checks shared animated skeletons against the page layout,
releases the reads and verifies the real content replaces them in Gauges, Bars
and History, including the process table. It checks reduced motion and recovers
from a refused monitor read through Try again. It also checks that
peer pages have no redundant wide-layout Back and phone Back still reaches the
menu, and that Live load has the one address `/dev/machines?view=monitor` on
every width.

Run the admin Turbo typecheck, translation lint and navigation-surface lint
for route or monitor changes. No native component changes in this flow.

The monitor route is also admitted in the shared Site Agent procedure-template
registry. Run `test:site-agents` through Turbo for `@nessie/admin` after route
changes so route totality and current-page identity stay aligned.

Computer presence and saved navigation have a focused local headless journey:
`pnpm --filter @nessie/admin test:e2e:computer-cache`. It uses the same Dev
fixture, cache engine and projection policy at 1280 and 390 pixels. It lists
the computers on Machines › Live load, opens online/offline monitors through
Machines, checks their status dots, holds the inventory response across reloads,
then reconciles additions, removals, renames, status changes and an empty list,
which leaves Machines showing the way to connect a computer. A transient failure preserves saved rows;
another team restores none. No real account or computer is modified.

Run `test:menu-loading` through Turbo for `@nessie/admin` with `DATABASE_URL`
exported. Saved-read tests cover indefinite computer retention, priority within
the bounded snapshot, exclusion of permissions/readings, successful replacement,
and canonical 401/403/404 retirement. Other navigation reads retain their normal
expiry. Status text stays alongside the coloured marks; no new copy is added.
