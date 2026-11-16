# Agent tab reads

An agent's Triggers and Skills tabs load through composite GETs under
`/api/agents/:agentId/page/{triggers,skills}`. The Sub-agents tab uses
`/page/sub-agents` for its saved structure. To-dos retains its paged
`/todo-items` operation. Tab panels mount only while selected.

The composites call the existing operations and seed the existing facade keys.
Mutations and activity events therefore continue refreshing the individual
resources. A skill document loads when opened; specialist candidates load
when adding; jobs, graphs and tool calls load when a run is selected.
No screen, copy, navigation doorway or Head of HR tool contract changes.

With a dedicated migrated `DATABASE_URL`, run `test:platform-skills` on API
and knowledge, and `test:specialist-authority` on team-admin through Turbo. The tab route
comparison covers owner, admin, agent owner, read-only team member and a
private agent the reader cannot see. It compares the composite with the
individual endpoints, including the admin-only email source rows. Query
regressions check reuse of live trigger IDs, absence of unopened mailbox
choices, skipped unselected skill releases and bounded connected-node reads
with 300 unrelated agents. Unsupported external connections do not load skill
catalogue or category choices.

Run the local browser fixture with
`pnpm --filter @nessie/admin test:e2e:agent-tabs`. Set
`AGENT_TABS_EVIDENCE_DIR` outside the checkout and the worktree's normal
`NAV_E2E_API_PORT`, `NAV_E2E_ADMIN_PORT` and `CHROMIUM_PATH` settings.
It opens the actual agent page at 1280 and 390 pixels, checks one initial
tab-owned request and zero on return for each tab, and saves counts and pictures.
Shell traffic belongs to the integrated request-budget gate.
`AGENT_TABS_PHASE=before` labels base-revision evidence; the budget assertion
must fail on that revision. Existing trigger, agent-skills, specialist-teams
and to-do browser journeys retain their functional coverage.
