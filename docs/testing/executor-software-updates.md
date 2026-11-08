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

Immutable preview release [1.0.12](https://github.com/UnlikeOtherAI/nessie-executor/releases/tag/executor-v1.0.12)
is published for Windows x64 MSI, Apple-silicon DMG and Linux x64 DEB/RPM, all
built from public source `e799a7aa3dc53d8430a925ba3027b2039adca7ae`.
Every anonymous package download and both Linux detached signatures matched
its recorded size and SHA-256 on 8 November 2026. Windows publisher, profile
EKU, timestamp and SignTool verification passed on Maxis. Mac app/DMG signing,
notarization, stapling and Gatekeeper checks passed on Dictator. Linux packages
and repository metadata use existing publisher fingerprint
`C2CDA17E5C87A0F3A22D0A511EEA727FD300D4B9`.

Protected catalogue workflow [42459171973](https://github.com/UnlikeOtherAI/nessie-executor/actions/runs/42459171973)
published preview sequence 2. Its Ed25519 signature verifies against the public
trust root, and the moving catalogue matches its immutable archive exactly.
It names all four targets, was issued at `2026-11-08T07:32:08.234Z` and expires
at `2026-12-08T07:32:08.234Z`. The complete stable channel is not enabled;
its legacy sequence-1 Mac-only catalogue remains unchanged. Deploy Nessie's
software-reporting API and nullable migration before publishing complete stable.

Immutable preview release 1.0.13 from the same source is also published for all
four formats. Anonymous hashes and preview catalogue sequence 3 were verified.
The stable catalogue remains unchanged.
The user excluded umac; FedoraMaxis is the authorized Linux test host.

### Installed baseline checks

- **Windows, Maxis:** the original signed 1.0.12 MSI installed with exit 0;
  executor and updater services run automatically. The new machine-PATH
  `nessie-executor.cmd` resolved correctly in an ordinary desktop token,
  reported the exact version/source, saved automatic off and restored on,
  requested a check, and returned exit 1 for an invalid action. With automatic
  installation on, preview sequence 3 then completed 1.0.12-to-1.0.13 without an
  install request. Status progressed through restarting to idle, confirmed the
  new native runtime/source, and the 1.0.13 CLI ran successfully at 08:05 UTC.
  The live Computers page remained online after a normal browser reload.
  Provider request and full Windows reboot checks remain pending. Evidence:
  `D:/BuildArtifacts/nessie/executor-stable-20261107/installed-cli-e799a12`.
- **FedoraMaxis:** the signed 1.0.12 RPM replaced 1.0.2 through DNF. The
  updater is active with zero restarts and SELinux enforcing. Its installed
  GNOME application entry opened the real Settings window, showed 1.0.12,
  saved automatic off, requested a check and restored automatic on. CLI
  readback and the updated check timestamp confirmed those operations.
- **Dictator:** Finder installed the signed 1.0.12 application and it launched
  from Applications. The protected factory correctly still reports 0.9.0 at
  `879a601`; copying an app alone does not replace that factory. Preview
  sequence 2 superseded its retained 0.9.1 transaction with 1.0.12. It remains
  waiting for runtime clearance. Five current-boot custody records and the
  legacy CTO runtime are retained. A restart has been requested from active
  Mac peers; no work, pairing, journal or custody evidence was cleared.

Windows catalogue-driven automatic A-to-B passed. Platform-specific
notification, Update now, the 24-hour reminder, CLI launch notification,
interruption and reboot recovery,
retained pairing/reconnect and post-upgrade provider requests remain required.
Do not call the update system complete until those installed journeys pass.
Use Kelpie on Dictator for production browser verification.

### Linux opt-out, reminder and interruption

Fedora's installed GNOME window showed the real 1.0.13 offer while automatic
installation was off. Remind me in 24 hours saved a native reminder at
`2026-11-08T08:06:26.966Z`, 62 milliseconds after the observed action, with
expiry exactly `2026-11-09T08:06:26.966Z`. Closing/reopening Settings kept the
offer dismissed; the preference and exact deadline also survived reboot.
An ordinary TTY `nessie-executor teams` command completed in 1.269 seconds
without waiting for its background check. It finished before any launch offer
printed; the terminal offer itself is not claimed by that short-command run.

The real Update to 1.0.13 action accepted request
`68289484-fe2e-4e71-9a58-fd39f3f02919`. A normal guest reboot was requested
while 736,640 of 67,686,560 RPM bytes were present. The boot ID changed, the
same accepted catalogue digest/request survived, and custody inode 45465
retained root ownership and mode 0644 with SELinux enforcing. Installation
remains waiting: native custody inspection refuses unrelated 0775 homes for
`sssd` and `gluster`, even though neither contains Nessie state. A separate
protected-worker diagnostic reproduced the refusal; no journal or system-home
permissions were edited.

Public [PR 21](https://github.com/UnlikeOtherAI/nessie-executor/pull/21) fixes
that shared Unix account boundary. All 41 Linux native tests and 50 macOS
native tests passed at `7460bdefd8527f5d62e0bad69a1c7791192719d9`.
Only a positively absent `.nessie` entry exempts an account; existing unsafe,
unreadable or symlinked state retains the checks. Signed installed recovery
through that source is pending. Keep the accepted transaction for that retry.

Signed APT repository A12-to-B13 install/upgrade/removal passed in a bounded
rootless Bookworm container on FedoraMaxis, including ordinary-user CLI,
compiled version/source, immutable ownership, preserved user state and the
custody inode. Initial fixture mode/path failures and the final passing log
are retained. This container has no live systemd updater or GNOME acceptance.

### Source and browser checks

Public source PRs [19](https://github.com/UnlikeOtherAI/nessie-executor/pull/19)
and [20](https://github.com/UnlikeOtherAI/nessie-executor/pull/20) merged after
all required checks passed. PR 20 received a code review with no findings and
embeds all 31 required comparison images. Its focused source gates passed
13 Turbo tasks, including 41 update tests and 33 packaging tests with one
explicit platform skip each. London spring/autumn reminder boundaries cover
exactly 86,400,000 milliseconds, including the millisecond before expiry.
The Codex screenshot review's three findings are fixed: 24-hour wording,
the selected computer's local Settings doorway, and progress replacing Update.
All seven translations and Linux/Windows/Mac renderer journeys passed.
Earlier full Windows source verification at `9aee1db` passed 1,326 TypeScript
cases with 45 platform skips, zero failures; signed 1.0.11 controls and normal
SCM restart recovery also passed before the current baseline.

At private Nessie `b8a9079daa789b17ed123e729e13d645e713903e`, with executor
pin `e799a7a`, the focused PostgreSQL gate passed all 10 tests with zero
skips on Maxis. Package lint/typecheck, translations, admin lint/typecheck and
the desktop/phone Computers journey passed on 8 November at 07:53 UTC.
The first rerun failed because its retained isolated PostgreSQL instance was
stopped; that log is retained. The instance was started and its TCP listener
and ready state verified before the successful rerun. Evidence:
`D:/BuildArtifacts/nessie/executor-stable-20261107/private-pin-b8a9079-retry-1`.
These fixture and source checks do not claim installed update acceptance.

## Displayed date verification

The changed Software sections show no absolute date or elapsed-time labels.
The former tomorrow wording was wrong: native policy waits 24 elapsed hours,
including across daylight-saving changes. Console and CLI translations now
state 24 hours; the exact boundary tests above passed.

The live Kelpie Computers page was checked in Europe/London on 8 November.
At `07:43:36.259Z`, its underlying observation title was
`2026-11-08T07:38:55.241Z` and the displayed label was observed 5 min ago:
281 elapsed seconds, matching the existing nearest-minute policy. At
`07:45:43.046Z`, the same event displayed observed 7 min ago, matching
407 elapsed seconds. Thus the label advanced with real time and used a valid
UTC millisecond timestamp. Maxis, Minis and Dictator were online in that same
live page. This does not establish reconnection after an upgrade or restart.
Invalid/future timestamps and other elapsed-time surfaces were not exercised.
The durable audit is under
`C:/Users/ondre/BuildArtifacts/nessie/executor-stable-20261107/release-publication`
outside the checkout.

## Computer detail browser journey

Run `pnpm --filter @nessie/admin test:e2e:computer-updates` locally and headless.
The existing Computers fixture mounts the production software panel with mocked
record and update-request routes. Desktop and phone cover available, queued,
downloading, installed, retryable failure, use-only access and read recovery.
A lost reply reuses its request id; an acknowledged failure gets a new one.
The route body contains only the request id. Screenshots stay outside Git.
This browser fixture supplements the real installed journeys; it does not replace them.
