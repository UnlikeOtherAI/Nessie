# Family helper tools

What a recruit's job needs and who grants it, the list tools an ordinary agent
is lent, the team's week read by an agent, and what stands between a helper
with a browser and an unapproved order
([Nessie recruits → Access](../../standards/nessie-recruits.md#access),
[global agents](../../standards/global-agents.md#bounded-ordinary-agent-project-collaboration),
[the team calendar](../../standards/team-calendar.md#an-agent-reading-the-week)).
Run from the repository root, with `DATABASE_URL` exported for a migrated
local database and `TZ=UTC` (unset, the database suites skip and pass with no
coverage):

```sh
pnpm exec turbo run test:family-helper-tools --concurrency=1 \
  --filter=@nessie/team-admin --filter=@nessie/api --filter=@nessie/worker --filter=@nessie/admin
pnpm exec turbo run test:family-helpers --concurrency=1 \
  --filter=@nessie/team-admin --filter=@nessie/worker --filter=@nessie/admin
pnpm lint:translations && pnpm lint:navigation-surfaces
```

- `@nessie/team-admin`: every access is real builtins granted where the hand
  path grants them (an explicit grant is an admin's, a lent board tool the
  agent editor's) and no tool is in two; Basil, Tick and Clip declare theirs,
  the tutors and the Sales Director none; a hire writes no access tool, on or
  off, and Basil, Tick and Clip keep their notes' knowledge tools; held is
  every tool, read as the worker reads it; the shelf's offer per reader;
  against the database, a hired helper's setup list is its access rows, not
  granted, and the shelf lists them before the hire.
- `@nessie/api` (Postgres): the member who added Basil gives its lists and
  nothing an admin alone may give; another member gives nothing and a refused
  change writes nothing; an admin gives the rest, takes the browser away and
  gives it back; an access the job does not need and another team's agent are
  refused as absent; one `agent.tool_policy.batch_set` audit entry per change,
  naming the person. The team week read, moved to `@nessie/team-admin`, keeps
  its own suite (`team-calendar-week-db.test.ts`).
- `@nessie/worker`: the `lists` access is exactly the lent list tools (and the
  ticket's Checklist they carry), only on a person's turn in a project;
  against Postgres, in a person's own chat with the agent (the team's
  project), it reads the Shopping board, adds an item for the person, ticks,
  unticks, edits and removes it, and is refused in another project, another
  team's project and a project the person cannot open, with nothing written;
  the team week through `calendar_events_list` equals the Calendar page's read
  for the same person (busy is a time only, nothing shown is not even read, a
  private event is busy, another team absent, stamped as the team's), refuses
  the own-calendar arguments and a range over 31 days, and gives an outsider
  nothing; Basil holds the browser only once granted, a cross-origin write on
  a signed-in browser asks a person, the shop's own order button is not gated,
  and Basil's instructions carry the parent's-yes rule.
- `@nessie/admin` (unit): one setup row per access with no link, the ready
  line once all are held, the work words in all seven admin languages and the
  family words in English and Czech, each access saying something different.

The headless journey runs locally, never in CI, against a real local API and
admin on this worktree's ports (recipe in
[the build contract's As built](../../plans/2026-11-17-family-teams/as-built.md#wave-2-helper-tools)):

```sh
export DATABASE_URL=postgresql://…   # a migrated local database
export FAMILY_HELPER_TOOLS_EVIDENCE_DIR=/absolute/folder/outside/the/checkout
pnpm --filter @nessie/admin test:e2e:family-helper-tools
```

It makes the local team a family, removes earlier helpers, publishes the
helpers' skills and signs in a second, real ordinary member (a local account
it creates). At 1280 px a parent adds Tick and Basil after the question that
lists what each will be able to do, takes Basil's browser away on its card and
gives it back (checked on the server each time); at 390 px the card and the
question fit and Not now adds nothing; the ordinary member adds Clip, is told
a parent can allow its browser and email, and gets Clip without them; a parent
allows Clip's browser later; a Czech reader reads the card in Czech; and with
the team switched to work for a moment, Clip's Getting started shows the same
rows in work words. `test:e2e:family-helpers` checks the same shelf as an
ordinary member, who now sees Add.

One helper turn through the real run pipeline, with scripted inference
(`packages/mock-llm/scenarios/helper-list-add.json`): an agent made from
Basil's recruit with only its `lists` access, asked in its project's
conversation, loads `ticket_create` and adds the item for the person.

```sh
DATABASE_URL=postgresql://… pnpm --filter @nessie/worker exec tsx test-harness/helper-list-smoke.ts
```

Not covered: a real model choosing to add the item (the words are scripted), a
real Google or Microsoft calendar, and a real shop.
