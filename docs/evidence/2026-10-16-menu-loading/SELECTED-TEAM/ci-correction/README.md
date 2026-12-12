# CI expectation reconciliation

CI run `38961530228`, job `117177822952`, found three stale test contracts. The
Finder test expected the previous error-only tree guard and direct selection hint;
it now requires the accepted pending/error guard and empty-versus-selection hint.
The direct UOA reader inventory removes the exception for directory refresh now
using the canonical reader. The entitlement test now checks that a scope change
removes the old disk snapshot, then saves only newly entitled data under the new
scope. It preserves the intended no-empty-file policy rather than changing runtime.

The focused Turbo command in [verification.json](verification.json) passed 37 tests
(20 Documents, 9 entitlement, 8 runtime), zero failures/cancellations/skips, 12 tasks,
9 cached. DATABASE_URL was exported to the isolated test database; these selected
unit/source tests do not establish additional database coverage. No production,
locale or rendered behavior changed, so prior rendered proof remains applicable.

The first local attempt exposed a second stale hint oracle masked by the earlier
guard failure. The second caught an edit-transport encoding error in an unchanged
catalog expectation; the original UTF-8 literal was restored. Both logs remain
diagnostic; only `focused-final.log` is passing proof. CI failure excerpts retain
its source URL; the complete fetched CI job log remains in the local diagnostic
folder. Required final-head CI remains a separate gate.

Final static checks passed: scoped ESLint for the three corrected tests, all seven
translation catalogs, and Markdown structure across 925 tracked documents.
