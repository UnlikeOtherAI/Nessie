# Agent to-do table browser evaluation

Run the headless browser flow with:

```sh
NAV_E2E_API_PORT=5874 NAV_E2E_ADMIN_PORT=5875 \
  PERSONAL_TODOS_EVIDENCE=/absolute/path/to/evidence \
  pnpm --filter @nessie/admin test:e2e:personal-todos
```

The suite mounts the production Agent page, To-dos tab, detail page, shared
editor, data table, pagination, screen navigation and template scheduling
components through a local Vite route harness. Its API client is a
`localStorage`-backed browser fixture so reloads and UI mutations can be
inspected deterministically; it does not write to or prove behavior against a
live API or database. The API package's database-backed route tests are the
evidence for persisted authorization and pagination. Browser screenshots are
written outside the checkout to `PERSONAL_TODOS_EVIDENCE` (default:
`/Volumes/External/Projects/nessie-evidence/todos-table`).

The rendered flow checks all seven supported locales at 320px, plus the full
desktop and 320/390/430px phone interactions: combined rows, pagination,
standalone/template creation, source-to-template snapshot behavior, creation
from templates, template edit/archive, cold detail reload and Back, and the
organization-admin scheduling controls. Keep fixture assertions explicit
about their simulated storage boundary; do not describe them as database
proof.
