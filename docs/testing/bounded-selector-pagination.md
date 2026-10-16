# Bounded selector and continuation verification

The owning surfaces are Designer's Test run, a channel's Automations tab and
Details section, Saved Replies and its composer picker, and Automations' Batch
jobs list. They reuse the existing pagination framework and doorways.

The installation runtime schema lives in `packages/schemas/src/workflow-installation.ts`
and is exported through the existing package root. API contracts re-export it;
client-core derives its plain wire type. Display names are optional for older
responses and read live from the owning template on new installation pages.
No display-name copy is persisted. Template deletion retains its existing
cascade behavior.

The focused files are:

- `admin/test/pagination-continuation.test.ts`: complete workflow/category
  inventories, template-filtered Designer lookup beyond 100, missing metadata
  and cyclic tokens, and empty continuing pages.
- `admin/test/comms-saved-replies-import.test.ts`: import reconciliation and
  zero writes after incomplete existing-inventory reads.
- `packages/schemas/src/__tests__/workflow-installation.test.ts`: old response
  compatibility, current labels, status vocabulary and concurrency defaults.
- `api/test/pagination-selector-performance.test.ts`: real PostgreSQL and
  Fastify resource-route reads over 137 installations, selected-team/member
  refusals, correct live names, bounded database take, ties, reverse reads and
  deleted cursor boundaries. Its actor is supplied at route admission; it is
  not a signed authentication or live UOA proof.
- `packages/team-admin/test/task-set-pagination.test.ts`: real PostgreSQL,
  live local membership/source disclosure, empty candidate continuation and
  matching status traversal without an unfiltered total.
- `admin/test/pagination-list-ui.test.tsx`: local-only mounted hook/footer
  behavior, page-local labels, server Previous, Back, remount, page-size reset,
  deleted boundaries and a retired team's late response.

Run non-rendering files through the parent's `test:interface-performance`
Turbo task with only the affected package filters and the allocated
`DATABASE_URL` exported. The UI file runs through the existing local-only
`admin/scripts/run-tests.mjs ui` runner, outside CI. Browser scenarios live in
`admin/e2e/interface-performance/scenarios/perf-09/`; use the shared harness
and record the product and evaluator revisions separately.

For this run the dedicated database is `nessie_interface_perf_20261016_09`,
API/admin ports are 6044/6045, and durable evidence belongs under
`C:/Users/ondre/Projects/Nessie-evidence/performance-20261016/PERF-09/` on the
named execution host. Check resource availability before starting servers or
heavy commands. Never migrate the shared development database.

The source checkpoint has not passed runtime acceptance. The real Knowledge
owning-team selector predecessor, independent shared harness integration,
scoped gates, rendered desktop/phone journeys, Contacts depth/mutation
measurements and query-key order experiment remain required before completion.
Controlled HTTP fixtures prove request budgets/rendering, not backend latency
or SQL work. Record conditional decisions from measurements; do not replace
other cursor families for uniformity.
