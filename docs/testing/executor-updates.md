# Executor software updates

Implementation and verification are in progress. No automatic update channel
or signed installed upgrade is claimed by the initial source contracts.

The public executor owns the compiled version, updater, local policy and
installation transaction. Nessie stores only its last signed software status,
the connection epoch that supplied it, observation time and an owner-requested
delivery record. This data contains no local path, credential or human profile.

Only the person who connected a computer may request an update, in its selected
team. An organisation administrator or another person with shared use does not
inherit that right. The POST accepts an empty object. Repeated delivery uses
one request ID until the native coordinator durably acknowledges it; a stale
heartbeat cannot regress software status or acknowledge a newer request.

Required backend cases: own/foreign team, owner/shared administrator, offline
and legacy clients, stale connection epochs, out-of-order signed reports,
duplicate requests, interrupted delivery and recovery. Run database-backed
cases through Turbo with an exclusive migrated `DATABASE_URL`.

Changed rendered states are the Computers detail's software version and Update
action, the local console's update preference/status and new-version prompt.
Verify real callbacks, errors and recovery at desktop and phone widths through
local headless journeys. Capture matching before/after screenshots only for
those changed states. Browser/native UI suites remain outside CI.

Run `pnpm lint:translations`, then build the browser dependencies through Turbo
(`@nessie/client-core`, `@nessie/screen-bar`, `@nessie/sign-in-surface`) and run
`pnpm --filter @nessie/admin test:e2e:executor-updates`. The runner enables the
existing `NESSIE_EXECUTOR_DETAIL_E2E_FIXTURE` entry and limits dependency
discovery to it. It uses the real page, query, POST and cache invalidation
with mocked API responses for an available update, a failed request and retry,
acknowledgement, active-work waiting, a shared administrator, offline and legacy
computers at 1280 and 390 px. This browser gate does not prove native installation.

With an exclusive migrated `DATABASE_URL` and `TZ=UTC`, run
`pnpm exec turbo run test:executor-software --filter=@nessie/executor-manage`.

Release acceptance requires two actual signed versions and the installed CLI
or app on Windows, macOS and Linux: launch check, default automatic install,
persistent opt-out and reminders, Nessie's owner-only Update action, active work,
offline recovery, interruption/reboot, unchanged pairing and folder permissions,
publisher/digest refusals and a newly running process reporting the new version.
The public [update design](../../executor/docs/automatic-updates.md) owns the
native transaction and remaining platform prerequisites.
