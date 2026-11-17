# Fast shell and agent pages

Gates for the shell's startup and background traffic, the agents list, and the
agent page. Run the Turbo tasks with `DATABASE_URL` exported. Browser suites and
UI tests are local only and never run in CI.

## Request budgets

`pnpm --filter @nessie/admin test:e2e:request-budget` loads each page in
`admin/e2e/request-budget/budgets.json` against a real local stack and a
production build of the admin, and fails when a page makes more API requests
than its budget, repeats one, or an idle minute is over budget. See
[request budgets](../request-budget.md).

## Request path

| Task | Packages | Covers |
| --- | --- | --- |
| `test:fast-shell` | `@nessie/api`, `@nessie/runtime`, `@nessie/team-admin` | One UOA answer per admission window, shared by a burst; reuse limits; billing and roster reads |
| `test:request-timing` | `@nessie/api` | `Server-Timing`, shared-wait reporting, the query and UOA call counter |
| `test:selected-team-admission` | `@nessie/api` | Shell boot response parity, held members, unknown-fault reporting |

## Shell boot

Admin boot seeding runs in `test:admin-architecture` and `test:live-entitlements`
(`@nessie/admin`). Local `test:ui:admin-architecture` covers cached refusal
activation and the stable, fenced API-client identity. The headless
`test:e2e:shell-boot` needs `NAV_E2E_ADMIN_MODE=preview` and a production admin
bundle: it counts one authenticated startup request and none for the six seeded
endpoints. See [startup appearance](../startup-appearance.md).

## Shell traffic

| Task | Packages | Covers |
| --- | --- | --- |
| `test:shell-traffic` | `@nessie/api`, `@nessie/admin`, `@nessie/runtime`, `@nessie/team-admin` | Directory and attention composites, member refusals, the agent identity directory, coalesced refreshes, a fresh stream starting at the head |
| `test:shell-recovery` | `@nessie/api`, `@nessie/runtime` | The combined heartbeat, replay on reconnect, gap recovery |

The headless `test:e2e:shell-traffic` counts idle and hidden-tab requests on a
production build. Timers, the events that replace them and the qualification
commands are in [shell traffic](../shell-traffic.md).

## Agents list

| Task | Packages | Covers |
| --- | --- | --- |
| `test:agents-list` | `@nessie/api`, `@nessie/admin`, `@nessie/runtime`, `@nessie/team-admin` | Who sees which agent, paging and search in SQL, the six-query response, batched availability |
| `test:agent-list-page`, `test:boot-queries` | `@nessie/team-admin` | Paging queries and plans (`NESSIE_AGENT_LIST_EXPLAIN=1` prints them) |

Local `test:ui:agents-list` covers one image request per picture. Browser:
`test:e2e:agent-setup --list-only`, `--delete-only`, and
`test:e2e:pagination-preferences`.

## Agent page and tabs

| Task | Packages | Covers |
| --- | --- | --- |
| `test:agent-page-queries` | `@nessie/api`, `@nessie/team-admin` | The page composite, four-reader parity with the single endpoints, bounded activity reads, attention counts, funding |
| `test:platform-skills` | `@nessie/api` | Tab composites and access equivalence |

Browser: `test:e2e:agent-page`, `test:e2e:agent-setup`, and for the tabs
`test:e2e:agent-tabs` (preview build), `test:e2e:agent-triggers`,
`test:e2e:agent-skills`, `test:e2e:specialist-teams`. Evidence folders and
variables are in [agent tab reads](../agent-page-tabs.md).
