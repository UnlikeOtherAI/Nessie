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

The original signed Windows candidate failed setup and removed the old product.
Normal reinstall of the existing signed edge MSI recovered its pairing; a later
forced-error MSI rollback restored edge 0.0.2179 automatically. The corrected
public source retains owner/DACL and publisher checks, permits SYSTEM setup in
the actual installing session, and keeps live updater execution in session 0.
It fixes SCM restart rights, read-only peer metadata access, nonblocking pipe
acceptance/reads, OS-resolved worker environment and the mandatory marker-lock read.
Real Windows-common 38, native 32 and integration 5 tests passed on Maxis.

Signed candidate 1.0.11 at `9d8fef9d0ef5106753cf84a0cdf8b45ae56299c4`
installed normally on Maxis with both services running and automatic. Its MSI
SHA-256 is `315c2e7307a46b65838321c48bcf6f4b5a1b87eb70e186e8827f568b598f5480`
and size is 50,593,792 bytes. The non-elevated desktop token passed exact
version/source, stable/default-auto, off/readback/restore and Check controls.
The worker completed catalog checks and returned idle without a state reset.
The managed CLI now passes under the same ordinary desktop token, including
after a normal SCM service restart. Runtime admission has a separate fixed
local pipe; pairing-control permissions and signed kernel custody proofs remain
enforced. Native checks passed 39 common, 31 native, five integration and 58
service tests; all four public CI checks passed on that source. The app update controls and machine-restart upgrade journeys are still
unverified; the later manual app reconnect check is recorded below.
The typed Windows CLI doorway remains on the separate feature branch.
No candidate in this run is published, and none establishes A-to-B acceptance.

Kelpie access was restored on Dictator on 8 November through its visible VNC
desktop. The previous CLI target used a separate development instance on port
18434; the installed app listens on 8420. Its local approval prompt restored
CLI control. The existing Google/UOA sign-in returned to UnlikeOtherAI → Nessie.
The live Computers page initially showed Maxis offline. Opening its installed
1.0.11 tray app through the existing limited-user startup task reconnected the
same computer, retaining its pairing, shared folder and provider. Kelpie then
showed Maxis, Minis and Dictator online, with Maxis coding sessions available.
This verifies manual app launch and reconnect, not automatic recovery after
an upgrade or full machine restart. Public Windows recovery PR #19 merged at
`434f80abc34dde002b8752c13b64f6ea6070bb52` after all required checks passed.

The signed catalog publisher also now has immutable-history and interrupted
channel-upload recovery source tests. GitHub release immutability is enabled;
no new immutable package release or catalog has been published. The Codex replacement review inspected all 29 Nessie and Linux PNGs. Its three
findings are addressed: the reminder says 24 hours, the automatic preference
names its local Settings doorway and computer, and progress replaces the Update
action. The shared local failure notice also names Check for updates. A separate
reminder-success notice was omitted: the saved preference and dismissed offer
are verified through the existing coordinator state and reload journey.

The review fixes passed focused verification on Maxis at public `06526f0` and
private `b36c7a0428`: 13 public Turbo tasks, 41 update tests plus one platform
skip, 33 packaging tests plus one platform skip, Linux renders at 1280/640/390,
15 shared Windows/Mac copy journeys and all seven locales, translations, admin
lint/typecheck and the desktop/phone Computers update journey. Matching native
Before screenshots read actual public base `434f80a`. Public source PR
[#20](https://github.com/UnlikeOtherAI/nessie-executor/pull/20) embeds its 31 images;
fresh installer and stable upgrade acceptance remain pending. PR #20 merged at
`e799a7aa3dc53d8430a925ba3027b2039adca7ae` after all four checks and a code
review with no findings. Nessie now pins that revision. Version 1.0.12 and 1.0.13
candidates are being built from it on Maxis, Dictator and FedoraMaxis; they are
not published or accepted as installed upgrades. No installed A-to-B journey has passed,
and the update system is not complete. Ubuntu umac is excluded at the user’s request.

## Displayed date verification

The installed acceptance must compare every displayed update, observation and
last-seen time with its recorded event, including UTC conversion, browser locale,
relative-time boundaries and recovery after a restart. A fresh screenshot alone
is not date evidence. At 06:00 UTC on 8 November, Maxis, Dictator and the live
Kelpie page agreed within the read latency; the browser uses Europe/London.
The reviewed Software sections show no absolute dates or elapsed-time labels.
The reminder was incorrectly labelled tomorrow; its policy waits exactly
86,400,000 milliseconds. Shared console and CLI translations now say 24 hours.
Focused state tests cover the London spring and autumn transitions, with
notification suppressed until the exact expiry millisecond. Live event-to-label
comparisons elsewhere in the computer view remain pending.

## Computer detail browser journey

Run `pnpm --filter @nessie/admin test:e2e:computer-updates` locally and headless.
The existing Computers fixture mounts the production software panel with mocked
record and update-request routes. Desktop and phone cover available, queued,
downloading, installed, retryable failure, use-only access and read recovery.
A lost reply reuses its request id; an acknowledged failure gets a new one.
The route body contains only the request id. Screenshots stay outside Git.
This browser fixture supplements the real installed journeys; it does not replace them.
