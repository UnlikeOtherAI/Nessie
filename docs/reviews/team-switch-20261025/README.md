# Team switching verification

Switching from Rafiki to UnlikeOtherAI retains the selected source account,
obtains fresh authorization for the exact target when required, and keeps a
centered opening card visible through the transition. It no longer repeats the
rejected team switch on the canonical origin. Address reads reuse the admitted
UOA directory read within the same request; later requests still check authority.

Handoff issuance accepts a concurrent refresh predecessor only through the
existing cryptographically verified, grace-bounded replay validator. It does not
rotate cookies, extend expiry, copy identity data, or weaken membership checks.
Abandoned source attempts and unclaimed callbacks cannot navigate or overwrite
the current account's recovery state.

## Rendered evidence

`evidence.json` records 18 cases per revision, with ordered screenshots, original
names, dimensions and SHA-256 hashes. `b/` contains 118 Before screenshots from
application `3ef727101c`; `a/` contains 132 After screenshots from application
`52b6f0fd4c29cf88835225eff7e5b45cc29e97ad`. The only subsequent runtime-source
edit adds a TypeScript annotation to `source` in `useTeamSelect`; transpiling
before and after produces identical JavaScript. Later changes add tests and
documentation.

Both applications use the same HTTP fixtures, light theme, desktop 1280×900 and
phone 390×844 viewports. The external provider is a clearly labelled fixture.
The browser runs actual Nessie code and asserts source account/slot, exact target,
handoff counts, reload persistence, errors and recovery actions. This evidence
does not measure production provider latency.

The nine cases cover successful manual switching, cancellation, refused target
authorization, lost membership, automatic tenant recovery, unavailable address,
account replacement during lookup, stalled entry with explicit recovery, and an
organisation portal containing several teams. Every successful captured screen
and state is embedded directly in the pull request's ordered Before/After tables.
Failed capture attempts are excluded.

## Verification

- Maxis: API handoff, organisation and refresh gates passed through Turbo,
  including real database refresh-family races. API tenant-path gate: 25 passed.
  API and client-core typechecks passed.
- Minis: final admin typecheck and preview build passed. The final portable
  checks ran locally after Maxis was measured at 97–100% CPU from concurrent
  workloads. Earlier portable verification ran on Maxis.
- Minis: 28 navigation/avatar unit tests and 11 rendered UI tests passed. The UI
  cases include modal focus, browser Back, unmount during address/handoff waits,
  StrictMode retirement, stale account selection/switch/reconciliation, queued
  source rechecks, and callback ownership.
- Minis: 18 Before and 18 After browser cases passed. All changed-source ESLint,
  admin-layer, shared-layer, test-glob and diff checks passed.
- Independent source and visual reviews found no remaining release blocker.
  Security review confirmed that all earlier source/callback fixes survived
  integration. UI review compared desktop and phone states against the base.

The temporary database and its SSH tunnel were removed after successful API
verification. No native application was built, installed or released for these
web/API changes. Live-provider behavior and elapsed time are verified separately
after the normal production deployment.
