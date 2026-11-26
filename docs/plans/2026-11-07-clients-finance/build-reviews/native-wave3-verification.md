# Native workflow integration verification

All twenty wave-3 source handoffs have been integrated into t3/client-finance-discovery.
Source integration does not establish legal issuance, financial acceptance, rendered-flow
verification or migration admission. Central acceptance boxes remain unchanged.

## Maxis source run 11

Revision: cbde88e52026ab6bdaa422da167852a8a79fcb94.
Host: Windows Maxis. Prisma 6.19.3 validate and actual generated-client creation passed.
The preceding fc1cfaf55cba52e87bee0fac69e9a5480e5acd08 validation refused two scoped
one-to-one relation keys; the parent schema and unapplied integration candidate add them.

The integrated Turbo typecheck ran with one compiler and 5 GiB maximum heaps. Its
PowerShell launcher treated the Turbo stderr banner as NativeCommandError and lost
the combined stream. Retained package task logs independently show admin typecheck
failed on fixture branded IDs/read-only events, an impossible credit calculation branch,
and optional indexed values. The parent fixes those source errors and replaces the
launcher with a Node controller that records both streams and exact exit status.
No whole-graph source check pass is claimed from run 11.

The source evidence directory is
D:/BuildArtifacts/nessie/clients-finance-build/cbde88e52026ab6bdaa422da167852a8a79fcb94/integrated-source-11.
Native apps were not built: their own source/build/dependency inputs remain unchanged
under the recorded native input audit. No database suite, SQL candidate application,
manual Finance flow or PDF visual acceptance is claimed by this source run.

## Maxis source run 12

Revision: 4d1d43351fdd0ea1e6c916dba3dedb12c5af0e03. The Node controller retained
both streams and exact exit status: Turbo exited 2 after 296419 ms, with 56 successful
tasks of 71 planned (20 cached). Admin had one remaining fixture import-resolution
error: executor-protocol is not a direct admin dependency. The fixture now imports
the branded ID schemas from the existing schemas re-export. No dependency or native
build-input expansion is introduced. The full source graph has not passed.

Evidence: D:/BuildArtifacts/nessie/clients-finance-build/4d1d43351fdd0ea1e6c916dba3dedb12c5af0e03/integrated-source-12.

## Maxis source run 13 and focused lint

Revision: dbff17325b7a5f505c90b9cf88ed0b028acc0a3b. Turbo exited 2 after 318402 ms:
63 successful tasks of 73 planned. Admin found the settlement route factory was
receiving the document summary's reviewed_association filter instead of the owner's
economic_debtor filter. The typed port and owning route now preserve the latter
explicitly, as its existing user-facing explanation states. No whole-graph pass.

At the same revision lint:navigation-surfaces passed: 219 paths, 156 surface rows,
11 seeded shadows, zero dead rows, seven prerequisite/route-action tests passed with
zero skips. lint:translations refused 26 literal concatenation prefixes interpreted
as complete leaf keys. The parser now checks actual subtrees and retains static-leaf,
missing-prefix and all-locale completeness checks; three regressions were added.
The repair and complete translation gate await source run 14.

## Maxis source run 14 and SQL probe 15

Revision: 193b389e52ce5a9638a031943d6803dcf0b54a1b. Full continuation typecheck
completed with exit 2 after 947498 ms: 82 of 85 tasks succeeded; API typecheck and
worker build/typecheck refused branded runtime IDs, inferred access arrays, unsafe
generic replacement casts, unchecked legal indexes/clock rows and a removed sequence
validator import. Repairs preserve the original authority carrier and use actual ID
parsers, explicit types and guarded indexes. Full source acceptance remains pending.

The nine selected pure suites ran 67 cases: 61 passed, six failed, zero skipped.
Failures exposed explicit undefined keys in partial issuer commands (including their
strict JSON hashes), property-order comparison in the action journal, an invalid
opaque-user fixture value where a UUID is required, and the stale operation-ID port
expectation. Repairs omit missing issuer properties, compare canonical parsed journal
values, fix the fixture and assert the new actual operation-ID URL.

The complete lint:translations gate passed. All 23 translation-parser cases passed
with zero skips. Navigation evidence remains the passing run recorded above.

SQL probe 15 applied all 750 canonical migrations and checked pristine baseline drift
in clients_finance_native_193b389e52ce_15, then failed the original legal-lifecycle
candidate at position 9180 with PostgreSQL 42601. All native candidate DDL rolled back;
the cluster stopped normally. The database and failed source remain intact. The parent
adds native-legal-lifecycle-r2 with only CASE expression parentheses; that revised file
is unaccepted until the next real probe. No native canonical migration or DB suite
pass is claimed. Evidence directories at the same revision are integrated-source-14
and native-sql-probe-15 under D:/BuildArtifacts/nessie/clients-finance-build.

SQL probe 16 at 285b85743abcefd73f11686abe89679fe0b5654e passed the revised legal
file, then PostgreSQL refused the original artifacts candidate at position 898 with
42601: its first function has a single-dollar quote pair. All candidate DDL rolled
back and the cluster stopped; clients_finance_native_285b85743abc_16 remains preserved.
The parent artifacts-r2 candidate restores only the matching dollar-quote pair. Its
new hash and all nine files still require an actual subsequent probe.

## Passing Maxis source run 15

Revision: 285b85743abcefd73f11686abe89679fe0b5654e. The complete continued source
graph passed: 85/85 build/typecheck tasks, including the real generated-client API
compilation and rebuilt worker. The nine selected pure suites passed all 67 cases
with zero skips; Turbo reported 23/23 tasks. The full lint:translations gate passed,
and all 23 parser cases passed with zero skips. Runtime: Windows Maxis, one compiler,
maximum package heaps 5 GiB. Evidence: integrated-source-15 under the exact revision
in D:/BuildArtifacts/nessie/clients-finance-build.

At b638311f6ebe9309d6c1b88a0ed1305d2a8a3958, Git confirms api/src, admin/src,
worker/src, shared schema/runtime source and the Prisma datamodel are unchanged from
that passing revision. Later changes add retained SQL syntax revisions, a shared
actual-waiter test fixture and the bounded setup gate. Those new database cases and
revised SQL still need actual execution. This source pass establishes no SQL commit,
database race, browser flow, PDF visual or legal-effect acceptance.

## Maxis SQL probe 17

Revision: dd4e64b1f7da2b8db0cb4801cd4d390c2f8e5e1d. PostgreSQL 16.15 applied all
750 canonical migrations, then reached artifacts-r2 in the candidate transaction.
It refused position 11385 with 42601: the MIME comparison needs its CASE expression
parenthesized. All native DDL rolled back; the cluster stopped normally and
clients_finance_native_dd4e64b1f7da_17 remains preserved. Evidence: native-setup-17
under the exact revision in D:/BuildArtifacts/nessie/clients-finance-build.

The separate artifacts-r3 candidate retains the earlier quote repair and adds only
those CASE parentheses. SHA-256: ef59436ec65c0bdec43d2010081603ad751dc59a808e2959e3db41f27438d437.
It remains unaccepted pending actual execution; no database suite ran in probe 17.

## Maxis SQL probe 18

Revision: 700d1e6c645e8554114c55f5d224931aa5c6b879. All nine exact candidate files,
including artifacts-r3, executed successfully in PostgreSQL 16.15. The rollback
probe verified all 25 native tables and removed them. A second atomic installation
committed only in clients_finance_native_700d1e6c645e_18 for subsequent test setup.
No canonical migration or financial admission was installed.

The post-install drift gate refused five additional FK/index naming differences
against the retained pristine baseline. There were no other additional drift lines.
It stopped before any setup test. That database, both drift reports and the exact
candidate hashes remain under native-setup-18 at the recorded revision on Maxis.
The cluster stopped normally.

The separate integration-r2 candidate retains all prior guards and renames only
those five PostgreSQL-truncated keys to the Prisma names. SHA-256: 7cb505769d84eb77bf48cba1c752a5f5a0a1560f5f9b855f1a2d56d2c89a79bd.
Its execution and the setup gate remain pending.

## Maxis SQL/setup run 19

Revision: 5011289f5c5ec1d6f68556cb2ee4bc6f4b5db8cc. All nine revised candidates
passed actual PostgreSQL execution and rollback, followed by atomic test-only
installation. The post-candidate Prisma diff equals the pristine canonical baseline
exactly; the five additional key-name differences are gone. The isolated database
is clients_finance_native_5011289f5c5e_19. This is not canonical migration admission.

The real Turbo setup gate ran 16 cases: 13 passed, three failed, zero skipped. Both
first-setup namespace/reconciliation cases and the case-variant UUID actual-waiter
case passed. The three failures were missing required actionContext.requestId in
positive attribution/successor/sibling fixtures, before the intended assertions.
The parent adds trace IDs to those fixtures and the same stale constructors in
the upcoming fence, association and issue suites; no authority or production
validation changes. Rerun remains required. Evidence: native-setup-19 under the
exact revision on Maxis.

## Maxis authority run 20 and fixture lint 21

Revision: 9232ac880faadc66b8e171f4e59c5be6d2caf2ad. The setup rerun passed all
16 cases with zero skips. The commit-fence gate ran 65 cases: all 15 real issuer
kernel races passed, while 50 runtime/local cases failed. The first 30 failed
because the standard-channel fixture omitted its required slug; failed fixture
construction then leaked Prisma clients and exhausted the 30-connection cluster
for the remaining 20. No runtime fence acceptance follows from that run.

The parent supplies the canonical channel slug and guarantees Prisma disconnect
on failed fixture construction and failed teardown. It preserves failed data and
keeps the existing connection ceiling and overlap assertions. Exact-config lint
found three 124/126-character lines in the preceding trace-ID repair; those lines
are split. Both the authority gate and focused lint require another execution.
Evidence: native-authority-20 and native-fixture-lint-21 under the exact revision
on Maxis. The retained test cluster stopped normally.

## Passing Maxis commit-fence run 22 and fixture lint 23

Revision: 5e161b8f4f166712290a88b3bf3f41a57e2eee0e. All 65 commit-fence cases
passed with zero skips through Turbo; 41/41 tasks succeeded. This includes the 15
issuer-kernel races, both actual runtime actor variants, cancellation/pause/terminal
and tool-policy withdrawal, custody/pilot/policy changes, shared holders, original
routing capture and unbound membership changes. Runtime probes use the documented
synthetic project sentinel; no agent financial-output admission is inferred.

Exact-config ESLint also passed all five repaired fixture/test files with zero
findings under a 256 MiB heap. Evidence: native-fences-22 and native-fixture-lint-23
under the exact revision on Windows Maxis (Node 24.19.0, PostgreSQL 16.15). The
retained cluster stopped normally.

## Maxis access regression run 24

At the same revision, 23 of 25 access cases passed with zero skips. Two older agent
read assertions expected policy_denied, but the mandatory unsupported-source guard
correctly refused first with disclosure_unrepresentable. The parent now tests
current view policy independently through real access preparation and retains the
source refusal before reader work, both before and after view grants. This changes
no production guard or grant. The policy gate did not run after the access failure;
both require the next run. Evidence: native-access-policy-24 at the exact revision.

## Maxis access/policy run 25 and access lint 26

Revision: d60c4f36c6357d4330e0c24fd4b7d7beffebb4bf. All 25 access cases passed
with zero skips; focused ESLint passed the repaired access suite. Policy discovery
ran 11 cases: eight passed, three failed, zero skipped. Its explicit oracle still
listed 13 native pairs, omitting the already-integrated finance_invoice/edit pair
required by disputes. Production discovery and the shared form already expose the
correct 14 pairs. The parent updates the five API/admin expectations and policy
guide, retaining independent grants, deny/approval/scope checks and adding an exact
route assertion that only finance_invoice offers native Edit. No grant is seeded
and no production policy behavior changes. Rerun remains required. Evidence:
native-access-policy-25 and native-access-lint-26 under the exact revision on Maxis.

## Verification presentation

The user waived screenshots for this work on 8 November 2026. Screenshot pairs are
not a delivery prerequisite for this run. Actual user-flow and rendered/browser
verification remain separate required evidence; none is claimed by the SQL, unit
or database suites above.

## Passing Maxis policy run 27 and lint 28

Revision: c68610c434edcfc41dce8d7efb84ffec7239243f. The complete policy gate passed
all 11 API cases and four admin form cases with zero skips (44/44 Turbo tasks).
The separate local-only UI gate passed all five JSDOM cases with zero skips
(15/15 tasks): all 14 policy pairs, translated labels, selected-team POST, action
switching, independent owner/admin denial/retry and retired-team/member refusal.
These are component interactions, not a real authenticated browser journey.
Exact-config ESLint passed all five policy test files under a 256 MiB heap.
Evidence: native-policy-27 and native-policy-lint-28 at the exact revision on
Windows Maxis. Node 24.19.0, PostgreSQL 16.15; the retained cluster stopped normally.

## Current bounded verification and remaining admission

The retained passing results are SQL execution/rollback and no added Prisma drift
(run 19), setup 16/16 (run 20), commit fences 65/65 (run 22), access 25/25
(run 25), policy API/form 15/15 and local UI 5/5 (run 27), all with zero skips.
Source bytes under api/src, admin/src, worker/src, shared schema/runtime and the
Prisma datamodel remain unchanged from the passing 85-task source revision
285b85743abcefd73f11686abe89679fe0b5654e. No unrelated compilation or native build
was repeated for these SQL/test/documentation repairs.

The original failed candidates/databases remain preserved. No canonical native
migration, financial effect or central acceptance box was enabled. Prepare/finalize
writers and receipt/action dispatch, finalization-based financial prefixes, actual
source-policy fences/retention custody, artifact exclusions and real authenticated
browser/PDF flows still require integration and verification. A final PR remains
withheld until those prerequisites pass; screenshots are waived for this run.
