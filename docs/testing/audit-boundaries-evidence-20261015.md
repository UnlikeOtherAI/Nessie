# Boundary remediation verification — 2026-10-15

Verification ran locally on Maxis, using the exclusive migrated
`nessie_audit_boundaries_20261014` PostgreSQL database on Fedora through the
existing SSH tunnel. Turbo concurrency was one and compiler heaps were bounded
at 5 GiB. Database credentials were neither logged nor stored in this checkout.

## Frozen integrated gate

Checkpoint `9119f964a` included reviewed integration `4bcf59476`.
Prisma generation and all 606 migrations completed successfully.

```sh
pnpm exec turbo run test:audit-boundaries --filter=@nessie/api --filter=@nessie/worker --filter=@nessie/admin --filter=@nessie/mcp-manage --concurrency=1
```

- API: 194 passed, three failed, zero skipped, 197 total.
- Worker: 16 passed, zero failed or skipped.
- Admin boundary client tests: seven passed, zero failed or skipped.
- MCP management: 11 passed, zero failed or skipped.
- Turbo: 40 successful of 41 tasks, 37 cached, 6m15.592s.

The API failures were retained in `boundary-final-current-tests.log`. The
revoked-team fake ignored its query predicate. The sharing fixture reused a
transport which correctly ended after denial. The Designer missing-team check
exposed a production defect: the no-selected-team UUID sentinel is truthy.
N43 catalogue reach and N42 recovery now use `isSelectedTeam` before resolving
connector reach; a missing selection cannot expose personal or organization
connector metadata. Existing valid-team and live-authority checks remain.

## Corrected focused gate and build

Production correction `973db15b5` and fixture follow-up `73e90ca12` were pushed.
The follow-up models a genuinely new connection, records transport end, refuses
writes after end, and checks that the old connection remains removed.

```sh
pnpm exec turbo run test:audit-boundary-recovery --filter=@nessie/api --concurrency=1
pnpm exec turbo run build --filter=@nessie/api --concurrency=1
```

- Corrected recovery, Designer catalogue and spreadsheet sharing: nine passed,
  zero failed or skipped. Final rerun: 36/36 Turbo tasks, 35 cached, 37.204s.
- Changed MCP management and worker dependencies rebuilt successfully during
  the first corrected run: 36/36 tasks, 33 cached, 1m29.603s.
- API build at the production correction: 36/36 tasks, 35 cached, 19.268s.
  The API compiler executed; the later change touched only the test fixture.
- Focused ESLint and whitespace checks passed.

The corrected gate preserves revoked membership, missing original proof,
missing team, authority outage, changed identity epoch, selected-team credential
override, valid metadata, sibling-team refusal, sharing and TTL revocation
assertions. The other 194 API tests were not repeated after these scoped fixes.
Document original-proof, TTL, replica, real HTTP/client EOF recovery and REST
catch-up cases passed in the frozen integrated gate.

Knowledge was not rerun: the workflow owner separately verified its current
15-case PostgreSQL gate, including native creation and shared-attachment policy
ordering, deleted/invalid owners, core rollback and native/core overlap. This
file records boundary-owned evidence, not a new independent knowledge pass.

## Limits and retained artifacts

Logs remain in the dedicated boundary worktree as `boundary-*.log`; preserve
them before worktree cleanup. The prior headless real-server callback fixture
passed with one synthetic Trello exchange, authenticated completion, fragment
clearing, trusted opener acknowledgement, fallback navigation and no page
errors. Its screenshot remains at
`api/node_modules/.cache/audit-boundaries-browser/trello-completed.png`.
That callback test did not use a live provider. No production capability-token
rotation was performed. Native components were unchanged and were not built.
The later N03 nullable-self-schema adaptation is outside these frozen inputs
and requires its owners' coherent consumer checks. Final integration, required
CI, PR delivery and tracker acceptance remain the integration owner's work.

## N42 original sweep fairness and error isolation

The focused follow-up ran on Maxis at frozen checkpoint `116227dac`, Git tree
`197dd80ed0a208cc60a0aabab476c98d4b174f25`, matching reviewed parent
`58989617b`. It used the same exclusive Fedora PostgreSQL database and preserved
port-55446 tunnel, exported database configuration, UTC and test encryption ring,
one Turbo worker and a 5 GiB heap ceiling.

```sh
pnpm exec turbo run test:app-recovery-sweep --filter=@nessie/api --concurrency=1
```

Two tests passed, zero failed or skipped. Turbo completed 36/36 tasks, with all
35 prerequisite builds cached, in 2m26.224s. The real PostgreSQL scenario took
134718.5858ms; the test runner reported 142370.0996ms overall. The persisted log
has a durable copy outside disposable worktrees at
`C:/Users/ondre/Projects/Nessie/.codex/audit-evidence/2026-10-15/boundary-n42-sweep-116227dac.log`.
Its SHA-256 is
`4f1ca450229f3a30afca6825d17ae80991d0fb519deaed1259029acd7fa4cb99`;
the original `boundary-n42-sweep-tests.log` remains in the dedicated boundary
worktree and has the identical hash.

The unchanged production loop in `api/src/services/app-connection-continuation.ts`
uses ID-ordered keyset pages of 200, catches each request's error independently,
then reports the first error after processing every page. The existing 201-ID
deterministic test proves traversal. The new database test additionally proves:

- Two independent old read failures cannot prevent the real 201st request from
  consuming its checkpoint and creating exactly one continuation.
- Every one of the first 200 still-waiting or failing request rows remains
  byte-for-byte equal to its original database projection through the assertions;
  the old run remains `waiting_input`.
- The next ordinary sweep retries all 200 retained requests and does not create
  another continuation for the later completed request.

The fixture preserves rows and emits organization/request/run identifiers on
setup or assertion failure; only the fully successful test cleans up its own
rows. No stuck product item was cancelled, deleted, or manually repaired to
make progress. Both scenarios passed without altering selected-team, original
actor, live-proof, or prepared-receipt rules. No production code change was
needed for this follow-up; source and fixtures are in `a93046500` and
`499c8d4db`. The API typecheck includes production source only, not these test files. This
follow-up changed no production source and ran no separate compiler or broad
test suite; its two focused runtime cases provide the test evidence.

After completion, the runner exited successfully and an exact-worktree process
check found no owned Node compiler, test, or server children. The compiler slot
was explicitly released; the database and SSH tunnel remain preserved.
