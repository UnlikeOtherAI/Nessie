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
fixed-operation protocol tests passed on Fedora. Full Windows public verification
currently fails MCP process-tree shutdown proof; investigation remains open.
This blocks release acceptance. No installed A-to-B journey has passed, and the
update system is not complete. Ubuntu umac is excluded at the user’s request.

## Computer detail browser journey

Run `pnpm --filter @nessie/admin test:e2e:computer-updates` locally and headless.
The existing Computers fixture mounts the production software panel with mocked
record and update-request routes. Desktop and phone cover available, queued,
downloading, installed, retryable failure, use-only access and read recovery.
A lost reply reuses its request id; an acknowledged failure gets a new one.
The route body contains only the request id. Screenshots stay outside Git.
This browser fixture supplements the real installed journeys; it does not replace them.
