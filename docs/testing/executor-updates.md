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
computers and automatic updates enabled at 1280 and 390 px. This browser gate
does not prove native installation.

The required Opus screenshot review identified ambiguous queued-update labels,
missing owner guidance, an unclear unknown-version state and absent automatic-on
coverage. The page now keeps the target version while an update is pending,
distinguishes waiting from installation, explains the owner restriction without
fetching another person's profile, and labels offline policy as last reported.
Unknown update information directs the person to the computer; it does not
guess whether the installed client is old. The action names its target version
and explains that active work finishes first. The browser cases cover these
states and a failed request followed by a successful retry.

With an exclusive migrated `DATABASE_URL` and `TZ=UTC`, run
`pnpm exec turbo run test:executor-software --filter=@nessie/executor-manage`.

On Maxis (Windows 11), the software UI and owner API were exercised with public
executor revision `7565f021614db0c669579322a6abf877f9044a9b`. The focused
API/admin/executor-manage lint and typecheck graph passed all 130 tasks. All
three owner/epoch/signed-heartbeat tests passed against the task's separate
PostgreSQL 16 cluster. The headless Chrome journey passed eight states at both
1280 and 390 px, including retry and automatic updates enabled. Matching base
screenshots use `f327e99fb8d2f7dc1b916f19413ac15de94970fd`, including the
shared and offline states. These checks verify the version display and queued
request path with mocked browser responses; they do not verify an installed
updater. Evidence is retained under the task's Maxis build-artifact directory.

Public executor revision `489c3c30cf9a33b43b66f0e75211b8f79ab55475` adds
the shared local Settings controls and reminder popup. On Maxis, its focused
Turbo gates, Windows helper/common/service tests and tray compilation passed.
The local headless console journey passed 47 cases across both native bridge
fixtures and all seven locales, with matching base Settings screenshots at
`0d79d55251abe59ef27cbc9fa0146ce2b3143e77`. These are renderer and native
code checks; actual signed application installation, restart and upgrade remain
unverified. The current pin and platform evidence are recorded in the
[delivery plan](../plans/2026-11-05-executor-public-repository.md).

Release acceptance requires two actual signed versions and the installed CLI
or app on Windows, macOS and Linux: launch check, default automatic install,
persistent opt-out and reminders, Nessie's owner-only Update action, active work,
offline recovery, interruption/reboot, unchanged pairing and folder permissions,
publisher/digest refusals and a newly running process reporting the new version.
The public [update design](../../executor/docs/automatic-updates.md) owns the
native transaction and remaining platform prerequisites.
