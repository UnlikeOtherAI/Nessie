# The family Lists

What the Lists section ([the build contract](../../plans/2026-11-17-family-teams/as-built.md#wave-2-lists))
promises, checked. A list is a board of the family's own project, an item is
a ticket on it, and ticking moves the ticket into the board's done column.

From the repository root, with `DATABASE_URL` exported for a migrated
database and `TZ=UTC`:

```sh
pnpm exec turbo run test:family-lists --concurrency=1 --filter=@nessie/api --filter=@nessie/admin
pnpm exec turbo run test:family-calendar test:family-chat test:family-shell --concurrency=1 --filter=@nessie/admin
pnpm lint:translations && pnpm lint:navigation-surfaces
```

- `@nessie/api` (Postgres): a board made, renamed or removed and a cleared
  Done column each publish one `board.updated` (ids only); a new ticket
  publishes `task.updated`, as a move and an edit already did; clearing
  nothing and a refused write publish nothing; the boards read carries each
  board's `createdAt`. The label routes' own publishes run beside them. The
  assignee list (`task-assignee-colours-db.test.ts`) gives each person the
  colour they chose in this organisation, null for none or a broken row.
- `@nessie/admin` (unit, `test/family-lists.test.ts`): the order of lists
  (Shopping and To do first by `findTeamLists`, never by name; archived lists
  hidden; a board with no age is never Shopping); only a parent removes a
  list, and never Shopping or To do; a list's open and done columns; an item's
  states (done column, other column, no column by status; archived and
  cancelled not shown; what is left counted); open items in board order,
  ticked newest first; the optimistic tick shown at once, a refusal putting it
  back while a newer tap on the same item stands, and a tap settled once the
  server agrees or the item is gone; untick; an item's day (today, tomorrow,
  overdue, midnight as a day with no time) and the sheet's date and time
  fields; the photo going to the hired meals-and-shopping helper (`basil`),
  otherwise to the person's own assistant; English and Czech with the same
  keys and no work words. The gate also runs the Calendar week, the family
  shell's navigation and the route and surface totals.

## The headless journey

Local only, never in CI, against a real local API and admin on this
worktree's ports (recipe in
[the build contract's As built](../../plans/2026-11-17-family-teams/as-built.md#wave-1-the-family-shell)):

```sh
export DATABASE_URL=postgresql://…   # a migrated local database
export FAMILY_LISTS_EVIDENCE_DIR=/absolute/folder/outside/the/checkout
pnpm --filter @nessie/admin test:e2e:family-lists
```

It makes the local team a family, clears earlier runs' items and lists, adds
a second grown-up (`dan-family-lists@example.test`) and signs them in, then:

- 1280 px: Lists opens on Shopping with Shopping and To do first; three items
  go in with Enter and focus stays in the field; a tick moves Milk to Got (and
  to the board's done column on the server) and an untick brings it back; a
  refused tick (the move answered `409` by the journey) is put back with one
  line; Bread gets Dan and today in its sheet and shows both; the second
  person sees a new item and a tick arrive without a reload; Clear ticked asks
  once and archives the ticked items; Bread is on the Calendar; the Calendar's
  Add puts Dentist on To do, which shows its day; a new list is made, renamed
  and removed from the list's menu; Shopping offers no Remove; a photo picked
  on Shopping opens the helper's chat with the prepared line.
- 390 px: the lists and a list are two screens and Back returns to the lists;
  the item sheet.
- Czech at 1280 and 390 px.

Screenshots: `1280-en-shopping`, `1280-en-shopping-got`, `1280-en-item-sheet`,
`1280-en-second-person`, `1280-en-to-do`, `1280-en-new-list`,
`1280-en-photo-chat`, `390-en-lists`, `390-en-shopping`, `390-en-item-sheet`,
`1280-cs-shopping`, `390-cs-shopping`, `390-cs-lists`.

Not covered: the helper's reply to the photo (it needs a model), a supervised
child's lists (nothing narrows them yet), and the native apps.
