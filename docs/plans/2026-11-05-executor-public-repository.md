# Public executor repository and automatic updates

Status: automatic updates are not released. This document records the approved
scope, verified source gates and remaining installed journeys.

At public revision `54c6175`, all four standalone CI jobs passed. The source
contains the Windows coordinator, Unix package adapters, local Settings and
popup, CLI launch offer, native application handoffs and protected removal intent.
On the Mac, 42 native tests and 17 updater tests passed at `b6fc779`; the
full App/Core Swift typecheck passed at `d90a896`. On Maxis,
the desktop connection restart tests passed (38), and Windows native process
tests passed (28 unit tests and five Job Object tests).

A local Windows 0.9.0 candidate was built on Maxis at
`c7ac37d6ff56499ca06990a039d5865d4b67dc50`, signed with the existing UnlikeOtherAI
publisher, and extracted for verification. The native helper's compiled version
and revision matched; the CLI's real `--version` returned `nessie-executor 0.9.0`.
The installer and its executable children had valid timestamped signatures and
their manifest hashes matched. This candidate has **not** been installed or
published, and no A-to-B upgrade has been verified. No update channel is active.
The macOS 0.9.0 app and DMG at `b0e5c3b` passed Developer ID verification,
notarization, stapling and Gatekeeper, without another keychain login: a temporary
launchd job used the existing GUI session. These candidates also remain uninstalled.
Initial Unix retirement of pre-updater creators and removal/repair behavior are
now implemented in source. The shared Settings bootstrap message and its recovery
passed 15 headless journeys, including matching captures and all seven locales.
The Mac now reuses the existing Desktop Developer ID Application certificate and
keychain identity with a signed DMG and an approved app-bundled native helper;
no Installer certificate or Account Holder sign-in is required. The revised
`e511bf8` 0.9.0 app and DMG passed signing, notarization, stapling and Gatekeeper.
The verified app is installed on the Mac, and its real Settings setup action
opens macOS background-helper approval. That manual test exposed a missing-record
registration case, now covered in source. The approved helper now runs and waits
for older actors as recorded below; an actual upgrade remains unverified.
Installed legacy-creator retirement, late Stop
handling during restart, uninstall/rollback acceptance and signed installed recovery remain
delivery work. The current Maxis executor stays running while candidates are
prepared.

The Mac's background approval is now recorded. The signed `879a601` 0.9.0 app
and DMG passed notarization and Gatekeeper, and the app was installed by atomic
exchange. The approved Root helper stays running after its protected snapshot
copy and is waiting for older executor/Nessie processes; maintenance remains
draining and no installed factory is selected. No older process or journal was
removed to obtain clearance. The old CTO test executor predates this work;
closing other active work requires the person's confirmation.
The same source path has 42 native tests passing and strict Swift checks; the
registration Core tests passed at `c79eac7`. Matching shared-console setup
captures and nine denial/retry journeys cover both widths and seven locales.

Maxis built the refreshed `c79eac7` 0.9.0 Windows MSI and signed it with the
existing publisher. Publisher, profile EKU, timestamp, SignTool and MSI updater
protocol inspection passed. It remains uninstalled and unpublished. Automatic
upgrades, the public release and the Computers download URLs remain pending.

After explicit permission to close older work, launchd stopped the legacy CTO
service and Nessie Desktop exited through Quit. Pairing/state files were retained.
The Mac helper selected the immutable 0.9.0 factory at source `879a601` and cleared
draining. Its broker and worker run, but local status requests time out, including
a 25-second diagnostic with a verified Root peer. That live failure is preserved
for diagnosis. The old CTO service remains unloaded with automatic relaunch
disabled; it must not resume its pre-migration runtime. End-to-end updating and
working local controls remain unverified.

On 7 November the person requested restarting Dictator, Maxis and Minis. Both
Windows `NessieExecutor` services restarted through service control. Dictator's
existing CTO launch agent was disabled and unloaded; its normal launchd service
was re-enabled and started using its retained pairing. This restores the legacy
serving runtime, not a completed migration to the new protected CLI. Nessie's
server recorded fresh authenticated heartbeats for all three at 10:23 UTC, and
Kelpie's signed-in Computers page showed all three Online at 10:27 UTC. No pairing,
connection epoch, health record or authorization row was edited manually.

The agent indicators exposed a separate authorization issue: Maxis's active
local-model binding has no original editor proof. Maxis Research's retained
credential is unexpired, locally valid and bound to the expected subject and
team, but a live UOA assurance check explicitly denied it with interaction
required. Both render "Local model needs choosing again" in the actual Kelpie
Agents page. Automatic transport reconnection cannot replace denied or missing
human authorization. The generic Repair action currently conflates those cases
with temporary offline status; this investigation has not changed that behavior
or repaired either binding.

Read-only sampling found repeated whole-payload hashing and signature checks
blocking socket acceptance and status responses. Three later requests returned
the protected 0.9.0 revision and automatic-update policy in 5.0–6.3 seconds,
exceeding the native client's five-second deadline. Public `ee2e513` separates
worker supervision from acceptance and shares one verified installation snapshot
between status version and eligibility. It also avoids unrelated restart/health
verification; no trust result is cached across requests. The Mac passed 43 native
tests and 17 updater tests, including kernel-image binding through a launch
symlink. These fixes are pushed and pinned here but are not installed yet.
The exact-release CLI also exposed unprivileged cross-account process-query
denials; its lifetime inventory requires a proper fix before CLI success or
credential custody can be claimed. No guard was bypassed, no journal cleared,
and the running helper was not restarted to conceal either failure.

The pinned `54c6175` additionally binds detached DEB/RPM signatures into the
release candidate and checksum files. All seven package-contract tests passed
on Maxis. Verification-key packages installed, ran as a regular user and preserved
local state and the custody inode on removal in Debian 12, Ubuntu 22.04/24.04,
Rocky Linux 9, AlmaLinux 9 and Fedora 45 containers. The Fedora 44 VM passed 36
Linux helper tests and 17 updater tests at `76e918c`. Production-signed Linux
packages and actual A-to-B upgrade checks remain pending.

Unsigned Windows candidates now omit trusted updater setup. Both authoring
variants compiled and passed WiX validation on Maxis using the retained historical
payload, with decompilation confirming the expected service/actions. These were
authoring probes, never installed or published. Signed package inspection and
native installation require automatic-update protocol `1`.

The public snapshot is reviewed in
[`UnlikeOtherAI/nessie-executor` #1](https://github.com/UnlikeOtherAI/nessie-executor/pull/1).
Its standalone CI, including native Windows/macOS/Linux checks, passed at
`fd65dedc72129219d2d243b6dc32ed142f4e85be`. Nessie's pinned-source integration is
reviewed in [#1575](https://github.com/UnlikeOtherAI/Nessie/pull/1575). Schema and
runtime typechecks and 44 source/build integration tests passed on Maxis.
The public CLI's actual `--version` entry point also ran there. Installed
pairing, package upgrade and recovery journeys remain unverified. The new
repository's Windows release signing setup
uses the existing UnlikeOtherAI Artifact Signing identity on Minis. Signing
the native helper in its active desktop session passed Authenticode and
SignTool verification, including the publisher-specific EKU and timestamp.
SSH could not use the Windows broker token directly. No new identity or
sign-in was required, and no credential was copied.

Signed catalogue verification and durable local update-policy primitives are
implemented and unit-tested. Automatic installation, its native helper, settings, popup,
reminders and the first transition release are **not delivered**. The public
[update implementation guide](https://github.com/UnlikeOtherAI/nessie-executor/blob/main/docs/automatic-updates.md)
records their ownership and release gates. Do not advertise automatic updating
or publish an update channel from this source checkpoint.

The executor's source, local controls, native custody helpers, sandbox tools,
installers and releases belong to the public `UnlikeOtherAI/nessie-executor`
repository. Nessie's server and product source remain private. The public
repository uses the existing FSL-1.1-ALv2 licence unchanged: competing commercial
uses are restricted until each version's two-year Apache 2.0 conversion.

## Source and compatibility

The public checkout must install, build and test without private Git packages,
Prisma generation, a Nessie database or production credentials. Public executor
wire contracts, the local-inference host and shared transport are owned there.
The private schema and runtime packages consume those implementations.

Nessie pins the executor source as a Git submodule, including its public
workspace packages. Updating that pin is a reviewed product dependency change.
There is no independent editable executor implementation in the private tree.
Public history begins with an audited source snapshot, retaining copyright and
licence notices and recording the original source revision.

Retain MSI UpgradeCode, Apple bundle identifiers, service identities, pairing
keys, local permissions, credential fences and durable state paths. Executor
versions increase independently of Nessie's Git history. Existing installs need
a transition release to acquire automatic updates. Desktop-bundled copies
continue to follow Desktop ownership until an explicit verified migration to
the standalone installed companion; never edit a signed parent bundle.

## Update policy

The delivery now includes the installed version on Nessie's computer detail,
an owner-only Update action, and an update check when a person launches the CLI.
The action uses a durable request, carried by the signed daemon heartbeat; it
cannot supply an executable, release URL or change the computer's automatic
update preference. A restarted daemon must report its actual compiled version.
Acceptance requires upgrading between two real signed release versions on
Windows, macOS and Linux; successful installation alone does not satisfy it.

Stable releases update automatically by default. Check at startup, on network
recovery and every six hours with jitter. The local installation owns its update
preference; a remote team cannot change it. Disabling installation retains
checks and shows a version-specific notification with Update now and Remind me
tomorrow. Settings and the CLI expose the current version, pending version,
last check and actionable errors. Settings is the home; the local app menu and
Nessie's computer detail are its entry points. All new strings need all seven
supported UI locales.

One coordinator owns the complete installed payload. Windows uses a constrained
elevated MSI installation path. macOS coordinates the app and protected runtime
through an approved installation helper. Linux uses signed APT/RPM packages;
Homebrew installations remain Homebrew-owned. Authorization is established
during installation; missing authorization is shown rather than bypassed.

The coordinator verifies authenticated release metadata, monotonic version,
platform, architecture, artifact digest, publisher and protocol compatibility.
Public update checks contain no pairing credentials, team membership or local
file information. Publication promotes tested immutable artifacts, never a
moving edge download. Preview channels are opt-in.

Stage before stopping work. Drain all connections at a safe idle point, use the
supported custody shutdown and independent clearance proof, retain durable
fences, then switch and restart. Installation completion requires the new
runtime's own revision and health, not merely newer files on disk. Recovery
must survive interruption and reboot without losing pairings or overriding a
security compatibility floor. Restore an older trusted runtime only when its
state format and security admission remain valid; otherwise require repair.

## Delivery gates

1. Build the public checkout from public dependencies alone; audit published
   files and dependency licences before the first source push.
2. Exercise pairing, per-team permissions, sandboxing, local inference and the
   public/private protocol contract against the pinned revision.
3. Test native install and upgrade on Windows, macOS and Linux, preserving
   identities, local state and credential protections.
4. Exercise automatic installation, opt-out popup, reminders, manual checks,
   active work, offline recovery, interrupted install, reboot, invalid metadata,
   wrong publisher and incompatible versions through their actual interfaces.
5. Run headless browser journeys for changed console/admin states and attach
   matching before/after screenshots to the final PR.
6. Protect release signing from public contribution workflows; configure scoped
   release environments and provenance for the new repository. Preserve the
   existing publisher identities without copying Nessie's OIDC credential.
7. Publish the transition release only after the platform gates pass, then use
   a staged stable rollout with an authenticated withdrawal/recovery path.
