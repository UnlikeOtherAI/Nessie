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

## Computer data and conversation gates

On-demand statistics: `test:computer-data` and local `@nessie/admin test:e2e:monitor-demand`;
[setup and assertions](../executor-protocol/computer-monitoring.md).

For executor monitoring, local Claude/Codex quotas, recent saved history, inventory
paging, owner input and encrypted conversation relay, export an isolated migrated
DATABASE_URL and run pnpm exec turbo run test:computer-data
--filter=@nessie/executor --filter=@nessie/executor-manage --filter=@nessie/api --concurrency=2.
The gate covers actual OS sampling, provider response projection, bounded native
transcripts, independent observation, signed transport, selected-team access,
owner-only accounts/input, encrypted storage, expiry and revocation.

Run pnpm --filter @nessie/admin test:e2e:dev locally and headlessly on this worktree's
ports. It exercises computer selection, desktop/390 px conversation layouts, Send,
Queue, channel Push, Interrupt, shared read-only and offline controls. It
also covers partial lists, the empty-home connect doorway, restoring refused
input and preserving submitted text beside uncertain delivery results. Losing a
response after dispatch shows an inline error; Retry preserves the request ID.
Fixture data
exists only under admin/e2e/dev. Native package/inference verification is separate;
read-only CLI probes do not prove installed custody or successful provider inference.

The executor's test:conversation-control gate exercises the actual bridge/host
process flow with a scripted provider. Invoke it through Turbo (public checkout:
//#test:conversation-control with scripts/turbo.public.json). Source Windows
launches can be rejected by installed custody; do not bypass that refusal or
claim installed inference from the read-only probes.

