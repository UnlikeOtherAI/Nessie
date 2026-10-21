# Windows custody job membership observation

This bounded test-only correction starts from
`a8a7278850eacde6d8317bfdbbb659f3c3aae06a`. Windows Native job
`116510453941` in Desktop CI `38760547835` ran the service crate with
58 passed, 1 failed, 0 ignored and 0 filtered. The failure was the final
clearance assertion in
`custody::tests::independent_job_membership_refuses_live_unknown_children_and_recovers_without_stopping_root`,
after the unknown child's `kill()` and `wait()`. The original log did not
print the final job membership, so it does not establish the precise remaining
kernel reference or a production permission defect.

## Contract and diagnosis

Windows documents process termination signalling separately from process-object
destruction: a wait can establish termination while handles still retain the
object. External `TerminateProcess` itself starts termination asynchronously.
See [TerminateProcess](https://learn.microsoft.com/en-us/windows/win32/api/processthreadsapi/nf-processthreadsapi-terminateprocess)
and [process termination](https://learn.microsoft.com/en-us/windows/win32/procthread/terminating-a-process).
The job's [process-id list](https://learn.microsoft.com/en-us/windows/win32/api/winnt/ns-winnt-jobobject_basic_process_id_list)
is a distinct query of associated processes; no cited contract makes child
termination wait an atomic proof that this list is already root-only. Job
[accounting](https://learn.microsoft.com/en-us/windows/win32/api/winnt/ns-winnt-jobobject_basic_accounting_information)
also distinguishes termination from outstanding references. Accounting alone
does not substitute for the exact process-id list used by custody.

The original test kept its waited `Child` owner in scope and immediately
asserted job clearance. The observed failure is consistent with that lifetime/
observation gap; native execution is still needed to validate this correction.
Production `job_members`, complete-list checks and `host_members_cleared`
remain byte-for-byte unchanged and continue to refuse any extra job member.

## Test synchronization and ownership

The test retains its initial exact single-root membership and successful
clearance assertions. It explicitly confirms the unknown suspended child is
alive before asserting refusal. After terminating/waiting that owned child,
it closes the child owner and observes the **actual kernel job list** until it
is exactly the retained root pid. The deadline is five seconds with a 10ms
observation cadence; elapsed time never grants clearance. A query error or root
exit fails immediately. A timeout prints job name, root/unknown ids and final
membership.

Only after root-only membership is observed does the original
`host_members_cleared` assertion run once, followed by the original root-alive
assertion. The production predicate is not retried, dead pids are not ignored,
and no permission/ownership rule changes. Both suspended test processes have
RAII cleanup through their exact owned process handles, including panic paths;
there is no process-name enumeration, job-wide termination or unrelated process
cleanup. The unique named test job remains held until its scoped children are
cleaned up.

## Smallest native verification — not yet run

After parent review/integration, Boundary's release and fresh combined capacity,
run the single Windows service case on Maxis through normal Cargo:

```powershell
cargo test --locked --manifest-path executor/service-windows/Cargo.toml --bin nessie-executor-service custody::tests::independent_job_membership_refuses_live_unknown_children_and_recovers_without_stopping_root -- --exact --nocapture --test-threads=1
```

This is one selected native case, not a repeated service suite, desktop bundle
or MSI build. Preserve its actual executed/filtered totals, full output and
final membership on failure. Do not rerun unchanged server/63-case/UI suites.
No native compiler, test, installer, server, database or browser has run for
this source checkpoint. The later allocated attempt stopped at prerequisite
discovery as recorded below; no allocation is retained.

## Source checks and retained evidence

The installed standalone `rustfmt --edition 2021 --check` passed for the edited
test file after correcting one wrapping suggestion. Only the formatter ran;
Cargo, rustc and the fixture processes did not. `git diff --check` passed.
Source review preserved the root-only equality, live-child refusal, final
clearance and root-liveness assertions, and verified production custody/process
code, Cargo inputs and Desktop CI remain unchanged. The test file is 125 lines.

The original complete failure remains outside the checkout at
`C:/Users/ondre/.codex/audit-evidence/identity-readers-delivery-20261015/ci-38760547835-116510453941-complete.log`,
SHA-256 `FD783F5BFC5C72A24DA193F63981CAE424E9AE200E1DD23F82403241EB6AB34D`.
The initial formatter-only diff is retained as
`windows-custody-membership-format-check.log`, SHA-256
`A9D86C2EFE63A1538C6747A550F1B9A546CAC0257A9F702F0F93EDA852CB6FF1`.
Neither the cancelled delivery run nor pending CI/Desktop runs are passing proof.
The source-check manifest `windows-custody-membership-source-checks.json` in
the same external directory has SHA-256
`9B2C9FE10BFD6E42307F2E714A1067184DCDDDB56C579FA64D1732669AF16199`.
Original branches, 605/606 databases, SSH 55446/55456 and all failed logs remain
preserved. No runtime allocation is held by this source task.

## Allocated native attempt — blocked before Cargo

On 2026-10-15 the parent allocated the single exact case on Maxis after
Boundary's release and a fresh capacity check. Reviewed source
`3b415cabb495bae272f3e0715de6cb710a498b66`, tree
`e11850191a33f27d1ac47cf5c46f8312b15c2333`, was clean and pushed with
diff 0 at STARTACK. The intended limits were `CARGO_BUILD_JOBS=1` and one
test thread; Cargo was never launched, so no compiler flags were applied.

Bounded read-only toolchain discovery found installed stable Windows
`cargo.exe` and `rustc.exe`, but no discoverable MSVC linker or Windows SDK:

- `cl.exe` and `link.exe` were absent from PATH; `vswhere.exe` was absent.
- Both normal Program Files Visual Studio roots and `C:/BuildTools` were absent.
- The normal `Windows Kits/10/Lib` directory was absent.
- Both Visual Studio SxS VS7 registry locations and Windows Kits Installed Roots
  registry key were absent; the repository had no `.cargo` override configuration.

The Windows build guide names MSVC as a normal prerequisite. Under the explicit
instruction to stop on unavailable native prerequisites and make no toolchain
changes, the attempt stopped here. No installation, alternate compiler/host,
lockfile edit, native compiler, fixture process or test execution occurred.
There is no native compiler/test stdout/stderr or exit code: neither process
was started. **Executed cases: 0; ignored and filtered totals were not emitted.**
The target remains unvalidated locally; neither this block nor a future single
case pass establishes stable flakiness elimination.

ALL-CHILD release was sent at **16:03:14.3626495Z**, before evidence edits.
Native roots were `[]`; owned-path Cargo/rustc/link/cl/test-binary/cmd checks,
the exact test command, prior wrapper PID creation times and recursive
descendants had remaining `[]`. SSH 55446 (PID 35564) and 55456 (PID 50340)
were still listening with the original command lines. Both 605/606 databases,
original branches and all prior failures remain unchanged. No allocation is held.

Durable prerequisite/release records in the same external evidence directory:

| Artifact | SHA-256 |
| --- | --- |
| `windows-custody-native-prerequisite-3b415cabb.json` | `315CD50FCED366091BDEAB7DE8222E887946C0CD956A90EEE0FA7CE5D9D7836D` |
| `windows-custody-native-release-3b415cabb.json` | `46191EF479090551577051D6683A7B416E47F62460DBA2C50F9E15DB2E0F05A0` |

Evidence self-review distinguishes prerequisite discovery from a failed native
case, retains the original CI failure and makes no passing acceptance claim.
Only this guide changes after the frozen attempt; test/production/Cargo inputs
are unchanged. A compatible normal Windows build environment and a fresh
parent allocation are required before the exact-case command can run.

## Accepted Windows CI evidence

Desktop CI run `38765145770`, Windows Native job `116526502441`, completed
successfully at exact source `3b415cabb495bae272f3e0715de6cb710a498b66`.
The parent retained and read the complete job log. Its normal service-crate
step executed 59 tests and explicitly reported
`custody::tests::independent_job_membership_refuses_live_unknown_children_and_recovers_without_stopping_root ... ok`.
The service result at 2026-10-15 16:13:08Z was **59 passed, 0 failed, 0 ignored,
0 measured, 0 filtered**, finished in 5.92 seconds. The full required Windows
Native job subsequently passed, including its installer checks.

The complete external log `ci-38765145770-116526502441-complete.log` is
246471 bytes, SHA-256
`A6F4CF4F71D7925E66C15CC73C8FE887B797554703AA71E14426F1C9C40AFA43`.
This is proof from the existing automatic Windows CI run, not a local Maxis
execution or a repeated manual suite. The local prerequisite block and original
58-pass/1-fail run remain preserved. One successful run does not establish that
the test can never be flaky.

CI run `38765145247` and Desktop CI run `38765145770` passed all twelve
required checks on that head. PR1341 merged at 2026-10-15 16:30:08Z as
`746d139e8790fe48af7cda723482386f1d854a36`; production promotion is separate.
