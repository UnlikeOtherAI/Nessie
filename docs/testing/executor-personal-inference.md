# Executor personal inference foundation verification

Export a dedicated `DATABASE_URL` for the Turbo run, then invoke:

```text
pnpm exec turbo run test:personal-inference --filter=@nessie/schemas --filter=@nessie/executor --concurrency=2
```

This focused gate makes no provider call and stores no credential. It covers
private custom/built-in authority, owner/team/server/issuer/root mismatches,
background authorization and consent revision, source-specific provider limits,
an incompatible or unverified runtime, token-write/delete failure fences, missing
guard state, cross-pairing admissions, and protected paths/aliases. A child process
holds credential activation at a barrier while another process tries host admission;
the test proves they cannot cross that lock concurrently. Custom MCP discovery is
refused before its fixture program can create a sentinel file.

The gate also covers explicit same-custodian profiles in independent teams and
retaining the fence when one profile disconnects, owner-private discovery/call
refusal with credential canaries, cached-process refusal and passive-probe refusal, real process crashes before/after atomic lock publication,
live owner refusal, PID reuse, concurrent stale/recovery-owner reclamation,
unknown process tables, surviving descendants, no-spawn lease cleanup, and natural
coding exit retaining recoverable child evidence. Injected process observations
and stop verdicts prove policy behavior; they are not native containment evidence.
The SDK's missing-command fixture starts a `cmd.exe` wrapper on Windows and
therefore retains admission there; on POSIX its direct ENOENT is proven no-spawn.

The private-file helper fixture simulates its native wire verdict unless
`NESSIE_TEST_NATIVE_SECURITY_HELPER` explicitly points to a native Windows helper artifact. An explicit path does not
prove that the artifact is signed or that a production factory was activated. Simulation is portable policy coverage, not a native DACL proof. Do not
report a real Windows privacy check when that variable was absent. The independent
runtime-inventory verifier is a test fixture here; no production implementation
is supplied or claimed.

Before enabling local authentication, add live process-inventory compatibility
and Windows interactive-user/service-context regressions, run the affected
executor host/terminal/MCP/workspace suites, and verify signed server projections
from actual private and shared runs. Unknown process trees must remain blockers.
Later OAuth, refresh, inference, billing, UI and native evidence belongs to the
corresponding approved-plan tranches. This gate does not replace those checks.


Guard version 2 also covers all existing private host leases blocking activation,
terminal/coding refusal before spawn or output, live/unreadable credential-process
claims, positive PID reuse, and an unknown native token writer blocking last-profile
removal even after token-file deletion. Inactive process-tree/no-spawn tests still
exercise actual child lifetimes; protected tests do not launch arbitrary canary
readers. They prove refusal rather than credential-inaccessible isolation.

The portable OAuth and retained receipt gates use:

```text
pnpm exec turbo run test:chatgpt-auth --filter=@nessie/executor --filter=@nessie/api --concurrency=2
```

The loopback fixture binds a real ephemeral `127.0.0.1` listener and deterministic
provider adapter. It covers wrong/duplicate state, wrong Host/method, issued-client
replacement, one-shot concurrent callbacks, expiry, and cancellation followed by a
late successful exchange. It makes no real OAuth/provider call and writes no token.
API fixtures independently persist admission proof, name every mutated receipt
pin, retain ACK-loss authority after release, and stage live parent/delegation
renewal between the initial signed read and fresh authority projection. Run package
lint/build as well; transpiled fixture success is not compilation proof.


Receipt-auth fixtures also cover server-closed never-accepted disposal, missing
terminal proof, nonzero or unknown original reservations, cross-organisation roots,
and generated output/usage refusing the disposal-only path. The accepted receipt
path retains its original settlement rules. POSIX mutation fixtures reject a
permissive protected ancestor above an already-existing private destination without
changing generic user state; the Linux crash-before-rename case remains required.


With an explicit native security helper, every owned temporary guard root is
secured before any guard read or child launch; inherited temporary-directory DACLs
are not taken as private. Unknown-writer recovery fixtures change the independent
kernel observation without emitting an old transport close, so the new adapter
must reconcile the dead claim itself. The observed-close fixture instead awaits
the original runner's rejection and lock release before journal access. Cleanup
awaits journal reconciliation before removing only the owned fixture directory.


The managed child command fixtures also verify fixed-release native launch and
refusal of injected Node arguments or an unrelated bundle. CLI parsing remains
covered by the existing executor `index`, workspace, command and distribution
fixtures after its structural parser was extracted from the runtime entry.

Linux native inputs require actual Linux validation, independently of the
portable TypeScript gate. Run `cargo test --locked --offline --manifest-path
executor/native/Cargo.toml -- --test-threads=1` in the owned Fedora verification
checkout. Kernel tests cover boot gating, fork/exit observation, same-inode flock
recovery and public inventory-transition crash phases. They use explicit kernel
fixtures; no temporary binary is accepted as an installed release. Installed
inventory additionally requires the root-owned readonly release, its trusted
post-install machine lock, and a caller launched by that release. Test refusal
with unmanaged Node, a live elevated runtime, surviving descendants and loader
overrides. Package install/remove checks must retain the machine admission inode.
No test in this checkpoint calls OAuth or writes a provider token. Windows helper
coverage does not prove Linux inventory or production signing eligibility.

Optional title producer fixtures cover first private PA/Designer sends without a
UOA billing session and captured omission surviving a later selection. Worker
fixtures assert that omitted/legacy jobs read neither thread nor message input,
and that a paid current run in a thread with earlier personal history reaches no
transcript, judge, extraction or embeddings client. These are focused source
boundary fixtures, not installed runtime activation evidence.

Acceptance/interruption contention fixtures create a genuine parent Executor,
independent Ed25519 companion delegation and exact cloud host relation before
exercising both database lock orders. They preserve the registration constraints.
Their custodian has a real local fixture organisation membership, as required by
the host relation. The process concurrency case independently inspects its live
child generation; a fake that reports other PIDs absent cannot prove that race.

The shared admin picker journey passed headlessly on Minis at 1280 and 390 pixels
on `47e2ace6c`: exact ChatGPT binding Save, cloud/fee disclosure, source grouping,
availability labels, keyboard access and settled popover motion. This is mocked
browser evidence; public API readiness and native authentication still need their
actual consumer checks. The Maxis checkpoint at `8edc5ee54` applied all 563
migrations and completed 89/95 tasks; fixture/schema lint, the fake cross-process
inspector, admin effort typing, deployment-provider typing and missing race
custodian membership caused its six failed tasks. These causes are repaired in
source; the updated focused gate must run before delivery.

The API `test:chatgpt-auth` task includes actual migrated database and signed
daemon claim/accept fixtures for custom private agents and global PA/Designer
owner overlays. They exercise enabled admission, setting/policy/region/source/
binding/claim-fence/private-origin/proof refusal before ciphertext opening, local
team revocation, and both resource-publication/acceptance wait orders. A later
revocation preserves accepted unknown liability and never estimates tokens. The
older coordinator-disposal and interruption primitives retain explicit fixture
source authorization to isolate their lifetime races; they do not substitute for
this independent admission suite. Central execution of the new suite is pending.

`personal-inference-public-read` uses actual database bindings and global builtin
owner overlays to check source-correct availability, owned computer metadata,
withdrawn generation and caller/team refusals. Its Fastify host-list fixture
checks closed source roles and another team's cloud profile exclusion while
preserving the owned physical host. Central execution remains pending.

Admission fixtures retain team visibility on global system builtins; privacy
is supplied by the owner channel and funding overlay. Scoped settings retain the
actual fixture owner as their required product audit author.

On Windows, a concurrent native observer can encounter EPERM/EACCES/EBUSY while
NTFS completes another claimant's deletion. Admission translates that observation
to typed busy and preserves the claim; it never treats denied access as absence.
The concurrent stale-recovery fixture using an explicit native helper exercises
this delete/inspection race. The next acquire can independently re-inspect after
the kernel has finished, without a timed lease steal or manual lock deletion.


`personal-inference-agent-create` checks the strict draft contract, actual owned
source catalogue and atomic private-home/binding activation, plus rollback after
consent withdrawal. It runs in the focused API auth gate with a migrated database;
central execution remains pending. The HTTP draft catalogue fixture rejects any
paid identity or subscription client access. No provider or avatar generation is involved.

Private-create also reads existing own subscription metadata through an explicit
cache-only mode. The model-discovery focused gate covers cache misses, expiry,
changed credential epochs and deactivated ownership without discovery or secrets.
Ordinary subscription discovery behavior and deployment/default choices remain
on the normal catalogue. New evidence is awaiting central execution.

The headless agent-setup journey accepts `--personal-only`: at 1280 and 390 px
it uses the actual New agent form with the ordinary catalogue unavailable,
selects ChatGPT by keyboard, switches to team and back, and asserts one private
creation request with the exact observed source and no paid model fields.
The canonical reducer's draft-restore/save-settles UI cases accompany the
state/catalogue dependency refactor. Execution evidence is recorded after the
checks run; these fixtures do not claim an installed native sign-in passed.

On Windows Minis, the canonical form's restore/save tests and shared host
controls completed 9/9 without skips. The headless private creation journey
passed at 1280 and 390 px after building its missing billing protocol dependency;
the earlier cold dependency failure is not counted as a pass. The local inference
browser journey also passed with separate ChatGPT computer controls and the
effective private builtin source/usage/computer labels. Screenshots of the phone
creation and its scroll end were inspected. This is frontend evidence only;
the Maxis portable gate exposed additional compiler issues under repair.

At `f30fe82e9`, Fedora's executor auth Turbo gate completed 5/5 tasks after
Prisma generation and dedicated database migration, including the new profile
CAS and paired authority fixtures. Windows native tests ran on this local
Minis session because Maxis lacks MSVC: the actual compiled helper passed
22 unit tests and 5 Job Object integration tests, with no ignored tests.
Those are compiler/filesystem/process tests, not signed installed activation.

The actual query-hook UI fixture `personal-inference-context` covers API origin,
account, organisation and team changes, retirement, same-identity readmission and
late responses for catalogue, availability, private funding and computer reads.
It asserts that retired content issues no automatic or manual private reads and
late responses do not populate the abandoned query cache. It runs locally with
the admin UI runner, outside CI.

`personal-message-embedding-source` runs in the worker backend gate after the
186000 message source migration. Its actual isolated database fixture checks
first-use omission, sweep/backfill/delayed-job refusal, immutable omission after
model changes, historical personal provenance and both Save/send lock orders.
The same private channel's new Chinese/deployment message still reaches the
ordinary embedding spy. This checkpoint has not yet passed a central gate.

The embedding grant fixture also covers a shared channel with one human: that
channel keeps its paid route despite the human's separate private builtin grant.
Private source spies refuse even deployment-client property access before source
admission. Activation's public export remains on the shared agent writer module.


The executor backend gate now includes encrypted receipt journal retention,
exact-result ACK, unknown protected publication/deletion reload and physical TTL
regressions. Host fixtures require origin custody before accept/POST and check
stopped-host historical retry without provider replay. These transport callbacks
are test doubles, not native key custody or signed activation evidence; the
actual runtime producer and central verification are still required.

Shared-origin refusal uses an ordinary shared channel, live local fixture members,
and its own thread/message provenance; it does not weaken the private-home
sole-owner database constraint. Global builtin rows use the current Prisma team
visibility enum while their owner funding overlay stays private.

The private creation fixture now also registers the actual HTTP agent routes and
requires a successful POST/active binding/private home/canonical blank core while
paid identity, subscription, avatar and style model dependencies throw on access.
Only local file I/O is substituted; the database agent and core writers run.
Nonempty private-core knowledge embedding isolation remains a separate open audit
item and this fixture does not claim to cover that provider boundary.

Exact receipt ACK compares the complete serialized result canonically, so schema
parsing or restart key ordering does not change identity. Source/fences and all
outcome, reasoning, continuation, tool and usage values remain in the comparison.
The existing restarted/unknown-write fixtures retain liability until that ACK.

The signed admission and embedding fixtures use organisation-scoped builtin rows with the production surface/delegation tuples. Shared-origin refusal uses an ordinary `standard` channel; no database invariant is relaxed for fixture setup.

Personal host admission durably reserves encrypted outcome capacity and original resource-admission pins before acceptance. Production may configure four worst-case results below the 1024 protocol ceiling. Reservations survive restart without expiry or eviction. Historical origin cleanup requires journal absence and coordinator namespace-barrier absence; malformed or unbound occupied slots retain custody. Concurrent reservation coverage is focused; actual near-full host and native producer verification remains pending.

Cloud resource signing-key publication uses the configured state CAS and namespace barrier, including when the canonical key already exists. It creates no owner-JSON hardlink drafts. A failed publication/barrier remains unavailable and retries read the canonical protected key; physical publication remains unchanged.

Original signing origin is retained before journal reservation: failed origin publication cannot leave an unauthenticatable reserved outcome. A journal-capacity refusal remains pre-accept/pre-provider and retains the original scope for signed not-sent disposal.

The actual host-loop near-capacity fixture shares a protected four-slot journal across concurrent hosts, holds the accepted ACK, and checks one pre-accept refusal with typed not-sent disposal, zero provider POST before ACK, retained older liabilities across restart, and a subsequent root after exact result ACK. This is deterministic producer coverage; central execution is pending.

Knowledge version embedding admission is content-free and retained in migration187000, with terminal private-source omission. Shared version indexing gates enqueue hooks before deployment client access; historical worker jobs recheck before chunk content or model reads. Atomic HTTP private-agent creation fixture now supplies nonempty core/style with throwing deployment client access and checks both saved version markers. Other private deployment-funded agents retain deployment embeddings. Central migration/compiler/fixture execution remains pending.

The personal sealed request preserves explicit reasoning effort `none`, including a silent turn; it cannot become an omitted field and provider default. Physical requests retain their existing low/medium/high constraint and omission behavior. A reference cloud model that does not support `none` must refuse before credential acquisition/provider POST.

Schema coverage round-trips personal `none` through JSON with thinking disabled and verifies the physical request refuses it.

Version source admission acquires the model Save advisory before chunk mutation. Both core migration transactions acquire that same advisory before the core migration lock or any core/agent row write. Retained omission remains terminal after transaction release and delayed queue delivery; remaining fixture contention execution is pending.

The headless agent-setup private journey passes at 1280/390px: atomic create with
the ordinary catalogue unavailable, owner-only picker after audience changes,
source-safe missing-account repair, About without opaque profile/binding IDs,
and explicit stored-`none` repair to `max` through the actual Save body. The
screenshots were visually inspected; all seven locale, touched ESLint and
navigation/Markdown checks pass. Installed authentication-to-answer verification
is still pending and is not established by these browser fixtures.

Knowledge provider unit fixtures explicitly model public deployment-owned pages for the two source-admission metadata queries; every other query remains delegated to its existing fixture handler or throws when absent. They do not classify unknown source fixtures as deployment.

The nonempty atomic HTTP core fixture also switches the current agent to deployment funding, executes delayed real-database knowledge jobs against a throwing model client, repeats source admission, and checks the database refuses private-marker downgrade.

Knowledge source stamping also compares the current private/core agent set after acquiring source locks. A changed page/core attachment scope yields no admission, so an old candidate set cannot authorize deployment embedding.

Actual PostgreSQL knowledge fixtures hold both source-first and Save-first transactions, observe real blocking, and verify original personal versions remain omitted after Save while a deployment-owned private version still admits embeddings. No transcript/model client is part of source admission. Central execution is pending.

Fedora native helper tests pass at `7f716e05c`: 29 passed, none ignored. This
covers the installed-launch parser, release trust, machine barrier, child gate
and kernel exit recovery, not an installed provider sign-in. The post-unlink
receipt fixture permits initial key durability, then injects the intended fault
and requires a fresh confirmed barrier before submission. The browser agent
fixture uses the public record schema and valid status/identifiers; its private
desktop/phone journey was rerun successfully.

The actual HTTP nonempty-core fixture removes its owned document space before its agent in one cleanup transaction. Cleanup completes before the fixture teardown hook; assertion and cleanup failures are preserved separately and reported together, so teardown cannot replace the original HTTP/provider/source assertion.

At `00465487d`, the Maxis focused server/executor/admin gate passes all137 tasks;
the additional shared knowledge gate passes7/7. PostgreSQL suites ran against
the exclusive migrated database. This includes the repaired HTTP nonempty-core
case, real source/Save contention in both orders, receipt capacity, scoped
admission and auxiliary omission. It does not establish native actor activation,
an installed authentication-to-answer journey or live OpenAI account access.

The operational actor checkpoint adds focused deterministic custody tests to
`test:chatgpt-auth`: original host/parent epoch signing after restart, four-origin
capacity without eviction, exact admission/source refusal, and failed delivery
retaining clearance. Credential-store fixtures distinguish disconnect deletion
authority from token grant authority. The guard gate checks canonical first-use
publication and refusal to reset missing guard state. API auth includes permanent
profile work revocation and namespace substitution refusal. These fixtures do not
claim native installation, browser login or real provider inference evidence; the
installed Linux mock-provider foreground journey remains the next acceptance gate.

The installed Linux candidate may select
`executor/test/fixtures/installed-personal-chatgpt-entry.ts` as the runtime bundler
entry. It is excluded from the ordinary production entry and accepts no production
auth override. Run it only as a dedicated `nessie-chatgpt-fixture-*` OS user against
an independently paired `http://127.0.0.1` fixture API/database. The actor uses the
real native launch/inventory/state factories and real loopback PKCE/state/nonce/JWKS
verification. Its code-only mock transport signs fixture RSA ID tokens, refuses a
wrong-state callback before the real exchange, supplies the exact model catalogue
and terminal SSE proof, and records public operation names only. Root-owned immutable
candidate installation, the private-answer/restart/disconnect journey and process
clearance must be executed separately; this entry file is not evidence of a pass.

Personal receipt recovery enumerates typed durable `pendingReservations()` without expiry/deletion. The host awaits required origin `prepareInvocation` after durable acceptance and before backend entry. The all-namespace `hasPendingCloudWork()` uses cloud mutation/barrier and considers every occupied/unbound slot or termination; malformed receipt names refuse absence. Runtime owns native stage-CAS recovery and original signed result reconstruction.

The operational actor's initial Linux authentication gate at `fd8717533` passed
all five Turbo tasks against the exclusive database migrated through187000. The
central batch at `f08e5cb63` passed134/137 tasks and the knowledge gate7/7; the three
failures were executor constructor definite assignment, its production build and
one line-length lint. The integrated correction at `8f8b111fc` passed Linux
lint/typecheck/build and dependencies (15/15), and the separate unsigned installed
fixture RPM was built with the real native helper and immutable payload producer.
It is not yet installed evidence. Reserved-only crash recovery and the actual
API/worker conversation remain the next acceptance checks; live OpenAI login,
Windows/macOS activation and background authorization are still unverified.

Runtime custody fixtures now reconstruct both unprepared `not_sent` and prepared
unknown outcomes from an actual encrypted reservation file loaded by new objects,
require exact signed ACK before reservation retirement, and refuse invocation after
the durable pre-provider close fence. They make no kernel-stop claim. The installed
candidate can exercise actual credential Node death with owner-only profile file
`installed-fixture-fault.json` containing
`{"version":1,"operation":"crash_once_before_terminal"}`. The mock consumes this
public flag through the real CAS/barrier and SIGKILLs itself after the mock POST,
before terminal output/usage. Root's installed journey must prove restart settles
unknown original liability without a second POST, then clears custody on disconnect.

The candidate's initial code grant expires its access token after one second while
the signed ID token remains valid for an hour. The ordinary first discovery lease
therefore performs real store rotation/spent-marker/replacement CAS against the mock
refresh endpoint, producing a public `refresh` event without sleeps or credential
file edits. Returning tokens last an hour; restart must not repeat code exchange.

The opt-in installed Linux API/embedded-worker companion and code-held installed CLI control are documented in [installed Linux journey](executor-chatgpt-installed-linux.md). It uses an exclusive chatgpt_installed database, actual inventory/creation/send/SSE/accounting and rejecting deployment-wire clients. Source and contract tests are not a completed installed journey; root drives the exact RPM and credential actor recovery.

The original-epoch restart fixture explicitly prepares invocation before recording
an unknown result and checks that its termination stays unconfirmed after restart.
Retention or receipt acknowledgement alone cannot imply provider nondispatch.

At `832e7b739`, the central gate passed136/137 tasks plus knowledge7/7. The two
failing never-accepted flow cases used an older transport fixture missing the
new required invocation preparation method; the host correctly refused its
backend. The updated fixture verifies actual DB acceptance and exact dispatch
fence before entry, and zero preparation for the refused original acceptance.
This does not substitute for native stage CAS or the installed crash journey.

The repaired central auth/lint gate at `54bbebc6d` passed74/74 tasks. The Linux
gate found a real no-spawn cleanup bug: the MCP SDK returns `null` for an absent
POSIX child, while cleanup recognized only `undefined`. Cleanup now accepts both
only with ENOENT and no process identity on POSIX. Windows retains the admission
because an exited command shell is not positive evidence that nothing ran.

The first installed Linux fixture refused before Node launch. Its canonical home
produces a 108-byte supervisor socket path with a six-digit PID and nine-digit
start tick, exceeding Linux's 107-byte pathname limit. Native socket fixtures now
bind/connect through a retained verified
directory descriptor and check the actual socket inode in a directory whose full
path exceeds that limit, with byte exchange and mutable/symlink/traversal refusal.
On Fedora44, the updated helper passes31/31 native tests and builds in release
mode. The rebuilt unsigned fixture RPM now starts its installed version command;
the provider journey remains an independent acceptance gate.

The installed journey exposed a live-ACK custody defect: three completed personal
attempts had server result digests and ledger attribution, while the local result
journal was gone and original custody ACK fields were still null. Token revocation
and credential-tree exit correctly left the keys and host fence intact. Runtime
recovery now consumes the narrow historical receipt-status proof after local
outbox absence, durably records the original digest and resubmits original transport
termination. Deterministic custody fixtures cover server proof plus failed native
publication and retry, original epochs after restart, no synthetic result submission,
no invented provider-stop/usage and missing/offline proof retaining protection.
The existing installed profile must recover without editing its state or stopping
ordinary serve/coding-bridge trees; a central rebuilt journey remains required.

Original ACK-recovery coverage submits a real signed completed receipt into PostgreSQL, revokes the host/delegation/parent and sweeps encrypted bytes, then checks repeated read-only status proof, forged host/epoch/source/fence refusals, unchanged original accounting and no new accepted attempt. Host-loop result/termination tests require original custody before cleanup, retaining intent on failed custody ACK. These tests do not modify the installed stuck originals or claim provider replay/recovery success before central execution.

The status proof rejection fixture also covers a different original attempt ID and a forged signature; no existence, outcome bytes or new authority are returned.

The188000 automation producer fixture uses actual private source rows and checks no local opt-in means refusal, concurrent same-revision owner actions publish exactly one grant, other-owner refusal, withdrawn local opt-in refusal, explicit revocation and database rollback rejection. Dispatch/intake remain default-deny for background work pending their grant consumers.

The automation producer rereads the exact trigger, agent and private target after acquiring the source advisory and trigger row lock. A concurrent target/agent change cannot stamp stale owner-private authority; changed source candidates refuse and require a new explicit action.

Automation grant stamping refuses conflicting channel/thread targets rather than authorizing whichever private target happened to be loaded first.

The shared automation grant reader checks the producer's actual DB grant, then
refuses stale authorization/local consent, foreign target/owner, another account
generation, edited definition and revoked grant. The producer and reader use one
canonical definition digest. These fixtures do not enable background dispatch;
the live callers and local controls remain required.

Signed automation admission fixtures use a real private grant, original sealed
attempt and root, then validate claim/accept. Revoking a grant or local consent,
or editing the registered definition, refuses invalid ciphertext before lease;
revocation after lease fences acceptance. Server reconciliation fixtures cover
both contention orders: withdrawal first closes unused original reservations,
while acceptance first retains unknown usage without a ledger or provider-stop
timestamp. A real replica reconciliation checks edited definitions and withdrawn
or advanced live local background consent after a lost wake; a committed owner
withdrawal without its callback recovers while interactive
requests retain their authority. These server fixtures do not establish native
background activation or actual provider cancellation.

Grant fixtures use local background revision7 with disclosure consent revision1;
the exact live background revision is an independent fence. A changed background
revision refuses an old grant even when its account, model and disclosure consent
remain the same. Native controls must advance it on withdrawal/re-enabling.

On 2026-10-14 the Maxis gate at `1f5d89fb9` completed 111/112 tasks; only an
API source line-length check failed. Its unchanged worker backend 102/102,
schema 9/9 and team-admin 3/3 cases passed without skips. The repair and expanded
live-local-consent reconciliation at `efd032423` passed the focused API gate:
109/109 Turbo tasks, 105 cached, 77/77 API cases, no skips, 1m57. Lint, typecheck
and builds passed. The dedicated `nessie_chatgpt_retirement_68c7` database had
all 566 migrations through 188000 applied. Server evidence does not establish
native background permission, actual provider cancellation or Windows/macOS
activation; those remain unfinished scope.

At `99c0f53ea`, Maxis passed all 18 focused executor Turbo tasks for the
source-bound background consent actor, access fencing, receipt custody and
public metadata. Foreground leases survive background withdrawal; old grants
cannot return after re-enabling. These deterministic tests do not prove an
installed background provider journey.

The shared account console's focused rendering journey passed 28 combinations
of both native transports, all seven locales and 390/1280-pixel widths on Minis.
It covers explicit keyboard sign-in, background withdrawal and re-enabling with
fresh revisions, selected-connection public operations and closure without
implicit disconnect. Czech mobile and German desktop screenshots were inspected.

At `119cf7dd1`, dictator passed strict SwiftLint, compiled the macOS app with
signing disabled and passed all 102 XCTest cases. The follow-up native helper at
`842ad1822` passed 21 macOS cases, including actual boot/birth generation and
unsigned publisher rejection. Windows native helper verification on Minis
passed 23 unit and five Job Object integration cases; the tray passed 39 cases.
These native facts do not establish complete platform activation or a signed
macOS installation. No macOS certificate or ad-hoc signing was used.

The local headless `@nessie/admin test:e2e:personal-automation` journey verifies
the trigger detail's one permission switch in all seven locales at 390 and
1280 pixels, including a press made before the computer agrees: it waits,
names the computer, and makes the grant by itself once the fixture's computer
agrees, with no Check again. On 2026-10-14, all 70 checks passed, including keyboard activation,
exact revision-bound public writes, withdrawal, private-target hiding and
unavailable source states. Screenshots were inspected on Minis. Browser tests
remain outside CI. Local background withdrawal also works while the server or
credential actor is unavailable; enabling still requires fresh owner authority
and independent native inventory.

The shared Windows/macOS console headless harness also covers sign-in
acknowledgement, keyboard submission, exact public background CAS operations,
offline status failure with local withdrawal still reachable, the fixed usage
doorway and dialog closure. Both host transports passed on Minis on 2026-10-14;
screenshots were retained. These mocked transports prove rendering and public
operation wiring, not native credential activation.

At `b7cfc097d`, the updated executor gate passed all 18 focused Turbo tasks on
Maxis, without cached tasks. The native Windows tray passed 39 unit tests on
Minis using the available MSVC toolchain. The Mac source gate found three long
lines, repaired before recompilation. Installed native activation and background
provider verification remain separate requirements.


## Original UOA proof admission

Run the server portion separately from native containment tests:

```text
pnpm exec turbo run test:personal-inference --filter=@nessie/team-admin --filter=@nessie/api --filter=@nessie/worker --concurrency=1
```

Export an isolated migrated `DATABASE_URL`. The PostgreSQL suite stores encrypted original assurance custody, with no mirrored memberships or profiles. It prepares the delegated host and selecting editor independently, then verifies transaction consumption makes no upstream HTTP call. Revoked editor custody cannot borrow the healthy host, missing app factories and upstream outages do not grant authority, and replacement keys or parent epochs invalidate prepared receipts. Legacy bound bindings with no original editor identity require explicit selection; the immutable migration refuses reconstruction in place.

Binding Save and atomic private-agent creation prepare before their transaction and consume the exact original scope inside it. The worker additionally uses the canonical immutable `Run.authorizationOrigin`; a latest login, host owner or product-account link cannot substitute for the run requester. Claim/accept prepares a bounded existing candidate window before root/resource locks, then rechecks source, editor, run, current custody and private-input grants under those locks. Late queue arrivals wait for another poll. Receipt-only historical settlement retains its existing original attempt namespace and grants no new human operation.

The signed socket regression holds the original queued attempt through an
identity outage, returns 503 without closing the connection, and leases that
same attempt after recovery without changing the host epoch. Historical receipt
settlement continues through its existing purpose-bound path.

Signed personal challenge and delegation HTTP requests return 503 during an authority outage, before entering a mutation transaction. Invalid machine signatures remain refusals and never contact the identity service.
