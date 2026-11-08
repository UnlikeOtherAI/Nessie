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
