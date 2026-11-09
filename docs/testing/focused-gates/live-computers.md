# Live Computers and conversations

The three SysMon layouts, account pooling and fleet/individual browser journeys
follow [the computer dashboard guide](../computer-dashboard.md).
The separate Failing CI page uses local headless `test:e2e:failing-ci` for its
menu doorway, app connection states, saved repository selection, limits, sorting,
read-error recovery and evidence; see [GitHub CI](../github-ci.md).
Its API and preference gate is `test:github-ci` on admin and API through Turbo.

On-demand statistics: `test:computer-data` and local `@nessie/admin test:e2e:monitor-demand`;
[setup and assertions](../../executor-protocol/computer-monitoring.md).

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
