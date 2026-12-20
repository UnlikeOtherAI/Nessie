# Practical TDD for Business Logic and Bugfixes

Use this loop for business logic, permissions, state transitions, parsers, and bugfixes. Skip heavy ceremony for trivial copy, layout, or one-line config edits.

1. **Draft a short Test List first:** List the concrete normal, boundary, permission, and failure cases (from the spec's example table) before writing implementation code.
2. **Predictive Red:** Write one failing test and state the **exact failure/error you expect** before running it. If it fails for a different reason (or passes unexpectedly), stop and inspect why — your mental model of the code is wrong.
3. **Minimal Green:** Write the cleanest implementation that satisfies the test and existing invariants — no speculative code or dead flags.
4. **Targeted Refactor:** On non-trivial diffs, do one clean pass after green to remove duplication, clarify names, and replace workaround comments with clearer structure. Keep tests green after every step.
5. **Prefer real boundaries:** Use real Postgres/API integration tests for tenancy, permissions, and queries rather than mocking away the database layer that fails in production.
