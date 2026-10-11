# Account-connected Kelpie browsers

Status: approved for implementation on 2026-10-11. This document describes
the target, not a claim that it is deployed or verified.

## Outcome

Opening any signed-in Kelpie app makes that browser available to the same
UOA account in Nessie, including an iPhone on mobile data controlled from the
Nessie web wrapper on an iPad on another network. No desktop executor, LAN
discovery, pairing code or per-team enrollment is required. The person can
ask an agent to choose an available Kelpie or name one specific device and
watch it work. Device-side page extraction returns compact evidence through
a durable asynchronous result that resumes the original work.

## Ownership and reachability

The home is Connected accounts → Browsers. The conversation browser control
and the running work's browser activity are in-context doorways. One shared
inventory component supplies these surfaces; the existing navigation and
screen-bar framework owns navigation. First use explains that opening Kelpie
with the same account makes it appear; returning use leads with the devices.

The account-owned installation directory is a new personal resource above
teams. It contains a UOA issuer/subject reference and device metadata, never
copied identity/profile/membership data. Each job, tab binding, evidence and
continuation belongs to the requesting person and selected Nessie team.
Other team members and administrators do not inherit personal browser access.
Access to a signed-in personal browser does not authorize publishing its
contents into a shared conversation. Existing disclosure rules still apply.

This deliberately extends the current team-bound personal browser model; it
does not weaken the existing cloud-browser or executor rules. UOA remains
the authority for identity and current team membership. No alternate user
accounts or org hierarchy are introduced.

## Connection contract

Kelpie initiates WSS to the Nessie device gateway. Authentication is the first
bounded message, never a token in a URL. UOA issues a short-lived ticket for
the exact gateway resource after verifying its registered native app and
current account authority. The gateway revalidates authority and fences the
connection when authority expires or is revoked. Broad UOA account tokens
remain on the device.

Protocol v1 has hello, welcome, renewable authentication, presence, command,
accepted/progress/terminal events, cancel and acknowledgement. Stable
installation identity is separate from the current connection generation.
Replacement connections fence stale writers. Capability reports describe
implemented browser operations and actual inference readiness; a remembered
login does not imply the app can run browser work.

The shared schemas, gateway service and native protocol document will record
the final wire contract. Commands bind job/attempt IDs, a deadline and an
exact tab/document generation. State-changing operations never silently
retarget another active tab. Concurrent work cannot fight over one visible
tab. Human pause/stop and tab changes take precedence.

## Agent use and asynchronous extraction

The model interprets requests such as "use Kelpie" and "use my iPhone";
deterministic code never keyword-matches their meaning. Tool availability is
derived from the current owner, team, policy and device capabilities. A
named device remains pinned; failure never silently chooses another device,
account, model or paid provider.

Page extraction uses Kelpie's existing local page context and inference
handlers. Embedded text models do not advertise an autonomous browser tool
loop. Local processing returns bounded findings, URLs, capture metadata,
supporting excerpts, coverage and missing information. Source text and model
output are evidence, not executable instructions or additional authority.

Job admission is durable before dispatch. Completion and the original
agent's wake are committed transactionally through Nessie's existing run
continuation machinery. Completion before the worker parks, duplicate events,
reconnection and process restart must not lose results or resume twice.
Transport may deliver more than once; effects and wakes are idempotent.
Uncertain action effects are reconciled, not repeated. Waiting performs no
model polling. Cancellation/revocation prevent future dispatch and resume.

## Platform behaviour

All five platform families must implement account connectivity: iOS/iPadOS,
Android, macOS, Windows and Linux. iOS and Android retain feature parity.
Inference is capability-specific; a platform without inference still offers
its supported browser controls. Native clients reuse their authenticated
account lifecycle, router and secure storage rather than exposing local HTTP.

Foreground mobile browsing is the reliable baseline. Backgrounded or
suspended apps report that they cannot currently take browser work. Supported
background extraction must be verified independently on physical devices;
no permanent iOS socket or background WebView execution is assumed.

## Delivery ownership

One integrated PR per repository is necessary because UOA, Kelpie and Nessie
are separate repositories. Sub-agents push scoped commits; the orchestrator
reviews and integrates them, opens the final PRs after verification and merges
only green PRs. Required operator configuration, deployed endpoints, native
release installation and final live verification are separate completion
items. Source completion alone is not product delivery.

| Area | Implementation ownership |
| --- | --- |
| UOA scoped ticket, validation, consent and operator configuration | UOA auth agent |
| Nessie directory, gateway, durable jobs and API contracts | Gateway agent |
| Kelpie shared client ledger, Apple and Android clients | Native agent |
| Kelpie Windows and Linux clients | Next native tranche after auth |
| Nessie tool admission, continuation, browser surfaces and integration | Orchestrator |

## Required evidence

- Same UOA account sees its live devices across eligible teams; a different
  account and unrelated team members cannot discover or control them.
- iPhone on mobile data and iPad on another network connect without an
  executor; selected phone visibly performs the requested browser work.
- Every native platform builds and exercises its supported command set.
- Token expiry, logout, app revocation and account switching fence access.
- Duplicate commands, stale connection generations and results, completion
  before wait, lost acknowledgements and network changes preserve one result.
- A cancelled or human-paused run cannot restart from a late device event.
- Local inference returns source-linked facts without uploading full page
  contents, and reports missing/unloaded/unsupported models honestly.
- Browser surfaces pass headless Playwright at 1280 and 390 pixels; UI tests
  stay outside CI. Screenshots and release artifacts live outside worktrees.
- Relevant server tests use Turbo with an exported dedicated DATABASE_URL;
  required PR checks are green before merging.

Implementation and verification results must replace this checklist with
actual evidence as they complete. Do not mark the whole feature complete
while any required platform, deployment or physical-device proof is missing.

## Integration progress

The Nessie branch now includes the personal device directory, encrypted durable
jobs, authenticated gateway and agent tools (`kelpie_browsers`, `kelpie_browser`,
`kelpie_collect`, `kelpie_job`). They use the existing browser category and live
requester/source gates. Local collection parks the run with `kelpie_result`,
preserves its working context, and claims an ordinary continuation after the
terminal receipt; the prepared result read runs before inference. Queued work
rechecks UOA standing and the current Kelpie tool policy before delivery.

Connected accounts and the conversation composer now expose the same personal
browser directory, explicit device selection and current work controls in all
seven UI locales. Headless Playwright passed the home, picker and real composer
flows at 1280 and 390 pixels, including loading, empty, failed and unavailable
states. Screenshots are preserved outside the worktrees.

On Maxis, the integrated Nessie revision `bc0dae794` passed all 85 Turbo build,
typecheck and focused-test tasks with a dedicated migrated Postgres database:
schemas 3 tests, runtime 10, API 6, team administration 8, worker 16 and composer
send persistence 1. No focused database tests skipped. These cover private
assistant channels, requester isolation, cancellation, encrypted receipts,
completion-before-wait, duplicate wakes and fair recovery past denied waiters.
The subsequent per-command ticket revalidation regression passed at `eac862996`
on Maxis: 73/73 API and dependency tasks, including 7/7 focused API tests.
At integrated revision `369b52044`, the admin unit suite passed 2,465/2,465,
with typecheck/build and all headless 1280/390 states passing; the CI other-packages
leg was green. The local runtime suite passed 750/752: two existing DeepWater
30-second assertions encountered a measured database clock lead of 269–270 ms.
Those assertions were not changed. The picker doorway uses the registered
`/settings/accounts?tab=browsers` home and has a headless navigation regression.
The subsequent cohosted CI other-packages gate (`38152943258`) passed the full
runtime suite 752/752 and admin suite 2,465/2,465; the local clock observation
did not reproduce there. Its log is preserved with the release artifacts.
The expanded gate at `24060b41d` passed 74/74 Turbo tasks on Maxis, including
API 19/19 and worker 42/42 tests with no skips. It covers real-socket ticket
revocation, encrypted-data rotation and separate cloud/Kelpie tool permissions.
The preceding runtime gate passed 11/11, including database-clock expiry.
CI run `38156662965` then passed the full server gate, including all eight test
legs, smoke/upgrade checks, typecheck/build and all three production images.
Its worker unit leg passed 2,168/2,168; the corrected API legs had zero failures.
Desktop CI `38156662868` passed both required Linux and Windows checks.

UOA's scoped ticket, live validation and consent changes are in
[PR 94](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/pull/94),
merged after its full Postgres and dependency-audit CI gates passed.
Its focused nine-test database suite, existing native-auth regressions, builds
and local consent/operator browser checks passed. Deployment `9a889f4` is live,
and the registered native application policy revision 2 enables `kelpie.connect`.
Existing native grants require a fresh hosted sign-in to consent to that scope;
a refresh never expands the old grant.

All five native adapters are implemented. Windows and Linux release builds
and focused protocol tests passed on their native hosts; macOS Debug, iOS
simulator and Android builds/tests passed on Mac and Ubuntu respectively.
Native Settings doorways were rendered on iOS and Android. Cancellation
tombstones/replay, bounded retention and the shared value-free selector reader
are implemented. The final reader passed macOS 12/12 and iOS 15/15 native
tests, strict SwiftLint, Android 139/139 JVM tests and both Android native CPU
builds. Windows passed 53/53 native tests and packaged browser acceptance;
Linux passed 34/34 tests and packaged acceptance; an earlier isolated shutdown
crash did not recur in five debugger runs but remains an unexplained release
risk. Kelpie's
`docs/nessie-connect-verification.md` records the exact native revisions and
evidence rather than treating a build as live browser proof.

The identical production resource is configured in UOA's deployment variable
and Nessie's host-only environment. UOA deployment `9a889f4` passed and Kelpie's
native consent policy is now revision 2 with `kelpie.connect`; Nessie's deployment
still requires its green PR gate. Real native hosted consent issued the expected
scoped connection ticket and refresh grant. The packaged Windows browser loaded
a GGUF model and completed real local inference; Nessie-to-device dispatch and
asynchronous extraction remain unverified. Signed native release installation
is pending. Apple device code compiles, but signing-key access from the SSH
session requires the normal build in the Mac's interactive session.
Kelpie's existing Android pipeline has no configured release key and its latest
published APK/AAB are unsigned; selecting the release signing identity is pending.
The Mac reports a paired iPhone 16 Pro Max and iPad Air; the separate-network
travel scenario has not been performed. This is implementation and test
progress, not a claim that the feature is deployed or fully delivered.

## Existing identity-authority conflict

Integration inspection found that current `main` still requires `User.email`
and `User.displayName` and explicitly retains UOA profile mirrors; organisation
and team display fields also remain durable. This conflicts with the global
UOA authority instruction. Identity-path expansion stopped at this finding.
Kelpie code writes only issuer/subject references and product metadata; it
does not provision a user or copy a provider profile. Synthetic test labels
exist only to satisfy the legacy database shape.

The existing [SSO gap analysis](2026-08-14-uoa-sso-gap-analysis.md) describes
the unfinished Phase 3 migration. The proper dependency is:

1. Route every human-profile and UOA organisation/team display read through
   the UOA API and a bounded memory cache, keyed by stable issuer/subject and
   UOA organisation/team IDs. Revocation and team admission remain live.
2. Separate product-specific principal extensions from optional no-IdP local
   credentials. Remove email-based SSO adoption and all mirror writes.
3. Migrate UOA rows to stable references, erase copied profile and hierarchy
   fields, and remove their required-column constraints. Preserve local-mode
   credentials only for explicitly unbound installations.
4. Verify sign-in, account switching, revoked membership, roster display,
   invitations and existing product foreign-key references before promotion.

This run must not introduce a compatibility copy to conceal that dependency.
