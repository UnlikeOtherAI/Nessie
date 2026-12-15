# On-demand computer readings

The home is Dev › Machines › Live load, with the same monitor scoped to each
computer. The computer row opens the existing
`/dev/computers/:executorId` route; Admin still owns machine configuration.

Each executor samples real host counters locally every three seconds and retains
the measured CPU/GPU points from the last 60 seconds, bounded to 24 points. It
keeps sampling while disconnected or unwatched. Sleep, failed probes and a fresh
daemon start produce gaps or partial history, never manufactured points.

An entitled `GET /api/v1/executors/:executorId/monitor` extends one aggregate
`monitor_requested_until` deadline to 15 seconds ahead. Selected-team and machine
access checks precede this write. Older requests cannot shorten another viewer's
deadline. No human profile or membership copy is stored with the demand.

The transition from idle to viewed notifies the existing PostgreSQL daemon-wake
channel with topic `heartbeat`, reaching whichever replica holds the computer's
authenticated doorbell. Renewals do not start another stream. If the socket is
unavailable, the normal heartbeat discovers demand within its 20-second cadence.

A new executor signs `monitorVersion: 1` with its heartbeat. The response carries
`monitorRequest: { expiresAt }` while viewed and `null` when idle. Old heartbeats
keep their original response shape. The first requested upload uses the already
cached minute; subsequent uploads follow every five seconds. The one daemon
cadence owns both ordinary and watched heartbeats, preserving non-overlap.

The executor bounds the server deadline locally and clears it on heartbeat
failure. Without live demand, heartbeats omit monitor payloads. Provider account
probes also wait for demand and run at most once per minute under the existing
local discovery setting. These read-only probes never send an inference prompt.

The browser renews only while its monitor is visible. Hidden documents and
covered retained navigation layers disable the query. Back to a visible desktop
fleet keeps monitoring its computers; leaving all monitors stops renewals. Crashes,
lost tabs and network failures require no stop message: demand expires within
15 seconds of the last successful read. Another viewer can independently keep
the same computer's request alive.

After signature and connection-epoch admission, the API discards unsolicited or
expired snapshots before encryption/storage. Verification includes the daemon's
signed software metadata as well as the monitor opt-in; dropping either field
would reject a legitimate new daemon. Accepted snapshots remain encrypted and
monotonic. Only the pairing owner sees provider accounts;
ordinary machine access still exposes host statistics without those summaries.
Returning to the page can show the last reading marked stale while fresh data
arrives. The API remains authoritative; device navigation caches grant no access.

Deploy the additive migration/API before new executors because older APIs reject
unknown signed fields. Updating source does not upgrade existing installations;
signed packages and installed custody must follow the public executor release
workflow. Automatic update publication remains outside this feature.

## Verification

Use the `test:computer-data` Turbo gate for `@nessie/executor-manage` and
`@nessie/api` with an isolated migrated `DATABASE_URL`. It covers encrypted,
monotonic intake, idle/expired suppression, old response compatibility, scoped
demand, overlapping viewers and PostgreSQL wake routing. Public executor checks
use `//#test:computer-data` with `scripts/turbo.public.json` on Node 22 and cover
local retention, idle silence, first history, bounded expiry, reconnect and cadence.

`pnpm --filter @nessie/admin test:e2e:monitor-demand` is local and headless, never
CI. It requires a database whose name includes `monitor_demand` and free worktree
API/admin ports. Its synthetic admitted team/computer uses the actual signed
heartbeat route, PostgreSQL wake hub and host sampler. It warms a real minute,
opens the monitor through its Dev › Machines row at 1280/390 pixels, checks the chart
and measured hardware, then checks hidden/covered/Back expiry and recovery.
Provider probing is disabled in this journey; it does not test installed custody,
real SSO admission, subscription login, or production deployment.

The [dashboard guide](../testing/computer-dashboard.md) covers layout selection,
account pooling, changed UI states and screenshot evidence.
