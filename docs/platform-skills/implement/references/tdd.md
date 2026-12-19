# TDD inside coding sessions

- Work in vertical slices (one behavior at a time): RED → GREEN → REFACTOR.
- Test behavior through public interfaces and agreed seams, never private implementation details.
- Compute expected values independently; avoid tautological assertions that mirror the implementation.
- Mock only external boundaries (network, clock, third-party APIs), never the unit under test.
- Confirm the new test fails before writing the fix, then passes after.
