# Computer software updates

The Computers detail overview owns installed executor version and update progress.
The installed computer's Settings and CLI remain the authority for update channel
and automatic-update preference; a Nessie administrator cannot change either.

The control plane stores the last signed software report and its observation time
on the executor. Missing reports preserve the last observation. Older observations
cannot overwrite newer progress. Nullable columns permit existing executors to
continue without reporting software metadata.

A computer manager may POST a UUID request id to
`/api/executors/:executorId/software-update`. This records only that id and a
server timestamp, with an audit entry. The installed native coordinator chooses
and verifies the release. The route cannot accept a URL, command or policy.
A pending request is delivered on every authenticated compatible heartbeat until
the coordinator reports the same request id. It survives API and computer
restarts. Retrying the same request id never starts another transaction; a fresh
request after a recoverable failure is an explicit retry.

## Focused gate

Export a migrated isolated `DATABASE_URL` and run:

```sh
pnpm exec turbo run test:executor-updates --filter=@nessie/executor-manage --concurrency=2
```

The PostgreSQL tests cover manager versus use-only access, unsupported installs,
signed report persistence and tamper rejection, pending delivery after a new
connection epoch, acknowledgement, repeated requests, stale progress and the
new installed version. Run relevant API authorization and headless Computers
journeys when changing their entry points.

## Installed release acceptance

Source checks do not establish installed automatic-update acceptance. The release
still needs A-to-B journeys for signed Windows MSI on Maxis, Apple-silicon DMG on
Dictator, DEB package coverage and RPM/GNOME on FedoraMaxis. The user has excluded umac
from this run. Verify automatic installation,
opt-out notification, Update now, remind later, CLI launch, interrupted-update and
reboot recovery, retained pairing, reconnect and local provider requests. Keep
actual environment, revisions and outcomes with the release evidence. Use Kelpie
on Dictator for production browser checks.

Current signed candidates 1.0.2/1.0.3 cover all four formats at public executor
source `a24bd9c2bf40201693baa1ddca9ffb7713619d2c`. Windows packages passed
publisher, profile EKU, timestamp and SignTool checks; Mac apps and DMGs passed
Developer ID, notarization, stapling and Gatekeeper checks; Linux packages and
repository metadata passed their existing publisher signatures and hashes.
No candidate from this run is published. The Linux local-settings app and
non-blocking CLI offer changes require rebuilding these candidates.

Fedora installed 1.0.0 and exposed a systemd/SELinux execution defect. Signed
1.0.2 at `f0a6085` recovered the preserved service and passed a full VM reboot
with SELinux enforcing. The new source GNOME window read that installed updater,
saved automatic updates off, completed Check for updates, restored automatic
updates on and retained the preference across an app restart. These are
service and local-control checks, not an installed A-to-B pass.

The control-plane gate passed all 10 tests with PostgreSQL on Maxis, zero skips,
and its lint/typecheck gate passed. The detail journey passed at Nessie
`c1e28ea4a6` on Maxis at 1280 and 390 px; translation lint and admin lint/typecheck
also passed. Matching overview captures use the actual base `a18ffeb1d8`.

Public local-entry focused gates passed 13 Turbo tasks on Maxis at `451544c`,
and the Linux local-settings renderer passed at 1280, 640 and 390 px. Its two
fixed-operation protocol tests passed on Fedora. The Windows source runner now separates native ACL transport from installed
runtime admission; real source ConPTY and Job tests use the Debug helper. At
`9b02390`, 14 focused Turbo tasks passed on Maxis, including 59 Windows cases
with six explicit platform skips. This resolves the earlier MCP shutdown,
secret-file ACL and terminal fixture failures. Full Windows verification with
state-test coverage restored passed at `9aee1db`: all 14 Turbo tasks; 1,326 root
TypeScript cases passed, 45 platform skips, zero failures. The transient Windows
claim-file race and marker-dependent guest/state fixtures found at `b9838d6`
were fixed before that pass.

The signed a24bd9c 1.0.3 MSI failed real installation on Maxis in
SecureUpdaterStateRoot (1722/1603). Its default major-upgrade schedule removed
the old product before the failure. Reinstalling the existing signed published
edge MSI recovered the service; Kelpie confirmed the same pairing, folder,
provider and computer returned online. No state or journal was reset. This
rejects that candidate as an A baseline. The isolated public installer recovery
branch `2fcf592` adds READ_CONTROL for protected directory handles, evaluates
only effective ACL entries, and places old-product removal inside the MSI
transaction. Its signed 1.0.4 candidate passed a forced-error MSI rollback,
automatically restoring edge 0.0.2179 and its running service. Normal setup still
failed and rolled back safely. A SYSTEM-context diagnostic proved the MSI action
runs in session 1, with matching runtime hashes and valid publisher signatures.
The setup correction at `ae2c3b6` permits the real SYSTEM setup identity while
retaining session 0 for updater execution. A further service setup fix requests
SCM START access when configuring restart recovery. Signed 1.0.6 at `90dbf34`
then installed normally with both services running and automatic. The actual
limited desktop token still cannot authenticate its status connection: Windows
refuses process query access to the SYSTEM broker. The public fix grants only
read-only process/token inspection at verified broker startup; a real suspended
process and private token regression passed on Maxis. Signed 1.0.7 at `3fefaf6`
then installed normally and its limited desktop peer probe passed SYSTEM/session,
publisher and protected-image checks. The authenticated exchange still reached
its five-second response deadline. A real kernel pipe regression confirmed and
corrected nonblocking accept-state handling at `487c80b`; 36 common, 31 native
and five native integration tests passed. Candidate 1.0.8 is being prepared.
Local controls, reconnection and a stable A-to-B baseline remain unverified;
protected state and failed-run evidence are preserved.

The signed catalog publisher also now has immutable-history and interrupted
channel-upload recovery source tests. GitHub release immutability is enabled;
no new immutable package release or catalog has been published. The required
Opus screenshot review failed before reviewing images because of its weekly
provider limit; the screenshot pairs remain available. No installed A-to-B journey has passed, and the
update system is not complete. Ubuntu umac is excluded at the user’s request.

## Computer detail browser journey

Run `pnpm --filter @nessie/admin test:e2e:computer-updates` locally and headless.
The existing Computers fixture mounts the production software panel with mocked
record and update-request routes. Desktop and phone cover available, queued,
downloading, installed, retryable failure, use-only access and read recovery.
A lost reply reuses its request id; an acknowledged failure gets a new one.
The route body contains only the request id. Screenshots stay outside Git.
This browser fixture supplements the real installed journeys; it does not replace them.
