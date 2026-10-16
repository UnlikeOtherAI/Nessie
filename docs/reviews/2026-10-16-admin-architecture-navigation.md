# Admin architecture review: navigation

Reviewed the admin navigation architecture at base
`95fa0a3860ed4042a13acb3bb8db8541eb920fee` on 16 October 2026. Scope: route
and surface ownership, overlays, Back, native screen bars, and their lint and
test coverage. This review does not assess performance, library choices, or
propose a production redesign.

## Findings

### P2. Semantic route actions remain an unenforced migration boundary

`docs/navigation/overview.md:11-20` and `AGENTS.md:59-66` require one framework
for screen changes, overlays, and Back. The framework has one surface registry
and Back resolver (`docs/navigation/stacks-and-layout.md:125-160`), but there
is no shared `push` operation yet. The ESLint restriction on `navigate()` and
`useNavigate()` outside `admin/src/navigation/**` is explicitly `off`
(`eslint.config.js:344-367`); the documented gate is also marked off
(`docs/navigation/verification-and-settle.md:105`). At this base, route
callers use React Router directly, including `TaskDocuments` for an explicit
user action and `TriggersPage` for a legacy-query redirect:

- `admin/src/components/features/projects/kanban/TaskDocuments.tsx:11,40,58-65`
- `admin/src/pages/TriggersPage.tsx:5,31,41,162`

These direct React Router changes are supported and observed by the current
route stack; their presence alone is not evidence of broken routing. The
incomplete boundary is semantic: the controller has `back()` and
`redirect()` but no `push()`, and lint does not require callers to choose those
operations for the behaviors they own. For example, `TriggersPage` performs
an effect-driven `navigate(..., { replace: true })` at lines 38-43, while the
documented `redirect()` also waits for the stack to settle and drops a stale
redirect if the location changes (`docs/navigation/stacks-and-layout.md:154-160`).
No test or lint gate currently establishes that this legacy redirect needs
those extra semantics. This is an incomplete planned action migration, not a
claim that the observed direct route changes are defective.

**Remedy:** finish the documented controller `push()` work, migrate route
actions that need controller semantics, and enable the existing restriction
only for the migrated call sites. Keep narrow, named exceptions for supported
router-boundary operations. **Benefit:** route-history and native-screen
decisions become enforceable without treating every current `navigate()` as
an existing defect.

### P2. The navigation guide at the reviewed base gave obsolete CI instructions

At the reviewed base,
`docs/navigation/verification-and-settle.md:64-71` said the
`navigation-e2e` job runs in `.github/workflows/ci.yml` and uploads transition
frames. The
current testing standard says browser and native UI suites must never run in
CI and that browser suites run locally
(`docs/standards/testing.md:164-187`); `AGENTS.md:244-255` repeats that policy.
The current `ci.yml` contains no `navigation-e2e` job.

At the reviewed base, this leaves two conflicting instructions for the same
suite. An agent can look for a retired job or treat a local-only browser run as
a CI result. The parent integration branch has since corrected the guide's CI
instructions and removed the overbroad gate guarantee; that docs-only
correction is delivered by the parent PR, while the runtime follow-up remains
unchecked.

**Status:** resolved by parent integration commit `f3cc267aa`, which removed
the retired CI job and artifact instructions and states that transition
coverage is local headless verification. The navigation runbook now agrees
with the active test policy and workflow.

### P2. Route coverage trusts a hand-maintained module list and literal scan

`scripts/lint-navigation-surfaces.mjs:24,160-164` extracts route paths only
from `DECLARED_ROUTER_FILES`, currently `router.tsx` and
`router-clients-routes.tsx`. The runtime registry test imports that same list
and parser (`admin/test/navigation-surfaces-total.test.ts:9-28`), and the
route code-splitting test does too
(`admin/test/route-code-splitting.test.ts:4,29-32`). The script reads
`path:` string literals rather than evaluating the router
(`scripts/lint-navigation-surfaces.mjs:43-74`).

The current router explicitly composes the Clients module
(`admin/src/router.tsx:1,324`), and the documentation tells authors to update
the list when a family is split (`docs/navigation/overview.md:16-21`). There is
no check that the list still matches modules imported or composed by the
router, or that every route declaration uses a form the scanner can extract.
A new route module omitted from the list, or a dynamic path declaration, can
therefore escape both tests together. This is a coverage blind spot, not an
unclassified route observed at the reviewed base.

**Remedy:** make route composition and the gate's module inventory share an
enforced manifest, or have the gate validate its inventory against router
imports and fail on unsupported route-path syntax. Add fixtures for an omitted
module and an unextractable path. **Benefit:** adding or restructuring routes
cannot silently narrow both the totality and code-splitting gates.

### P2. The navigation browser command exits successfully when it skips

`admin/e2e/navigation/run.mjs:36-38,77-82` calls `process.exit(0)` when
`DATABASE_URL` is unset or unreachable. The message says `SKIPPED`, but shell
automation and a caller that checks only the exit code still see success
without exercising navigation. The guide documents this behavior
(`docs/navigation/verification-and-settle.md:76-78`). This matters more now
that browser suites are intentionally local-only and cannot provide a required
CI result.

**Remedy:** make a skipped run machine-distinguishable from a pass, through a
failing status or a documented skip result that callers must recognize. Add
an assertion for the no-database path. **Benefit:** a reported successful
verification means the selected browser cases actually ran.

## Strengths

- `navigation/surfaces.ts` is the declared owner of route classification,
  parent destinations, root and depth, identity, and intent.
  `phone-navigation.ts` adapts those declarations; the stack, ledger, Back
  resolver, and native bridge consume the shared lookups
  (`docs/navigation/stacks-and-layout.md:14-29,125-160`). The route gate
  checks unclassified, dead, and shadowed patterns
  (`scripts/lint-navigation-surfaces.mjs:247-334`).
- Overlays have one layer and Back policy, portal host, and covered-layer
  ownership. `overlay-portal.test.ts` checks `useOverlay` consumers in both
  directions, while `navigation-gates.test.ts` keeps bespoke dialog and motion
  allowlists shrinking
  (`docs/navigation/overlays.md:9-35,52-59,73-98`;
  `admin/test/navigation-gates.test.ts:99-149`).
- `ScreenHeader` is the normal publisher of the typed `@nessie/screen-bar`
  contract. The shared package validates the descriptor and provides generated
  JSON Schema; the admin test rejects direct publishers outside the shared
  header, nested stage, and shell
  (`docs/navigation/native-shell.md:56-80,121-127`;
  `admin/test/screen-header.test.ts:326-364`;
  `packages/screen-bar/tests/parse.test.ts:14-42`). Native parser and handler
  tests cover malformed messages and action dispatch, and a local browser
  fixture exercises the web-to-shell wire and handlers
  (`mobile/src/lib/native-shell-message.test.ts:64-75`;
  `mobile/src/lib/native-shell-message-handler.test.ts:224-230`;
  `admin/e2e/screen-bar/run.mjs:30-38,102-126`).
- The transition suite measures real browser geometry at fixed animation
  fractions and covers phone, tablet, desktop, cold-start, route intent, and
  Knowledge navigation
  (`docs/navigation/verification-and-settle.md:27-62`). The focused unit gates
  cover registry semantics, Back, transitions, and screen-bar ownership. This
  provides useful independent evidence from static lint, executed registry
  tests, and browser tests; the browser portion remains local by policy.

## Rechecked older navigation audit

The navigation-specific findings in the 5 September audit are recorded at
`docs/plans/2026-09-05-admin-architecture-review/audit/08-navigation-dependency-rules.md`.
F1 remains open as the planned semantic action migration described above.
F2 is resolved: `ColumnBrowserColumn` now renders `ScreenHeader` for its screen
column, and the header gate checks those consumers
(`admin/src/components/shared/column-browser/ColumnBrowserColumn.tsx:234-246`;
`admin/test/screen-header.test.ts:326-364`). F3 is resolved: the former
`ConversationInfoFlow` header is now `ConversationDetails` using `ScreenHeader`
(`admin/src/components/features/channels/details/ConversationDetails.tsx:15,135`).
F4 is not confirmed as an overlay defect for the dashboard route. The panel is
now shared through `components/shared/SidePanelShell`, and the dashboard route
is explicitly a sibling workspace surface rather than a modal
(`admin/src/router.tsx:222`). Its caller closes through the route-owned
`dashboardCloseTarget`, covered by `admin/test/dashboard-close-target.test.ts`;
responsive positioning alone does not establish that it should register as a
dismissible overlay. The old audit's lack-of-Escape observation is therefore
not promoted to a defect without a route contract requiring Escape there.
`ThreadReplyPanel` uses `ScreenHeader`, and `AgentScreenPanel` registers an
overlay (`admin/src/components/features/channels/thread-panel/ThreadReplyPanel.tsx:261-277`;
`admin/src/components/features/browser-cloud/AgentScreenPanel.tsx:161-184`).
F5 is resolved: both tab hosts use `useTabParam`, and its static test detects
`TabBar` values derived from `searchParams.get()`
(`admin/src/pages/ConnectedMailPage.tsx:37,111`;
`admin/src/components/features/settings/MembersRosterPanel.tsx:24,117`;
`admin/test/tab-param.test.ts:273-300`).

`docs/reviews/2026-09-09-additional-ten.md:21-24` identified trigger-health
alerts that did not open the affected trigger. The current alert link and list
use the shared `triggerUrl()` helper
(`admin/src/facades/alerts/hooks.ts:12,166-170`;
`admin/src/pages/TriggersPage.tsx:17,41,162`), and
`admin/test/trigger-url.test.ts:9-38` checks the exact trigger destination.
This finding appears resolved.

The same audit's Task Documents finding
(`docs/reviews/2026-09-09-additional-ten.md:51-57`) is addressed in the
current source: `TaskDialog` passes `projectId`, and `TaskDocuments` opens the
scoped Project Docs route with `spaceId` and `pageId`
(`admin/src/components/features/projects/kanban/TaskDialog.tsx:410`;
`admin/src/components/features/projects/kanban/TaskDocuments.tsx:29-37,58-65`).
The project-usability browser journey creates a note from a task, verifies the
scoped destination, then uses browser Back to restore the task dialog
(`admin/e2e/project-usability/run.mjs:284-301`). This finding appears
resolved.

## Limitations

This was a source and documentation audit at the stated base. No app, lint,
unit, browser, or native test was run, as the assignment requested a doc-only
review and scoped Markdown validation. The current browser policy is local-only,
so the report does not claim transition behavior was executed during this
review.

## Prioritized follow-up checklist

- [ ] **P2 — Complete the semantic route-action migration.** Add and adopt the
  controller push operation, migrate call sites that need controller
  semantics, then enable the `useNavigate` restriction with named exceptions.
  **Accept when** new imperative route changes outside navigation fail lint
  unless covered by a documented exception. **Verify with** the scoped admin
  lint and focused tests for semantic Back, replace, cross-section origin, and
  effect-driven redirect.
- [x] **P2 — Correct the navigation verification guide.** Parent integration
  commit `f3cc267aa` removes the retired CI instructions and aligns the guide
  with the local headless coverage policy.
- [ ] **P2 — Make route inventory coverage fail closed.** Enforce that the
  route-module inventory covers actual router composition and reject
  unsupported path declarations. **Accept when** an omitted imported module
  and a dynamic/unextractable path fail the gate. **Verify with** focused
  parser fixtures plus `lint:navigation-surfaces` and the route-code-splitting
  gate.
- [ ] **P2 — Distinguish skipped browser runs from passes.** **Accept when**
  missing or unreachable Postgres cannot be mistaken for a passing run by
  exit status or a required machine-readable result. **Verify with** no-
  database and reachable-database runner cases, including one selected
  navigation case.
