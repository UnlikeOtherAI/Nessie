# Personal ChatGPT platform implementation

Background permission and Windows/macOS producers are implemented. The
10 November personal-agent flow supersedes the former hosted-registration
restriction: new grants and OpenAI requests belong to Nessie Computer in every
server deployment mode. Existing SIWC profiles retain their exact registration.
See [the current wire and verification guide](executor-chatgpt-backend.md) for
source checks, the signed Mac installation and its remaining restart requirement.
Real OAuth and inference remain unverified; no authentication override was installed.

`personalChatgptDeploymentAvailable` (`@nessie/team-admin`) admits the known local,
self-hosted and hosted server modes. The delegation routes still require live
owner/team authority, and the Connected accounts › AI inference provider tab follows the
server’s `chatgptAvailable` response. Its existing render check covers both an
available setup doorway and a refused deployment:
`node scripts/run-tests.mjs ui test/personal-chatgpt-section.test.tsx` in `admin/`.

## Reachable controls

The shared computer console's selected-team **AI accounts** section owns local
sign-in, disconnect and background consent. It uses the trusted native bridge on
Windows/macOS. A saved private scheduled automation owns its per-automation
authorization, on its existing detail page. Both permissions are required;
withdrawing either blocks unattended spending. Re-enabling local consent requires
a fresh automation authorization. Foreground work does not require that grant.

On Windows: tray **Add team** → optional **Use my personal ChatGPT plan** → claim
the code in Nessie → selected team **ChatGPT** → **Sign in with ChatGPT**.
The option starts unchecked. Service refusals retain the chosen route without
copying a machine key or silently creating an ordinary user pairing. The signed
elevated enrollment helper proves the actual active login owner's session; the
subsequent unelevated pipe caller owns pairing. Neither request supplies a SID.

## Windows

The native helper creates suspended fixed-runtime children in a kill-on-close
Job Object, holding protected runtime files and service machine admission.
Personal commands accept only an ephemeral `windows-service:<UUID>` reference;
legacy absolute pairing paths refuse before reading machine state. Kernel pipe
PID/SID/session, process generation and signed service/tray consumers establish
ownership. Cleanup requires positive whole-job/credential/controller clearance;
EOF, an empty local guard or an unknown helper never clears custody.

After Authenticode signing, the MSI producer seals final service/tray hashes into
`windowsLaunchConsumers` protocol2. Installed inventory compares retained signed
files with those hashes and the exact selected manifest. Old service protocols,
user-writable Desktop consumers and legacy CLI registrations remain blockers.

Actual Windows verification ran locally on Minis because Maxis lacks the MSVC
linker. At `a4dd370eb`: common28, native28 plus five real Job Object integration
cases, service59, tray39 and MSI producer19 all passed; release compilation passed.
The final Windows tranche passed common29/service59/tray42. Its opt-in pairing
journey passed14 headless keyboard/layout cases across seven locales at390/1280
on Maxis. The shared console also passed28 ChatGPT platform/locale/width journeys
and the ordinary Windows/macOS console regression.

These do not prove a signed installed candidate's UAC, service restart, real
browser login or provider inference. The existing installed service lacks the v2
consumer evidence, and a registered Desktop handler is incompatible. Those
consumers were not changed by verification.

## macOS

All CLI/menu-bar/Desktop producers include the compiled native creator. Signed
app consumers select their exact manifest's immutable root release. The helper
uses actual Security.framework publisher checks, libproc process generations,
held runtime bytes, retained machine/user barriers and exact inventory probes.
It executes the held Node path through `F_GETPATH`; uncertain descendant journals
stay protected. The custody package installs root-owned immutable payload and a
persistent admission lock. Independent differing app manifests do not borrow
one another's release, and legacy Homebrew launch consumers block activation.

Verification ran on dictator in an isolated checkout. Native39/39 passed. At
`1a9166bac`, Desktop companion42/42, strict SwiftLint, menu-bar XCTest103/103,
the actual unsigned Release app/DMG pipeline and root custody `pkgbuild` passed.
No certificate substitute or ad-hoc signing was used. Development-only artifacts
are read-only outside the checkout:

- `NessieExecutor_0.1.0_arm64-UNSIGNED-DEVELOPMENT-DO-NOT-INSTALL.dmg`, SHA-256
  `fd002cd20ba421a9fd2a22f22bcadd751fbdda11826cc5e1b71663b38ebf0d22`.
- `NessieExecutorCustody_0.0.0_b76b02549ce6-UNSIGNED-DEVELOPMENT-DO-NOT-INSTALL.pkg`,
  SHA-256 `51a79809bd4d36ced8747dfa37049d99009d87c24b5869ebbc8c002aa0de9f21`.

The durable directory is
`/Users/dictator/.nessie/testing/executor-custody/2026-10-14-1a9166bac`.
These candidates must not be installed or published. Signed installed activation
requires matching Developer ID Application/Installer identities, notarization,
Gatekeeper and exercised compatible launch consumers. App Store or Development
certificates do not satisfy that requirement.

## Background and server evidence

The Maxis focused gate at `1a9166bac` passed120/120 tasks, including PostgreSQL
personal authority/backend/accounting, executor OAuth/credential/native control
leases and worker failure recovery. Native control tests use actual private pipes
for malformed/oversize ACK, early helper exit, failed release and abort behavior.
The automation control passed70 headless cases across seven locales at390/1280.
The [installed Linux journey](executor-chatgpt-installed-linux.md#installed-background-withdrawal-and-fresh-authorization)
proves normal foreground use, background consent/grant withdrawal, required fresh
authorization, zero fees/deployment calls and final disconnect/unpair. It preserves
original attempts and receipts, including earlier failures, without replay.

The merge with current main retains its ordinary owned invocation leases while
personal calls use their own atomically published original attempt reservation.
The ordinary wrapper must never duplicate personal liability or turn interrupted
personal usage into estimated confirmed usage. The server-Codex retirement still
requires the protected external compatibility floor and non-rolling holder stop
proof before migration; see [the cutover guide](../deployment/server-codex-retirement.md).

The combined trigger journey also exposed an existing async create race: an
agent's editor reconciled its explicit conversation against the channel query's
temporary empty list, then selected the first room after loading. It now waits
for that shared channel read (and offers its standard retry on failure) before
seeding the draft. The existing browser journey retains its conversation assertion.

## Combined branch verification

After merging current main, the server/executor focused gate at `d1b07c881`
passed120/120 tasks on Maxis, with the exclusive migrated PostgreSQL database.
Admin lint/typecheck passed22/22 at `37adbaa90` after installing the current frozen
lockfile. The personal permission journey passed70 cases, the complete trigger
journey passed at `8ec74abcb`, and the shared console passed28 ChatGPT and14
Windows opt-in pairing flows plus its ordinary Windows/macOS regression. MSI
producer19/19 and macOS packaging21/21 passed. English phone and French desktop
automation screenshots, and the Windows account/pairing phone screenshots, were
visually inspected; no clipped controls or horizontal overflow were found.

On dictator at `791a66230`, native39/39, Desktop companion42/42, strict repository
SwiftLint and menu-bar XCTest103/103 passed again. The complete unsigned pipeline
at `9d50630a3` produced a working packaged version command and both candidates
under `/Users/dictator/.nessie/testing/executor-custody/2026-10-14-9d50630a3`:

- DMG SHA-256 `7dc8b4c5b85b7eba933e92235ef2a92d89808c582aacd0c102b9ac1c766243ab`.
- Custody PKG SHA-256 `d8c760987ea4251641ac4b432f392064ad45c93e8364737304000c9c118943d2`,
  manifest prefix `d586f7a7faf6`.

The unsigned app's finalized manifest exercises the complete custody layout;
it grants no eligibility and the native publisher gate still rejects these bytes.
Both artifacts are read-only and explicitly marked DO-NOT-INSTALL. Browser evidence
is durable under `C:/Users/ondre/.nessie/testing/chatgpt-integrated-68c7` on Maxis.
All verification servers and native test children have stopped normally. Original
Linux databases and mock-only packages remain preserved outside worktrees.

The full executor suite exposed ordinary MCP cancellation asking for the stricter
personal custody-release proof. Cancellation now uses the recorded process
generation to signal the visible tree; releasing a personal lease still needs
positive proof. Linux process scans also tolerate an unrelated task exiting with
`ESRCH`, while other unreadable entries still invalidate the scan. Fedora checks
at `d8b5870db` passed MCP253 (five platform skips), cancellation53 and personal
inference60, plus executor typecheck and scoped ESLint. MCP passed twice after
the repair. No timeout or custody verdict was weakened.

The focused backend gate includes the ordinary signed-message embedding
regression alongside private-source omission. Public channels without a DM key
produce a false private-source predicate rather than SQL NULL, preserving queued
projection writes and sweeps. Agent contract tests cover the refined create
schema, one shared Designer draft/binding and the supported `max` effort.
