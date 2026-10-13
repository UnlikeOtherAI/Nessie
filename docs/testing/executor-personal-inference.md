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
retaining the fence when one profile disconnects, authorized private discovery
and passive-probe refusal, real process crashes before/after atomic lock publication,
live owner refusal, PID reuse, concurrent stale/recovery-owner reclamation,
unknown process tables, surviving descendants, no-spawn lease cleanup, and natural
coding exit retaining recoverable child evidence. Injected process observations
and stop verdicts prove policy behavior; they are not native containment evidence.
The SDK's missing-command fixture starts a `cmd.exe` wrapper on Windows and
therefore retains admission there; on POSIX its direct ENOENT is proven no-spawn.

The private-file helper fixture simulates its native wire verdict unless
`NESSIE_TEST_NATIVE_SECURITY_HELPER` explicitly points to the verified Windows
helper. Simulation is portable policy coverage, not a native DACL proof. Do not
report a real Windows privacy check when that variable was absent. The independent
runtime-inventory verifier is a test fixture here; no production implementation
is supplied or claimed.

Before enabling local authentication, add live process-inventory compatibility
and Windows interactive-user/service-context regressions, run the affected
executor host/terminal/MCP/workspace suites, and verify signed server projections
from actual private and shared runs. Unknown process trees must remain blockers.
Later OAuth, refresh, inference, billing, UI and native evidence belongs to the
corresponding approved-plan tranches. This gate does not replace those checks.
