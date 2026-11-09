# Computers menu and monitor

The fleet and individual monitors now reuse the [three-layout dashboard](computer-dashboard.md).

On-demand collection and the real-host, signed-relay browser journey follow
[computer monitoring](../executor-protocol/computer-monitoring.md).

Run `pnpm --filter @nessie/admin test:e2e:dev` locally and headless, with
a free worktree port pair. This fixture uses mock API responses and needs no
database. It covers desktop (1280) and phone (390) menu states, individual
computer readings, offline/unavailable/missing computers, session watching,
computer switching and independent menu folds. Sample readings live only in
`admin/e2e/dev/monitors.ts`; they do not ship as live telemetry.
Run the admin Turbo typecheck, translation lint and navigation-surface lint
for route or monitor changes. No native component changes in this flow.

The monitor route is also admitted in the shared Site Agent procedure-template
registry. Run `test:site-agents` through Turbo for `@nessie/admin` after route
changes so route totality and current-page identity stay aligned.

Computer presence and saved navigation have a focused local headless journey:
`pnpm --filter @nessie/admin test:e2e:computer-cache`. It uses the same Dev
fixture, cache engine and projection policy at 1280 and 390 pixels. It opens
online/offline monitors from the menu, checks their status dots, holds the
inventory response across reloads, then reconciles additions, removals, renames,
status changes and an empty list. A transient failure preserves saved rows;
another team restores none. No real account or computer is modified.

Run `test:menu-loading` through Turbo for `@nessie/admin` with `DATABASE_URL`
exported. Saved-read tests cover indefinite computer retention, priority within
the bounded snapshot, exclusion of permissions/readings, successful replacement,
and canonical 401/403/404 retirement. Other navigation reads retain their normal
expiry. Status text stays alongside the coloured marks; no new copy is added.
