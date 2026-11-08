# Admin navigation verification

`pnpm lint:navigation-surfaces` includes parser/composition, route-action import
and database-prerequisite checks. Browser journeys use `test:e2e:navigation`
with selected phone, split, cold-link, retained-layer and Knowledge cases;
blocked exit 2 is never a pass. The state contract is
[Knowledge selection](../standards/admin/knowledge-selection.md).

Admin's Agents tabs and Workflows menu use the focused Turbo
`test:admin-homes` gate on `@nessie/admin` with `DATABASE_URL` exported:

```sh
pnpm exec turbo run test:admin-homes --filter=@nessie/admin --concurrency=2
```

The local, headless `pnpm --filter @nessie/admin test:e2e:admin-homes` journey
runs the actual SPA with controlled HTTP at 1280 × 900 and 390 × 900, for owners
and members. It covers shared tabs, permission hiding, unchanged history length,
list scope and store-view reloads, reselecting the current tab, the Workflows
menu entry and desktop designer entry. It needs no database and never runs in CI.
The runner enables the existing Agent Store fixture entry to narrow dependency
scanning; the browser visits the real application routes.

Set `ADMIN_HOMES_EVIDENCE_DIR` outside the checkout. Run
`ADMIN_HOMES_PHASE=before` against the base and `ADMIN_HOMES_PHASE=after` against
the implementation for matching screenshots. Only changed pages are captured:
Agents, Site agents (including a member's refusal), Agent Store and the phone Admin menu. Workflows and its
designer are visited to verify the doorway, without screenshots of their
unchanged content. Reports record the source revision and visited addresses.
`ADMIN_HOMES_DENIED_ONLY=1` captures only the two member refusal views and writes
`denied-report.json`, leaving the main journey report intact.

The local headless `pnpm --filter @nessie/admin test:e2e:advanced-tabs` journey
uses the same evidence directory and phase variables for Advanced at 1280 and
390 px. It enters from the Admin menu, switches Tool registry/Advanced tabs,
reloads the selected tab, opens Access rules and returns through browser Back,
and recovers from a tool search with no matches. It checks owner/member access,
super-admin-only links, preserved registry filters and unchanged tab history length.
Controlled HTTP supplies a tool record; no database or native build is needed.
Screenshots cover only the changed registry and settings-list states, with the
base revision's lower settings list as the Before equivalent of the new tab.
