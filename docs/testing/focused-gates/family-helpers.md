# Family helpers

The recruit audience, the eight family helpers, store listings by interface,
the household Personal Assistant and the family Helpers page
([Nessie recruits](../../standards/nessie-recruits.md#audience),
[Agent Store](../../standards/agent-store.md#interfaces),
[personal-assistant tools](../../standards/personal-assistant-tools.md#in-a-household)).
Run from the repository root, with `DATABASE_URL` exported for a migrated
local database (unset, the database suites skip and pass with no coverage):

```sh
pnpm exec turbo run test:family-helpers --filter=@nessie/team-admin --filter=@nessie/worker --filter=@nessie/admin --concurrency=1
node scripts/generate-platform-skills.mjs --check
pnpm lint:navigation-surfaces
pnpm lint:translations
```

- `@nessie/team-admin test:family-helpers`: the registry is the wire's key
  list and each family helper is its instruction file as written, offered to
  whom the file says; each helper's portrait is the family's own picture in
  every style, Custom included (it compares
  `assets/recruit-portraits/<key>/portrait.webp` with
  `admin/public/family/helpers/<key>-512.webp`, so change both together); a
  helper's tool policy keeps its job's categories and the skill readers and
  never names an explicit-grant tool; only a family's Personal Assistant gets
  the household instructions; the listing rule's arms and SQL twin for a work
  and a family reader; against the database, a family's public listing reaches
  no work team and no other family, a work team's never reaches a family, a
  work team is offered only the Sales Director and a family only its helpers,
  a hire across interfaces is refused as unknown and makes nothing, a hired
  helper has its texts, an undrawn portrait and its tools, and the Sales
  Director's hire, shelf and setup list are unchanged.
- `@nessie/worker test:family-helpers`: a family's Personal Assistant is
  introduced as Nessie with the household text after its own instructions; a
  work team's prompt is byte for byte what it was.
- `@nessie/admin test:family-helpers` (unit): every recruit but the work one is
  a family helper with a portrait, each has its job and description in English
  and Czech, the age or audience chip, and the chat address.
- `generate-platform-skills.mjs --check`: the eight helper skills are in the
  seed data and fit the content check.

The headless browser journey runs locally, never in CI, against a real local
API and admin on this worktree's ports (recipe in
[the build contract's As built](../../plans/2026-11-17-family-teams/as-built.md#wave-2-helpers)):

```sh
export DATABASE_URL=postgresql://…   # a migrated local database
export FAMILY_HELPERS_EVIDENCE_DIR=/absolute/folder/outside/the/checkout
pnpm --filter @nessie/admin test:e2e:family-helpers
```

It makes the signed-in local team a family, removes helpers an earlier run
added, checks the shelf lists the eight helpers, shows a helper as not ready
while its skill is unpublished, then publishes the helpers' seeded skills in
that local database (`e2e/family-helpers/publish-helper-skills.mjs`, which
refuses any database not on `127.0.0.1` or `localhost`). At 1280 and 390 px a
parent sees their own Nessie first, adds two helpers from Add a helper, renames
one, removes the other after the question, opens the renamed one's chat
(`POST /api/channels/conversations`, then Chat) and Nessie's; an ordinary
member sees the helpers, Chat and Add but no Rename or Remove; a Czech reader
gets the Czech page. Screenshots of each state go to
`FAMILY_HELPERS_EVIDENCE_DIR`.
