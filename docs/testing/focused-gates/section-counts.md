# Section counts

Clients and Dev say on their section buttons what waits there
([native shell](../../navigation/native-shell.md)). The pure counts and menu rows
run in `@nessie/admin` unit tests (`test/section-counts.test.ts`); the
two count routes in `api/test/comms-attention-count-postgres.test.ts` and
`packages/executor-manage/test/executor-session-waiting-count.test.ts` with
`DATABASE_URL` exported. `pnpm --filter @nessie/admin test:e2e:section-counts`
runs locally and headless, route-mocked with only the admin server, on desktop
and phone: the rail and tab bar badges, no Dev request for a reader without
Dev, the native `nessie:attention` counts and the Contact forms row.
