# The family's Setup, the hosted sign-in page and connection alerts

What [setup flows → A first run](../../standards/setup-flows.md#a-first-run),
[team hosts → the hosted sign-in page](../../standards/team-hosts.md#a-family-has-no-address-of-its-own)
and [capability health alerts → a person's mail and calendar](../../standards/capability-health-alerts.md#a-persons-mail-and-calendar)
promise, checked. From the repository root, with `DATABASE_URL` exported for a
migrated database and `TZ=UTC`:

```sh
pnpm exec turbo run test:family-setup --concurrency=1 \
  --filter=@nessie/schemas --filter=@nessie/team-admin --filter=@nessie/api --filter=@nessie/admin
pnpm lint:translations && pnpm lint:navigation-surfaces
pnpm exec turbo run test:family-shell test:family-helpers test:family-helper-tools \
  test:family-calendar test:family-address --concurrency=1 --filter=@nessie/admin --filter=@nessie/api
```

- `@nessie/schemas`: `person.firstRun` keeps each step as `done` or `later`
  under a short lower-case name, at most sixteen, and reads no row or a bad
  row as nothing passed; it is a personal-only setting, so an organisation
  row, a team row, a lock and any value its schema refuses are refused.
- `@nessie/team-admin` (Postgres): a calendar failure is classified from the
  provider's typed error, never its words; the owner of a Google account gets
  exactly one bell row per change of its health (signing in refused, then the
  calendar refused), a teammate none; the same failure twice, from two paths,
  is one change; connecting again clears it with no row and the row stops
  surfacing; a disconnected account neither surfaces nor changes. A personal
  mailbox that stops signing in tells its owner once; a shared team mailbox
  tells nobody. The calendar connection tests run beside it.
- `@nessie/api`: the family address and the family app ask UOA for the
  family's logo, name and colours whatever palette is asked for; the work
  address, a tenant address and the desktop app keep the person's palette and
  the work mark; lookalike addresses are work; without a family address
  nothing is the family's; the family config differs from the work config only
  in its look; the code exchange names the same family config; a stored family
  config renews and any other `interface` value is refused. The settings route
  refuses a first-run record for another person, at another level, locked or
  malformed, before touching the database.
- `admin/e2e/family-setup/run.mjs` refuses one **Do this later** on the
  email step at 390 and 1280 px in English and Czech. Go Back to Welcome.
  The error stays on the email step. Continue to email again and check
  that the saved record still contains only Welcome. The next successful
  choice records the email step.
- `@nessie/admin` (unit): the parent who made the family gets all five steps,
  a grown-up who joined (a parent included) Welcome, email and Done, a child
  Welcome and Done; a person who left lands on the first step neither
  finished nor put off, and a finished setup reopens at Welcome; the count
  leaves Done out; the helpers suggested follow the website's answers; using
  the web starts switched off and Add grants only what is switched on and may
  be granted; English and Czech `family-setup` match and use family words; the
  Add your family step holds the named slot.

The headless journey runs locally, never in CI, against a real local API and
admin on this worktree's ports (recipe in
[the build contract's As built](../../plans/2026-11-17-family-teams/as-built.md#wave-3-setup)):

```sh
export DATABASE_URL=postgresql://…   # a migrated local database
export FAMILY_SETUP_EVIDENCE_DIR=/absolute/folder/outside/the/checkout
pnpm --filter @nessie/admin test:e2e:family-setup
```

It photographs every step at 1280 and 390 px in English and Czech. The parent
arrives with the website's answers, is welcomed by the family's name, opens
the existing mailbox form from the email step and puts the step off, leaves,
comes back in a new tab to the helpers step, adds Basil and Tick (Basil's use
of the web left off, checked on the server), passes Add your family, lands in
the family chat from Done and is offered "Go through setup again" on Me. Dan,
a grown-up who joined, gets Welcome, his email and Done and cannot open the
helpers step; Tom, a child, gets Welcome and Done and cannot open the email
step. The parent cannot write Tom's place in setup.
