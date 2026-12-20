---
name: diagnosing-bugs
description: Reproduce bugs deterministically with Predictive Red tests and trace evidence before touching code, then fix the root cause cleanly. Use when investigating crashes, regressions, or flaky failures.
---

# Diagnose root causes before editing code

Never patch symptoms blindly or stack defensive workarounds on top of an unverified guess.

1. **Gather real evidence first:** Read the ticket (`ticket_read`), recent run/tool failures (`retro_run_traces` if debugging agent/workflow friction), active corrections (`correction_list`), and any linked stack trace, Sentry issue, or failing CI log.
2. **Reproduce with Predictive Red:** Before editing production code, write or run the smallest deterministic reproduction (unit, Postgres integration, or Playwright flow) and **state the exact failure you expect**. If it fails differently or passes, stop — your hypothesis is wrong.
3. **Trace to the root cause:** Follow the data/control flow to the single place where the invariant breaks (schema mismatch, stale cache, missing team boundary, race condition). Do not suppress errors or add speculative fallbacks.
4. **Fix, prove, and check for recurrence:** Implement the minimal root-cause fix, confirm the reproduction passes alongside changed-scope tests/lints, and comment concrete proof on the ticket (`ticket_comment_add` when granted).
5. **Stop condition:** If reproduction is blocked by missing credentials, offline machines, or external environment access, stop immediately and report the exact blocker instead of guessing.
