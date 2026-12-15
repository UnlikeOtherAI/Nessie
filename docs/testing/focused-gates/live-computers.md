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

Session identity, output sharing and realtime disclosure have a narrower gate:
export a dedicated migrated `DATABASE_URL` and UTC, then run
`pnpm exec turbo run test:executor-session-authority --filter=@nessie/executor-manage --filter=@nessie/api --concurrency=1`.
It exercises real PostgreSQL queries and encrypted output with canonical UOA
admission, no bound profile or membership mirrors, explicit managed shares,
unbound local sharing, proof revocation, fresh membership refusal, missing or
forged roster receipts, selected-team changes, owner/team/scope reassignment,
external-session refusal and owner-only interaction. Service checks verify
post-admission live person display and exact-team email resolution. The fan-out
checks cover both WebSocket and SSE, per-connection proof forwarding, grant
revocation, malformed known events, missing gates and team isolation. Expired
rosters are covered independently of the database. This gate builds only its
server dependencies and does not build native apps or run browser suites.

The grant-scope migration leaves legacy bound grants inactive until their owner
renews them; verify that renewal and revocation through the existing Shares
doorway in an integrated UOA devstack. Browser/provider verification requires
that stack and is separate from synthetic service/database evidence.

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

## Session source catalog

The scoped `test:session-catalog` Turbo gate and local-only real-app
`test:e2e:session-catalog` journey are defined in
[session source catalog](../session-source-catalog.md). Its source-only status,
unbound T3 producer and required before/after evidence remain explicit there.
