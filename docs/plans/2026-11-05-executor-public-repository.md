# Public executor repository and automatic updates

Status: stable installed acceptance remains incomplete. The public repository now
contains the native coordinator, local controls and GitHub release publication
flow; the historical checkpoints below are not its current implementation status.

The current update flow is reviewed in
[nessie-computer #44](https://github.com/UnlikeOtherAI/nessie-computer/pull/44).
Publishing an immutable version release queues the protected-main signed catalogue.
Fresh installations ask before installing; existing local preferences survive.
The shared update dialog lazily displays Computer-specific GitHub release notes,
with Show/Hide, Load more and Retry, matching the main bundle's decision flow.
The public automatic-updates guide owns publication, verification and rollout limits.
The existing 1.1.0 packages contain different platform source revisions and cannot
establish the updater's single-source restart confirmation. A new signed release
and installed A-to-B verification are still required.

## Historical extraction checkpoint

The public snapshot is reviewed in
[`UnlikeOtherAI/nessie-computer` #1](https://github.com/UnlikeOtherAI/nessie-computer/pull/1).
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
[update implementation guide](https://github.com/UnlikeOtherAI/nessie-computer/blob/main/docs/automatic-updates.md)
records their ownership and release gates. Do not advertise automatic updating
or publish an update channel from this source checkpoint.

The executor's source, local controls, native custody helpers, sandbox tools,
installers and releases belong to the public `UnlikeOtherAI/nessie-computer`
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
Computer releases may implement operations before the corresponding Nessie
feature lands. The server tool registry exposes only server-supported operations:
`imessage.send` remains excluded until its owner-only switch and Personal
Assistant authority are implemented here. Advancing the submodule pin must not
grant a new operation solely because the public protocol recognises it.
The admin's operation labels use the same supported-operation boundary while
retaining exhaustive labels for the operations Nessie offers.
Public history begins with an audited source snapshot, retaining copyright and
licence notices and recording the original source revision.

Retain MSI UpgradeCode, Apple bundle identifiers, service identities, pairing
keys, local permissions, credential fences and durable state paths. Executor
versions increase independently of Nessie's Git history. Existing installs need
a transition release to acquire automatic updates. Desktop-bundled copies
continue to follow Desktop ownership until an explicit verified migration to
the standalone installed companion; never edit a signed parent bundle.

## Update policy

Fresh installations check stable releases automatically and ask before installing.
Existing automatic-installation preferences are preserved. Check at startup, on network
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
