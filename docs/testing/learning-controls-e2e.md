# Permanent learning controls browser evaluation

Run `pnpm --filter @nessie/admin test:e2e:learning-controls` with this worktree's
free, fixed `NESSIE_API_PORT` and `NESSIE_ADMIN_PORT`. Build admin workspace
dependencies through Turbo first (`pnpm exec turbo run build --filter='@nessie/admin^...' --concurrency=1`).
The harness uses the existing browser/server lifecycle, starts its own Vite
server, checks its live entry, runs Chrome headlessly and closes both afterward.
It refuses to adopt an existing server. No database or provider credentials are
needed; backend permissions are covered separately by the real API/database tests.

The fixture mounts the actual `AgentKnowledgeTabs`, `AgentLearningPane`, editor,
dialog and markdown components, real facade hooks and API client, query cache,
browser router and local Back provider. Only the typed signed-in session context
and HTTP responses are fixtures. Local and UOA team identifiers intentionally
differ. Every fixture response uses the canonical wire schema where available.

Desktop and phone checks cover personal/shared request scope and rendering,
complete inspection, candidate editing without activation, a stale-edit error
that retains the draft, revoked-source inventory forgetting without reading the
source, scope reload and Back behavior, pairing/denial/outage/success states,
explicit processor consent and horizontal overflow. The read/write-ready response
is mocked; this is UI evidence, not proof of a live UOA mapping or deployed service.
The flow also asserts that inventory, initial rendering and whitespace-only search
never invoke discovery, then verifies discovery after consent and query submission.
The updated flow passed on Windows on 2026-10-01 at 1280×900 and 390×900;
inspection and phone search screenshots were visually reviewed. Cold navigation
uses the shared harness's 120-second allowance while action assertions retain
their 15-second timeout.
It makes no procedural execution or real-model competence claim.

Both configuration scopes name their local team while canonical revisions name
the corresponding external team. A live fixture identity change while a personal
editor is open clears the editor, selected body and old cache view, then fetches
only the new team's private inventory. This is a controlled component proof,
not a live UOA team-switch or restricted database test.

Screenshots and a JSON result record default to `e2e/screenshots/learning-controls`.
Set `LEARNING_E2E_OUTPUT` to a durable external evidence directory before removing
this worktree. Production bundles omit the fixture; explicitly set
`NESSIE_LEARNING_CONTROLS_E2E_FIXTURE=1` only for fixture preview builds.

Verified locally on 2026-09-30 at 1280×900 and 390×900 using headless Chrome.
Both runs passed; inspection, retained-draft dialog and shared outage screenshots
were visually reviewed. Durable evidence for this run is in
`/Volumes/External/Projects/nessie-evidence/remember-learning-controls-20260930`.
Admin type checking and focused fixture/component lint also passed.

The isolation follow-up also passed at both widths on 2026-09-30. Team-switch
screenshots were visually reviewed; its durable evidence is in
`/Volumes/External/Projects/nessie-evidence/remember-team-isolation-ui-20260930`.
