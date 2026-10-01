# Protected CI fixtures

The test, historical upgrade, mock-LLM and multi-instance jobs now use owned
`nessie_team_isolation_db_ci_*` databases instead of serving through the
PostgreSQL service administrator. This is a machine-only test facility. Its
doorways are the existing required CI checks and `scripts/ci-tests.mjs` locally;
the provisioning and credential boundary are specified in
[the testing standard](../../standards/testing.md#ci-with-isolated-databases).

## Source decision and self-review

The offline provisioner reads only committed HEAD migration bytes through Git,
records exact SHA-256 checksums, and refuses drift, holes, unfinished or rolled
back baseline metadata. The historical fixture restores the published compressed
baseline and reproduces the original orphan before replay. It validates the
orphan detachment offline, then provisions the five actual serving classes and
installs the original deployment signer and explicit local authentication mode.
No identity, session, admission or original claim is manufactured by this step.

Credentials and the signer are private files outside the checkout. CI publishes
only the fixture file path. Static configuration validation requires one exact
database across all five role URLs, a separate migrator, and coherent signer,
audience and key ID. Live checks authenticate each login independently and check
its actual database OID and closed catalogue. The local runner requires distinct
complete API and worker fixtures. It never substitutes only a content URL.

Build and smoke/tool children receive the serving projection with offline,
administrator, PG and alternate-fixture material removed. Explicit Node test
parents may load only their own offline fixture for setup. Failed suites remain
failed: all local groups finish/report, and a bounded process deadline terminates
the owned process tree without changing the verdict. Direct script legs report
TAP diagnostics. Startup cleanup releases mock/proxy servers and pipeline
resources when initialization rejects, including a dynamic import failure.

The twelve required check names, path scopes, Turbo cache/build ordering,
browser suites remaining local, and exact-SHA deployment behavior are preserved.
Advisory chaos retains its documented advisory status and receives a separate
protected fixture. No tests, source gates or restricted grants were weakened.

## Verified tier

At prerequisite `e893b563a` (reviewed root `8d73153fa`), the owned historical
upgrade fixture replayed all **532** published migrations with recorded digests,
proved orphan detachment, and passed all five serving catalogue checks. The
final actual PostgreSQL boundary suite passed **7/7**, zero skips: separate
serving logins, migrator and mixed-role refusal, unadmitted content denial, and
the actual serving-child environment boundary. Restricted-wrapper Prisma schema
validation passed. Earlier fresh empty API/worker fixtures also passed lexical
replay and all-five checks.

The combined root deployment/runner/scope checks passed **64/64**; the focused
fixture/runner subset passed **23/23**, both with zero skips. Focused ESLint and
the current worker's **31/31** dependency builds passed. Process cleanup proof
includes a real stuck child and SIGTERM-ignoring descendant with no heartbeat
after the deadline.

These checks prove fixture provisioning and runner composition. They do not
prove all protected product suites or a backend release.

The replaced `api/scripts/upgrade-smoke.mjs` also exercised fresh generated-client
application queries, including indexed Message-to-Thread relation traversal and
core Run/TaskEvent/AuditLog shapes. That application-upgrade cohort remains
unproved by the boundary suite and `prisma validate`. Its owning follow-up is the
API's genuine original admitted startup/application-upgrade fixture after the
approved startup320 seam. User/Organization global serving counts stay refused;
the old script remaining on disk is not a passed check.

## Remaining failures, preserved

- The actual worker database shard emits legacy fixture failures for direct
  `Organization`/`User` writes under SQLSTATE `42501`. Representative producers
  are agent concurrency/window fixtures, mailbox/peer fixtures and the
  DeepWater watch fixture. Their local profile/member/inverse-Team assumptions
  require genuine original-source fixture refactors, not serving superuser.
- Local `@deep/agent` contains source but lacks its installed `dist` artifact;
  frozen offline install did not restore it. Room/crash and mock-LLM smoke fail
  that import. The diagnostic worker shard reached test 184 before failing its
  explicit 120-second process bound; it has no completed full-suite count.
- Multi-instance source still uses legacy password bootstrap and global
  organization/profile queries. Its protected positive and advisory chaos
  positive are unproved; the wrapper supplies no migrator to make them pass.
- Global Markdown structure lint reports the separately owned foundation
  implementation journal at 1013 lines against its 1000-line cap. This tranche
  does not modify that journal.

Durable evidence must be copied before worktree cleanup. The owned `tmp/` logs
are `ci-upgrade-fixture-current.log`, `ci-upgrade-boundary-final.log`,
`ci-upgrade-schema-current.log`, `ci-protected-root-current.log`,
`ci-protected-owned-final2.log`, `ci-protected-lint-final.log`,
`ci-worker-db-cleanup-current.log` and `ci-protected-smoke-current.log`.
They contain metadata/diagnostics, no credentials or signer bytes.

## Native private-file continuation

The former Windows mode exception is replaced with native current-SID owner and
access-rule validation. Provisioning protects directory inheritance, then creates
each file exclusively and verifies its current-SID owner and ACL while still
empty. Only then does it write credential bytes. This handles Windows tokens
whose default new-file owner is a group without granting that group access.
Private reads refuse another allowed SID or unavailable native tooling. Creation
refuses existing files and exposed parents. The native process receives only
system paths and its exact file target.

The initial native run identified the default-owner mismatch; its failing
positive is preserved in `ci-windows-native-acl-2.log`. At pushed `affd25a18`,
the corrected writer passed **9/9** native checks with zero skips on Minis,
using Node 24.17.0 and Windows PowerShell 5.1. Actual Users read ACEs on the
fixture and signer, a widened parent, replacement, unavailable native tooling
and checkout containment all refuse. The native cohort refuses other platforms
instead of skipping ACL validation. This is filesystem proof, not a Windows
database, desktop or product-flow claim.

The same source passed **25/25** POSIX fixture/runner checks and focused lint.
Its actual PostgreSQL boundary regression passed **7/7**, zero skips, on the
owned published-532 CI fixture. Logs are `ci-private-writer-posix.log`,
`ci-private-writer-lint.log`, `ci-windows-native-acl-3.log` and
`ci-native-followup-boundary.log`. The boolean-only owner diagnostic is
`ci-windows-owner-probe.log`.
