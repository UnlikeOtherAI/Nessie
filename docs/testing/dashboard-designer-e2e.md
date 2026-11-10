# Dashboard Designer evaluation

The owning surface and contract are [dashboard authoring](../dashboard-designer.md).
The browser evaluation uses the real admin SPA, channel workspace, navigation
ledger, native bridge contract and WebSocket invalidation, with deterministic
HTTP responses at the boundary. Run headless:

```sh
pnpm --filter @nessie/admin test:e2e:dashboard-designer
```

It starts and verifies this worktree's Vite server using the shared port resolver.
Set `NESSIE_API_PORT` and `NESSIE_ADMIN_PORT` before the run if the default pair is
occupied; the pair remains fixed throughout. `CHROMIUM_PATH` can select installed
Chrome. Screenshots default to the user's durable
`.local/share/nessie/testing/dashboard-designer/<timestamp>` directory, outside
the checkout. `NESSIE_DASHBOARD_EVIDENCE_DIR` can specify another absolute directory.

The cases cover a wide desktop column, a small desktop overlay, a touch tablet,
a phone screen, desktop-app chrome, and iOS/Android/iPad bridge contracts. They
check dashboard creation and failed-creation retry, shared message history and
authorship, an ordinary Czech message send, the dashboard-scoped schedule list,
Browser and reply navigation with Back, keyboard resizing,
live revision following, unsent draft restoration, browser Forward/reload and
revoked dashboard access. Visual inspection is required alongside assertions.
The shell-contract cases are Chromium evaluations, not installed native-binary
or real-device certification. Browser and DeepWater providers are not contacted.

Backend coverage is separate and requires the real migrated disposable databases
and Turbo build ordering in [the testing standard](../standards/testing.md):

With `DATABASE_URL` exported for the appropriate migrated disposable database,
run `pnpm exec turbo run test:dashboard --filter=@nessie/api` for API boundaries
and `pnpm exec turbo run test:dashboard --filter=@nessie/worker` for the worker
flow. The worker requires its own exclusive database, as the testing standard
describes; never point either suite at production or a developer's live data.

- `api/test/dashboard-conversations-db.test.ts`: atomic/idempotent creation,
  inherited access, directory hiding, team boundary, permanent channel and deletion.
- `api/test/dashboard-source-teams-db.test.ts`: source registry, mutation and
  projection boundaries within the selected team.
- `api/test/dashboard-source-team-migration-db.test.ts`: unchanged migration SQL
  against isolated shadow tables; consistent ownership backfill, ambiguous-source
  quarantine and preservation of credential references/datasets.
- `worker/test/db/dashboard-live-workspace.test.ts`: source import and delta
  replay/conflict, cross-project selected-team ticket pagination, scheduled work
  and fire-time revocation.
- `worker/test/db/dashboard-designer-run.test.ts`: production run dispatch with
  deterministic model responses, actual tool catalog, mutations and scheduling.

Keep provider research claims distinct from these deterministic checks. A real
Browser or DeepWater trial requires the team's configured service and explicit
designer grant; the ordinary access UI is the doorway.

## Table source links

Run `pnpm exec turbo run test:dashboard-links --filter=@nessie/schemas --filter=@nessie/admin`
with `DATABASE_URL` exported. These are pure schema and URL-boundary tests;
they do not use Postgres. Run `pnpm --filter @nessie/admin test:e2e:dashboard-links`
locally and headless with `NESSIE_TABLE_EVIDENCE_DIR` set outside the checkout.
The real dashboard at 1280 and 390 px checks inline and expanded links, 44 px phone targets,
keyboard focus, unsafe and missing destinations, opening the correct source,
no referrer/opener and preservation of the dashboard. Sentry is a controlled
page in this fixture; production Sentry delivery is separate proof.
`NESSIE_TABLE_LINKS_PHASE=before` captures the same unlinked table on the base.
