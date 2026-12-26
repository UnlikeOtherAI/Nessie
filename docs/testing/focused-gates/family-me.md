# The family Me page, a person's colour and what agents call them

What [person settings](../../standards/person-settings.md) promise, checked.
From the repository root, with `DATABASE_URL` exported for a migrated
database and `TZ=UTC`:

```sh
pnpm exec turbo run test:family-me --concurrency=1 \
  --filter=@nessie/schemas --filter=@nessie/team-admin --filter=@nessie/api \
  --filter=@nessie/worker --filter=@nessie/admin
pnpm --filter @nessie/admin test:ui:family-me   # local only, never CI
pnpm lint:translations && pnpm lint:navigation-surfaces
pnpm exec turbo run test:family-shell test:family-calendar --filter=@nessie/admin
```

- `@nessie/schemas`: the palette is six closed colours and anything else
  (case, hex, an object) is no colour; the form of address takes one line in
  any language up to 60 characters and refuses empty, surrounding space, a
  new line, a tab, a line separator and anything longer; the personal-only
  list is exactly the calendar choice, the colour and the form of address, and
  refuses an organisation row, a team row and a lock whatever the value, and
  any value its key's schema refuses. The team calendar tests run beside them.
- `@nessie/team-admin` (Postgres): each reader takes the person's own row in
  the organisation asked about, never an organisation or team row nor another
  organisation's; an unparsable colour and a cleared form of address are none.
  The calendar visibility reader, which shares the row read, runs beside it.
- `@nessie/api`: the settings route refuses, for an owner too and before
  touching the database, an organisation or team value, a lock, a value
  outside the palette or not one plain line, and a `userId` naming somebody
  else; the writer refuses the same. The team's week (Postgres) gives each
  person on the roster their own colour, null for none, an unparsable one as
  none, and nobody from another team; the assignee list Lists draws gives the
  same colours, never one chosen in another organisation.
- `@nessie/worker`: the form of address reaches the model in exactly one
  system message, quoted as written (English, Czech, slang, a misspelling),
  behind the shared anchor so the cache key does not change; nothing is added
  when none is set or the run acts for no person; a stored value that is not
  one plain line never reaches the model.
- `@nessie/admin` (unit): admins and members are offered their own email and
  calendar, with the supervised-member check in its one named place; the team
  switch only for somebody with a work team; every portrait on disk at both
  sizes; English and Czech `family-me` match, in family words; the work
  doorway names every colour in all seven languages; the Calendar draws a
  chosen colour and gives the rest the family's turn, skipping chosen ones.
- `test:ui:family-me` renders the whole Me page for a parent, an ordinary
  member and a person with nothing connected or chosen.

The headless journey runs locally, never in CI, against a real local API and
admin on this worktree's ports (recipe in
[the build contract's As built](../../plans/2026-11-17-family-teams/as-built.md#wave-2-me)):

```sh
export DATABASE_URL=postgresql://…   # a migrated local database
export FAMILY_ME_EVIDENCE_DIR=/absolute/folder/outside/the/checkout
pnpm --filter @nessie/admin test:e2e:family-me
```

It adds Tom (no colour) and a work team the owner belongs to. At 1280 and
390 px it opens the pictures (folded away for a grown-up until asked for),
picks a portrait (and at 1280 a photo through the cropper), a colour
and a form of address on Me, each checked in the API; opens the team switch;
checks the Calendar draws the owner in the chosen colour and Tom in a turn
colour; and changes the language to Czech and back. It checks the API refuses
the owner writing Tom's colour, and that Settings › Profile in a work team
shows the same values. `test:e2e:family-address` now waits for the create
dialog's tab highlight to finish sliding and checks it sits under Family.
