# T03C recovery and qualification

T03C is not qualified for integration. Keep the historical executor pin
`5688c25c2d9cfa90cc9cf0d84de0403e95cbf0ed` until the remaining checks pass and
the coordinator reviews the implementation. Migration `04000` remains a draft.

## Source and recovery

The exclusive Maxis worktree is
`C:/Users/ondre/.t3/worktrees/Nessie/t3-8c00bf26`. Both repositories use
`t3/t03c-session-custody`, based on private integration
`25bc5e26e9c92053a2218340c785cb4083e3852d`.

Private recovery merged `58eb4eb5a6c419c25decc6d7336a1a600114c5e7` in pushed
checkpoint `b581e90e19453a3c8faa9cfb3d934824a2761950`. Public recovery used
`f5462b8ac8f3c2c359ac1f3bfcc2d7cc608e32d2`, whose original branch was
`t3/original-session-target-authority`.

Both patches and all 12 private and 15 public snapshot files were checked
against their recorded SHA-256 and byte lengths before restoration. All 27
files remain accounted for in this worktree, including the previously
untracked authority modules and draft SQL. No dependency outputs or
credentials were copied. The old failed checkout and original snapshot remain
untouched. The exact file inventory is retained in
`.artifacts/t03c/recovery-manifest.json`, copied from the coordinator's
`t3-7a4698a9/.artifacts/t03c-recovery-2026-11-08T05-33-13-510Z/manifest.json`.

The current code checkpoints are private
`07301f44049519b99f874a4a40dfc1af1e0746ad` and public
`fd8f1d49f9f3887c3e8d0e830e7664b3400d9844`. The private gitlink still names
the historical pin. The uncommitted draft migration SHA-256 is
`9a091bbed4f0e8b7a128f84415d9a419be56c758b0735fe9c6663b5a63a0976d`.
Its deploy-incompatible manifest entry is also uncommitted.

## Boundary changes

Signed `session_authority` requests prepare fresh captured human admission
outside locks and consume the original custody and selected admissions under
current connection/revision locks. Renewal changes only the validated lease
dates, lasts at most 30 seconds and permits consumption for at most five
seconds. Unknown-outcome commands also require an acceptance receipt.

The owning viewer route captures the requester's reference, exact admission
and requested-until time. A1 can read after A0 expiry/collection without
receiving control or renewal authority. Actions require the accepted control
carrier. Replacement or expiration of a viewer demand fences earlier frames.

Bound results publish only the validated text document. Extra metadata,
unselected results, sidecars and raw failures cannot reach persistence or
publication. Final result reads reconsume current authority; missing retained
scope refuses disclosure and attachment acceptance. Managed starts record an
immutable outcome only after a new request and confirmed host creation;
conflicts and unconfirmed creation remain uncertain.

The draft SQL permanently invalidates prepared target continuations when the
subject changes, even if restored before the next consume. Bound private
operation grants use exact product Admin assignments and UOA admission instead
of requiring duplicate local membership rows.

## Evidence and remaining work

All execution was on Maxis with an exported disposable `DATABASE_URL`, UTC,
concurrency one and compiler heaps capped at 5120 MiB. Each heavy job required
at least 12 GiB free. ChatterBox was unavailable; resource records are local in
`.artifacts/t03c/resources.log`.

Own frozen dependencies were installed with lifecycle scripts disabled. All
four audited private producers and Prisma generation passed. Disposable
PostgreSQL runs on loopback port 56583. The initial `t03c_custody` database,
corrected `t03c_custody_v2` and fresh `t03c_upgrade` are preserved. Both corrected
targets applied all 749 migrations. No old worker database was reused.

- `focused-2.log`: public 3/3; private 24/31, zero skipped. Seven failures
  exposed the old operation-grant membership trigger; no mirror rows were
  added to satisfy it.
- `focused-3.log`: public 5/5; private 31/32, zero skipped. The conflicting
  second-start rejection was corrected.
- `focused-4.log`: public 5/5 and private 32/32, zero skipped. Private
  typechecking found UUID inference, an unused import and nullable-role errors.
- `focused-5.log`: private 33/33, zero skipped, and executor-manage typecheck
  passed. This predates the final action/timeout cases and sidecar-GC guard.
- `worker-focused.log`: worker build and all four registered custody tests
  passed, zero skipped; 39/39 Turbo tasks completed. This used `t03c_upgrade`.

These runs exercised intermediate working trees. They do not qualify the
final two code SHAs above: the last public host-outcome change and private
action/timeout/sidecar changes still require the final-source rerun.

The focused commands use `pnpm exec turbo run test:executor-private-assignments`
with the named package filters and `--concurrency=1`; private/public type gates
add `typecheck`, and the worker run added `build`. Logs retain the actual
commands and task outcomes. These synthetic tests use real Prisma,
signed admission and command/control paths. Their start result is synthetic
daemon evidence, not proof of an installed public host executing the command.

API/old-schema upgrade checks, the final public/private rerun and scoped lint
remain pending. The next API launch was refused before execution because
Maxis had only 9.46 GiB free. Two later attempts also refused before execution
at 9.96 and 10.30 GiB. Other workloads were left untouched. No T03C heavy job
is running at handoff; the disposable PostgreSQL service and evidence remain.

Installed host qualification remains blocked by the absent Windows ACL helper
in this checkout. Native build/install was not authorized or attempted. No
real personal custody or retained personal history was used. The actual
bridge/host journey required by the frozen source review remains unclaimed.

Exact per-machine T3 catalog membership and ordering are unresolved. The
current command selector orders admitted rows by session UUID and has no
legacy/native admission producer. This is not catalog parity. The importer
and independent parity owners must close those gaps without weakening custody.
No importer, parity harness, UI, stats/token or general gateway work was added.
