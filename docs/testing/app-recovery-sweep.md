# App-connection continuation sweep

The existing app-connection maintenance sweep owns callback recovery after a
worker parks. It traverses eligible requests in ascending ID pages of 200;
the next page starts strictly after the last ID. Still-eligible old requests
cannot monopolize the first page. Each settlement failure is isolated, and the
first error is reported only after all remaining candidates have been attempted.
Failed requests remain available for the next normal sweep. Settlement,
original actor authority, eligibility and continuation claims are unchanged.

## Focused verification

Export an exclusive migrated `DATABASE_URL`, `TZ=UTC` and the hosted fixture
encryption ring described in [the testing standard](../standards/testing.md).
Use concurrency one and the existing 5 GiB heap ceiling.

```sh
pnpm exec turbo run test:app-recovery-sweep --filter=@nessie/api --concurrency=1
```

The task runs only two cases, retaining normal dependency builds:

- `app-connection-sweep-boundary.test.ts` checks deterministic traversal of 201
  persistent candidates despite failure of the first candidate.
- `app-connection-sweep-postgres.test.ts` places a real continuation after 200
  retained requests, injects two independent earlier read failures, and checks
  checkpoint consumption and exactly one continuation. All 200 old rows remain
  unchanged; the next ordinary sweep retries them without duplicating the later
  continuation. Candidate reads are scoped to fixture organizations while
  retaining the production predicates, ordering and batch size.

The database fixture preserves its rows on setup/assertion failure, prints
organization/request/run identifiers, and always disconnects Prisma. Cleanup
runs only after every assertion succeeds. Never cancel, delete or manually
repair a failed product item to make recovery progress.

## Retained historical evidence

These exact two fixtures passed on Maxis with exclusive Fedora PostgreSQL at
checkpoint `116227dacab579060f36c77eaed686167c1f97e2`, tree
`197dd80ed0a208cc60a0aabab476c98d4b174f25`: two passed, zero failed or skipped;
36/36 Turbo tasks succeeded, 35 prerequisite builds were cached, 2m26.224s.
The PostgreSQL case took 134718.5858ms; the runner reported 142370.0996ms overall.

The raw log remains outside disposable worktrees at
`C:/Users/ondre/Projects/Nessie/.codex/audit-evidence/2026-10-15/boundary-n42-sweep-116227dac.log`,
SHA-256 `4f1ca450229f3a30afca6825d17ae80991d0fb519deaed1259029acd7fa4cb99`.
The original log and full historical source remain on the preserved
`fix/sol-audit-boundaries-20261014` branch/worktree evidence.

The delivery branch reconstructs only the sweep change and its verification
prerequisites on `3dfeb83bcd9004f288f56a52ee5dca3c453eef5c`. The historical
result is not a test pass for this new delivery tree. The combined delivery at
`826ba8af8507afc605962dce9140680ef5aaf675` subsequently passed this gate 2/2,
with zero failures/skips/cancellations, against a new isolated PostgreSQL
database with 604 migrations. See the [combined delivery verification](../plans/2026-10-15-remediation-recovery-delivery.md#combined-delivery-verification-2026-10-15)
for the frozen tree, raw log hash, resource release and other allocated checks.
Required CI and parent acceptance remain pending; no broader boundary,
document, identity or UI suite is implied by this task.
