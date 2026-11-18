# The family Calendar, calendar visibility and the Microsoft calendar

What [the team calendar](../../standards/team-calendar.md) and
[Microsoft calendar](../../standards/microsoft-calendar.md) promise, checked.
From the repository root, with `DATABASE_URL` exported for a migrated
database and `TZ=UTC`:

```sh
pnpm exec turbo run test:family-calendar --concurrency=1 \
  --filter=@nessie/schemas --filter=@nessie/comms-microsoft \
  --filter=@nessie/team-admin --filter=@nessie/api --filter=@nessie/admin
pnpm lint:translations && pnpm lint:navigation-surfaces
pnpm exec turbo run test:family-shell --filter=@nessie/admin
```

- `@nessie/schemas`: the Microsoft catalog fails closed (bare and
  Graph-qualified scopes, case, `ReadBasic`, another resource's scope, the one
  documented write-satisfies-read widening); the connect request takes either
  catalog; the visibility default is busy and an unreadable value is nothing;
  the week range is at most 31 days. Google's catalog test runs beside them.
- `@nessie/comms-microsoft`: Graph calendar calls against the request and
  response shapes in Microsoft's v1.0 documentation (calendarView in UTC,
  all-day, private and free events, paging only on the Graph host, a refused
  overlong range, a refused foreign time zone, 403 and 401 as typed refusals,
  busy time, calendars, create, the 204 delete and the 202 reply). No real
  Microsoft account answers these.
- `@nessie/team-admin` (Postgres): one calendar per person across Google and
  Microsoft (Google alone, Microsoft alone, both is `AMBIGUOUS_ACCOUNT`, mail
  only is `SCOPE_MISSING`, a calendar needing sign-in is
  `NEEDS_REAUTHORIZATION`, a local block, nothing at all, write needing write,
  another team's account never considered); the visibility reader reads the
  personal row alone, ignores organisation and team rows and another
  organisation's, and reads an unparsable value as nothing.
- `@nessie/api`: the week read against Postgres with recorded provider
  answers (each choice; private events; free and cancelled time; a hidden
  calendar not even read; a mail-only account as no calendar to teammates and
  as `needs_permission` to its owner; another team's people and accounts never
  read; a changed choice applied on the next read; an unreadable calendar
  `unavailable`; an unparsable choice hidden; `403` outside the team; `409`
  with no team; dated tickets of the team only); the settings route and writer
  refusing every level but the person's, a lock and an unknown value before
  touching the database; Microsoft consent asking only from its own catalog.
- `@nessie/admin` (unit): the week layout (Monday start, the three choices,
  clashes for one person only, all-day spans, items as events in their
  person's colour or the family's, an item without a time at local midnight,
  each quiet line, colours in order) and English and Czech saying the same
  things in family words.

The headless journey runs locally, never in CI, against a real local API and
admin on this worktree's ports (recipe in
[the build contract's As built](../../plans/2026-11-17-family-teams/as-built.md#wave-2-calendar)):

```sh
export DATABASE_URL=postgresql://…   # a migrated local database
export FAMILY_CALENDAR_EVIDENCE_DIR=/absolute/folder/outside/the/checkout
pnpm --filter @nessie/admin test:e2e:family-calendar
```

It seeds three people into the local family (Tom shares everything, Gran
never chose, Ella shares nothing) and a mail-only Microsoft account for the
owner, then checks the real API's answer first: Ella hidden, Tom unavailable
(the provider cannot be reached locally), Gran busy by default, the owner's
Allow calendar step. In the browser it then supplies only the provider events
the server would have returned under each choice and checks, at 1280 and 390
px: the week or the day under its strip, busy blocks, the clash, today, the
quiet lines, week navigation, the choice saving through the cascade, an item
added for Ella through the task writer, the Allow calendar request body,
Czech, and the work doorway in Settings › Connected accounts › Email. It
removes what it seeded and leaves the team a family.
