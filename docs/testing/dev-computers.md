# Computers menu and monitor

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
