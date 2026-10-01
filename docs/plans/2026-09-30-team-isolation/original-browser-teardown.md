# Original temporary-browser teardown

This is a machine-only continuation of the existing temporary sign-in card
expiry. Its product home remains the original private card and browser viewer.
An expired card releases its waiting run and disables browser access locally;
only a confirmed stop of the captured provider session marks it released.

## Source producer

The native `BrowserPersonalAccessGrant` INSERT happens in `postAgentCard` inside
the genuine `run.execute` claim. A private trigger captures only that exact
claim's canonical Run/Task/Agent/Thread/Channel/Project projection, original
source grant and issuing human SID/generation. The existing core39 projector
checks private ancestry and executor ownership in the original job frame.
Grant user/run/agent/thread/Team must equal this projection and effective person.
The source grant must have an independently recorded human-session issuer;
agent/voice credentials, absent original bindings and unsupported ancestry
cannot manufacture that person. No actor/resume/browser JSON establishes it.

`security.browser_grant_origins` is private immutable metadata, keyed by the
actual grant UUID. It retains the native original run/task/agent/thread/channel/
project and executor digest, original claim/ref/fence, original source ref/fence,
human SID/generation, subject version, UOA subject/epoch, external org/Team and
original binding digest. Creation records actual backend/xid for its deferred
original-source commit check. It never stores provider bytes or a profile.
Existing grants are never backfilled from a current sign-in or newest job.

The viewer later activates a fresh no-context session with `runId = NULL`.
Its actual grant `sessionId`, original agent/thread, `requestedByUserId`, and
personal connection `userId` identify that session. Requiring the session run
to equal the waiting run would refuse the real producer. A non-NULL session run
is admitted only when it is still the exact waiting run; an adopted successor
cannot be a teardown target.

## Frozen intent and independent human admission

`prepareOriginalBrowserTeardown` is a DISPATCH zero-target command inside the
original `api_agent_card_expiry/temporary_login` sweep. Before any reduction it
locks the original receipt/target and captures the exact card→grant→waitRun plus
the proved grant origin, actual session→personal connection, actual opaque
Browserbase project/session handles, and exact `apiKeyRef` permanent mint and
bytes epoch. Historical or unproved references refuse. The opaque return is
`{ intentId, intentFence }`; it carries no person/Team/provider selector.

The provider project handle is the exact stored nullable value. New Browserbase
connections intentionally have no project handle; the original key resolves
their project. A NULL is retained and compared without deriving a replacement.
The actual provider session handle is always required.

`security.browser_teardown_intents` retains this frozen metadata, receipt
UUID/fence/nonce digest and original BOOT UUID/generation. It has a bounded
database-clock expiry no later than the original receipt/BOOT/source. The
intent never follows a changed session, connection, credential mint, bytes
epoch, source, or selected sign-in. One original sweep can prepare only one
intent. Exact retries reuse that intent while all original pins remain live.

`admitOriginalBrowserTeardown` is AUTH input consisting solely of this opaque
intent and the exact original sweep proof. Its fixed issuer is
`nessie.browser.teardown.v1`; bearer evidence is the captured intent-fence hash.
The private broker resolves that intent's original human SID/generation and
returns the strict `TeamAuthorityRecord` through the established original
Team-admission runtime. It exports no credential/provider/profile row. Fresh
UOA admission and confirmation resolve the same intent before/after the API
read; no replacement SID/family is selected.

`confirmOriginalBrowserTeardownAdmission` is DISPATCH input consisting of the
same intent and original sweep proof, signed by the independently fresh exact
original human control. It compares every original SID/generation/person/Team/
subject/UOA field and stores a short metadata confirmation lifetime. A copied
brand, another same-Team owner/admin, new sign-in or changed generation refuses.

## Fixed reduction and provider outcome

The original human calls `readOriginalBrowserTeardownTarget` with only the
opaque intent before reduction. Ordinary exact-Team/person RLS verifies the
original SID/generation and returns only the frozen session/connection IDs,
credential reference/mint/bytes epoch and nullable provider handles. A reduced
intent cannot hydrate this target. The human reads/decrypts that original
personal credential through ordinary RLS; DISPATCH receives no ciphertext
grant. Runtime retains that original provider client privately across the
await and never reloads the latest connection.

`reduceOriginalBrowserTeardown` is the separate fixed DISPATCH reduction. It
requires the same original intent/receipt plus its current independently fresh
human confirmation. In one transaction it sets exactly the captured open card
to expired, pending/active grant to expired/revoked, exact waiting-input run to
cancelled, and exact allocating/active session to releasing, clears its viewer
capability/origin gate, and records `expired_browser_login_card`. It leaves the
provider handle and `endedAt` intact. No arbitrary values/targets are accepted.

The original receipt remains unconsumed during provider IO; a private intent
validator recognizes only this exact fixed terminal effect and continues to
check the original BOOT, receipt lease/admission, source and DB clock. It does
not admit an ordinary mechanical content scope after its root revision changes.
Existing311 remains immutable. Its normal terminal receipt cannot be reused as
a312 intent, and ordinary expiry supplies no provider success assertion.

`assertOriginalBrowserTeardown` validates only the same opaque intent/proof and
current human confirmation, current releasing session/connection/mint/epoch,
actual provider handles and original source. It returns Boolean, checked before
and after the actual provider `endSession` await. `completeOriginalBrowserTeardown`
accepts only the fixed outcome `stopped` or `deferred`. `stopped` sets only that
session to released and its end time to DB now, then settles the original
receipt/intent. A provider failure uses `deferred`, preserves releasing state,
and never claims release. No missing-handle fallback invents a provider stop.

## API provider consumer

The existing API card-expiry loop calls the fixed original-browser service for
its actual temporary-login sweep variant. Other card variants use their existing
scalar reducer. The variant DTO carries no authority: the native intent still
requires that exact originally claimed temporary target and receipt.

Before reduction, the runtime admits the native original human independently,
reads the frozen target under ordinary private-person/Team RLS, and decrypts
only its `secret_browserbase_` bundle with the deployment browser-connection
purpose. It retains the resulting key and provider handle in a private closure;
provider adapters receive no human read capability or target resolver.

The actual Browserbase client sends its release request and polls terminal state.
Each HTTP await is surrounded by fresh admission of the same native original
intent and an independent signed UOA read. The runtime checks the original role
class as well; owner/admin management parity remains. Every continuation stays
outside human and sweep content scopes. Its retained control proof extends no
native lease: each fixed command validates the actual original SID/generation,
receipt, BOOT, source, key mint/epoch, target and database clock. After reduction,
only the private original intent can continue; no ordinary mechanical scope is
re-admitted for a changed root.

The explicit API provider cohort passes all six actual PostgreSQL assertions
on a fresh full lexical fixture from committed `9f325d753` with 546 migrations.
All five closed catalogues pass before and after the cohort; its children and
pools close, with zero remaining fixture connections. The production Browserbase
client sends the actual release and terminal-state requests. Only provider and
signed UOA HTTP responses are controlled; the queued producer, encrypted private
key, sweep, native sources, independent signature and persisted effects are real.

The cohort proves confirmed release, unconfirmed release remaining releasing,
original-person/Team isolation, owner/admin management parity, and refusal after
SID retirement, generation change or held-await UOA role loss. Runtime source
validation passes ten tasks and the connected API check passes seven. The
CI-runner suite passes 23 assertions; the selected CI/dependency suites pass 39
in total, with zero failures, cancellations or skips. CI and the local runner
finish this explicit provider cohort before overlapping ordinary writers.
This is controlled-provider database proof, not live-provider or deployment proof.

## Lock and clock obligations

All commands acquire the same original Team metadata advisory lock, original
sweep target/receipt/BOOT, original grant-origin/source/session binding, human
SID and stable subject, then actual card/grant/run/session/connection/secret
metadata rows in a fixed order. The same exact source and expiry are rechecked
after waits and at deferred commit using `clock_timestamp()`. Binding, UOA and
subject changes serialize against publication; credential/pointer changes
serialize or refuse. Private source cardinality uses the existing Team lock.
No statement-start timestamp or expiry delay is writer/source settlement proof.

Serving logins receive only fixed metadata RPCs. Private NOLOGIN owners receive
the scalar columns needed for these exact effects and row locks; no queue body,
card spec/resumeState, credential ciphertext, arbitrary table/name or effect
JSON. Catalogue registrations cover every new table/function/policy/ACL after
each immutable correction.

## Required proof

Use a fresh owned full lexical fixture. Prove genuine original job capture,
independent original human admission and the real no-context session positive;
preserve private card/provider bytes; refuse sibling Team/person, owner/admin,
copied/wrong intent, legacy grant, source generation/subject/UOA change,
replacement SID/session/connection/ref/mint/bytes, adopted successor, unsupported
job, settled or expired receipt/BOOT, and direct private reads. Witness real
row-lock waits plus natural DB-clock expiry at capture, reduction and completion.
An actual failed provider callback leaves releasing; only a pinned successful
outcome releases. Root owns provider-call wiring and its held-await evaluation.

The source and formal DTO/lock contract are approved. The four corrections
are published as an independently proved browser database tranche. The final
owned lexical fixture, built from committed `eecda890d` plus only these four
explicit draft overlays, passes all 183 foundation assertions, including 23
browser assertions, all five catalogue checks and both ordinary MCP terminal
transactions within their unchanged ten-second bound. Its focused scalar
maintenance cohort also passes all seven assertions, with no skipped database
cases. The original browser source renews beyond its first admission window;
observed native lock waits prove expiry rollback at capture, reduction and
completion. Private provider bytes remain unchanged.

The follow-up historical cohort exposed a database-collation difference in the
ordering of set-valued source metadata. The source-only correction preserves
the exact native snapshot array, serialization and signed staging comparison;
only a detached graph copy is sorted. Its twelve pure unit assertions pass.
The current historical rerun passes six assertions, including native snapshots,
strict operator preview and the audit checkpoint; seven remaining or dependent
assertions fail. The separate candidate `180040` private-binding correction is
installed on the owned rehearsal with all five catalogues passing, but actual
activation remains blocked. The preserved first failure was PostgreSQL `42P01`
for `projects`: the archived-board guard inherited the offline stamp's restricted
search path while using unqualified project/board references. The narrow forward
qualification preserves all other function attributes and passes all five
catalogues; the historical rerun now reaches the confirmed `P0001` reason
`BOARD_ARCHIVED` in that original guard. The corrected ordinary-private-history
initializer no longer emits its earlier refusal, but the focused binding test
was cancelled at the existing 60-second cohort bound and has no passing result.
Both remain release blockers. An unrooted personal assistant is
quarantined until its historical home can be proved; no sibling Team is adopted.

The initial Learning run reached no useful model SQL because this worktree's
generated client lacked all eight newly acquired Learning delegates. After
generating the current schema in this worktree's own dependency directory, the
sequential retry passes all seven actual PostgreSQL assertions with zero skips,
including original-person/Team privacy and committed SID revocation. Completed
foundation evidence and the owned fixture are retained. This is database proof
only. The controlled-provider continuation above is separately proved; final
historical activation, live-provider evaluation and deployment remain separate
gates.
