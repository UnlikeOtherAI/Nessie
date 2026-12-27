# Add contacts browser evaluation

The durable walk uses the real admin router, account coordinator, Contacts
page, Clients menu, facades, shared Dialog, form controls and tables. Only the
import, list, source and CRM HTTP boundaries are fixtures
(`admin/e2e/comms/client-import-fixture.mjs`). It never writes to a provider
or a local database, and no request reaches Mailchimp, LinkedIn or HubSpot.
Backend parser, adapter, sign-in and real Postgres tests remain necessary to
verify those boundaries.

Install frozen dependencies, build the admin prerequisite packages through
Turbo, and run headless on the worktree's own fixed port pair:

```sh
pnpm install --offline --frozen-lockfile
pnpm exec turbo run build --filter='@nessie/admin^...' --concurrency=2
NESSIE_API_PORT=5504 NESSIE_ADMIN_PORT=5505 \
  COMMS_SHOTS_DIR="$HOME/.nessie/testing/clients-import/screenshots" \
  pnpm --filter @nessie/admin test:e2e:comms-import
```

Choose a free pair before starting; the numbers above are an example. The
existing browser harness verifies that Vite belongs to this worktree, verifies
`@vite/client`, and stops the server it starts. `CHROMIUM_PATH` can point to an
installed Chromium when Playwright's usual browser path is unavailable.

For list renaming alone, add `--lists-only`. This opens two synthetic lists
and exercises Escape, Tab, Enter, a failed save and two queued edits while
moving between the lists. The fixture holds the first rename before updating
the list, so the second edit must wait. It serves a single-list GET after each
successful change and checks that the read leaves membership intact.

For paired validation captures, add `--validation-only` and set
`COMMS_IMPORT_VALIDATION_ONLY=1`; this runs worksheet/header validation at
1280 and 390 pixels and the new-list empty state at 1280. The web phone tab bar
does not expose the Clients list-creation menu, so that standalone menu state
is not captured at 390 pixels. Set `FORM_VALIDATION_EXPECT_INLINE=0` when
capturing a baseline revision whose empty list action is disabled.

`admin/e2e/comms/client-import.mjs` proves:

- **A file whose columns need a hand.** The source is prepared once, unasked;
  a model failure opens the columns step with nothing faked and Continue held
  until a column holds the name; **Try again** in its sentence, the worksheet
  link and Back to it, a field chosen twice named in plain words, a blank and a
  duplicate heading, and a new detail named in its cell; sample text never runs
  as markup.
- **The columns at 1280 and 390 pixels.** The same step stacks below `sm`,
  never scrolls sideways and stays inside the viewport, then leads to the
  review at that width.
- **The review.** Everyone found with a tick, the row that cannot be added
  disabled with its reason, the counts line with **Show them**, the columns
  line with the left-out headings in its tooltip, **Change** and Back landing
  on the same people, unticking, and nothing written while the people are only
  being checked.
- **Adding into a new list.** The list is made, the choice is exactly the
  ticked people who can be added, pages are serialized under the hash
  confirmation returned, and Done says how many are in, how many were already
  contacts and how many are not.
- **Receipts.** The table behind *See which*, the authenticated issues
  download, a deliberate replay and the reconciled count.
- **Lists.** The list's page and menu row after an import, Remove on a row,
  Add to list from Records, New list from the menu's **+** with a taken name
  refused, opening onto its empty state, Add contacts choosing that list,
  rename on the list's title (press, type, Enter), delete, and a deleted
  list's address saying it is gone.
- **Pasted text** in several languages sent whole, into an existing list.
- **Mailchimp.** The sign-in opening the address the server gave, the wait,
  the audience choice, a read asked for until it is done, and Back discarding
  what was read. HubSpot is absent from the choices; LinkedIn's file and
  sign-in; a source or way the server cannot offer is not drawn.
- **Recovery, on a phone.** Closing after one in-flight page pauses; a reload
  reads back without writing; a refused cancellation stays paused; resume
  finishes; nothing staged is in browser storage; another account sees
  "unavailable" and none of the people.
- **The menu's +** opening the dialog over the Inbox without leaving it, and
  an import started there carrying on on the Contacts page in one dialog.
- **Seven languages** at 390 and 1440 pixels, on the review.

`admin/e2e/comms/client-import-edges.mjs` proves the edges: a saved document
pinned to its exact version, a disclosure refusal that stages nothing, each
named property-preparation state with zero rows written, an imported record
opening with its values, receipts beyond the 200-row API bound, a CRM that is
unavailable after one page with an explicit resume and no second
preparation, expired staging with no replay, and a right lost while receipts
are open clearing them even as an admitted replay returns.

Adding one contact by hand, and the states of a team with no CRM, are walked
by `admin/e2e/comms/client-creation.mjs` within `test:e2e:comms`; the menu's
**+** by `test:e2e:clients-menu`. That focused menu journey also keeps a populated
contact list reachable and selected beside the Accounts attention badges and
independently persisted Inbox, Accounts, Inbox Lifecycle and Records folds, at
320, 390, 820 and 1280 pixels. It checks both Add contacts and New list remain
in the Contacts **+** menu; it does not repeat the importer evaluation.

Screenshots are written outside the worktree and should be inspected before
delivery. This evaluation proves product reachability and interaction; it does
not claim a live provider, production promotion or native-device verification.

The pure regression cases live in `admin/test/add-contacts-model.test.ts`
(which ways and sources are offered, who is ticked, search, the columns line,
where an import stands, an outcome's three numbers) and
`admin/test/customer-import-mapping.test.ts` (original column positions, a
name joined from two columns, what the columns step says is missing — the
name, a needed field, a field chosen twice, an unnamed detail, an unfillable
field — required/default/read-only destinations,
cross-language property keys, blocked lifecycle recovery, safe errors and the
request contracts). Run package tests through Turbo with `DATABASE_URL`
supplied as required by [the testing standard](../standards/testing.md).

The focused API suite runs real spreadsheet bytes including LinkedIn's
archive, provider HTTP fixtures, the three service adapters against recorded
answers, sign-in sessions and their encrypted tokens, pasted text with a
scripted model, contact lists, exact saved-version authorization, PostgreSQL
claims and receipts, cleanup, and encryption-root rotation. Use a dedicated
disposable database, generate Prisma and apply migrations before running it;
do not use the shared dev DB. With that database's `DATABASE_URL` exported:

```sh
pnpm prisma:generate
pnpm --filter @nessie/api prisma:migrate:deploy
pnpm exec turbo run test:customer-imports --filter=@nessie/api --concurrency=2
```

The ordinary API test glob includes these regression files too. Provider,
service and model responses are controlled fixtures; passing this suite does
not claim a live CRM write, a live Mailchimp, LinkedIn or HubSpot read, or
production promotion.
