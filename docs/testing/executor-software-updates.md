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

Current evidence: signed Linux DEB/RPM and notarized macOS 1.0.0/1.0.1 candidates
exist at public executor source `65f0cca50dde054192eb2fe8935606f566eb2b35`.
The Windows MSI candidates also passed publisher, profile EKU, timestamp and
SignTool verification. They are not published. Fedora installed 1.0.0 and exposed
a systemd/SELinux service-execution defect; the corrected signed 1.0.2 candidate
at public source `f0a6085` recovered the service and passed a full VM reboot with
SELinux enforcing. These are service-setup checks, not an A-to-B update pass.
The control-plane gate passed all 10 tests with PostgreSQL on Maxis, zero skips,
and its lint/typecheck gate passed. No installed A-to-B journey has passed, and
the update system is not complete. Ubuntu umac is excluded at the user’s request.

## Computer detail browser journey

Run `pnpm --filter @nessie/admin test:e2e:computer-updates` locally and headless.
The existing Computers fixture mounts the production software panel with mocked
record and update-request routes. Desktop and phone cover available, queued,
downloading, installed, retryable failure, use-only access and read recovery.
A lost reply reuses its request id; an acknowledged failure gets a new one.
The route body contains only the request id. Screenshots stay outside Git.
This browser fixture supplements the real installed journeys; it does not replace them.
