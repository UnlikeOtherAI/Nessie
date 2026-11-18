# A team's interface

A team's interface is `work` or `family`
([the family build contract](../../plans/2026-11-17-family-teams/build.md#as-built)).
Run with `DATABASE_URL` and `TZ=UTC` exported:

```sh
pnpm exec turbo run test:team-interface --filter=@nessie/team-admin --filter=@nessie/api --filter=@nessie/admin --concurrency=1
pnpm exec turbo run test:ui:team-interface --filter=@nessie/admin
```

- `@nessie/team-admin` (Postgres): no row reads `work`; `writeTeamInterface`
  stores one team-scope row, replaces it inside a transaction too, and refuses
  an unknown team or value; `readUoaTeamInterfaces` matches both UOA ids;
  `writeScopedSetting` refuses the key at every scope.
- `@nessie/api`: `/api/auth/me` carries the interface on each local
  membership team (Postgres), each UOA directory team and the session context;
  an answer and a signed-in account without the field parse as `work`; the
  generic `PUT /api/settings/scoped/team.interface` returns 400 at every scope
  before touching the database.
- `@nessie/admin`: `selectedTeamInterface` reads `family` only when the
  context says so. The local-only UI task mounts the real `ThemeProvider` and
  checks that `data-shell` is already set when content first renders, and that
  a team switch to an older server's answer reads `work`.

The UI task never runs in CI. Nothing here covers a real UOA sign-in or a
browser journey; no screen uses the interface yet.
