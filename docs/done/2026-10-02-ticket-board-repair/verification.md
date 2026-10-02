# Ticket repair verification

## Automated checks

The integrated API, worker and admin build/typecheck passed all 77 Turbo tasks. After the final epic-header ordering change, the affected domain package and worker were rebuilt and API, worker and admin type checks passed again.

The full admin suite passed 2,998 tests and the full team-admin suite passed 745 tests, with zero failures or skips. The full worker unit suite passed 1,923 tests with zero skips. The 17 focused grouping checks across API and domain packages verify atomic promotion/rollback, selected-team and disclosure refusals, concurrent sibling insertion, persistent sibling order and pagination, whole-projection ordering, hidden children, overlapping placement writes and opposite-board moves. The provider regression forces more than five pool changes and verifies one provider call, preserved epic membership and the persisted destination; native moves still refuse without local changes after five attempts.

The integrated Checklist task passed 53 tests across runtime, admin, team-admin, worker and API, with zero skips. Dedicated migrated databases verify persisted writes, disclosure refusals, revoked agent bindings and task-owned authoring independently of private agent to-dos. These checks also cover delegated tool admission, concise catalog summaries and the current sibling-order index.

Repository lint passed, including all seven supported locales. Schema migrations were applied to the dedicated test databases.

## Rendered flows

Headless Playwright passed the combined task-dialog suite, board-list suite at desktop and phone widths, and existing real-API epic journey. The new real-API grouping journey passed simultaneous ticket moves, promotion by hovering, child membership and order, collapsed whole-group drag above and below a ticket, reload persistence, remembered collapse, and stage changes preserving parentage and sibling statuses. Reordering one stage's epic projection leaves its other stage placements unchanged.

Task-dialog checks cover description expansion, plain comments, both attachment actions, failures and retries, drafts after reload, priority marks and column emoji. Checklist journeys cover CRUD, step order and inherited tool access. Screenshots were inspected at desktop and phone widths, including the phone Attach menu above the dialog.

Fixture journeys prove rendering and interactions. Database tests and the real board journey prove persistence. Live Jira/Linear writes were not exercised. CI, merge and production deployment are verified separately at delivery.
