# Family Home and the faults it closed

What [the family build contract → Home](../../plans/2026-11-17-family-teams/build.md),
[setup flows → coming back from a consent screen](../../standards/setup-flows.md#coming-back-from-a-consent-screen),
[person settings → notices a person dismissed](../../standards/person-settings.md#notices-a-person-dismissed),
[the family shell](../../standards/family-shell.md#shared-parts) and
[navigation → Family shell](../../navigation/overview.md#family-shell) promise,
checked. From the repository root, with `DATABASE_URL` exported for a migrated
database and `TZ=UTC`:

```sh
pnpm exec turbo run test:family-home --concurrency=1 \
  --filter=@nessie/schemas --filter=@nessie/api --filter=@nessie/admin
pnpm lint:translations && pnpm lint:navigation-surfaces
```

- `@nessie/schemas` (its whole suite runs; the new file is
  `person-notices.test.ts`): `person.dismissedNotices` keeps short lower-case
  names, at most 32, each once, letting the oldest go when full; it is
  personal-only, so an organisation row, a team row, a lock and any value its
  schema refuses are refused.
- `@nessie/api`: `comms-return-address.test.ts` keeps a return under the
  team's own app address (exact origin, inside the app's folder) and refuses
  the near misses: another origin, a lookalike or suffixed host, `user@host`,
  credentials, another scheme or port, a sibling folder (`/application`,
  `/apps`), the bare origin when the app has a folder, `..` and `%2e%2e` out
  of the folder, a protocol-relative or relative address, `javascript:` and
  `data:`; a family returns only to the family address, a work team only to
  the admin's own; the callback adds its outcome to the kept address or lands
  on Settings › Accounts. `scoped-settings-person.test.ts` refuses
  `person.dismissedNotices` at any scope but the person's own;
  `member-supervision-db.test.ts` (Postgres) reads an ordinary agent in the
  supervisors' list as not the member's assistant.
- `@nessie/admin` (`test/family-home.test.ts`, with the shell's navigation
  tests): which cards a parent, another grown-up and a child get; the greeting
  by hour and first name; a helper's newest reply in the last seven days and
  never a deleted, withheld, threaded, file-only or system row; at most three
  replies, newest first; To do on Home is the person's and nobody's,
  overdue and today's first, at most five; a ticked item keeps its place; a
  child's line counts today's chats and names the newest; a family names
  every assistant Nessie and a work team keeps the stored name; a child is
  offered a helper only through a chat they have or one the server starts;
  and every work address a family meets maps to its family screen, anything
  else to none. Home's words exist in English and Czech alike and never say a
  work word.

## The journey

Local only, headless, on a **fresh** migrated database (its first pass expects
a family with nothing in it), with this worktree's ports:

```sh
FAMILY_HOME_EVIDENCE_DIR=C:\BuildArtifacts\nessie\fam-home\journey \
  pnpm --filter @nessie/admin test:e2e:family-home
```

It starts its own API and admin (or adopts this worktree's), makes the
signed-in team a family, and at 1280 and 390 px checks: an empty family's
Home (every card empty, the Helpers shelf offered, Finish setting up); one
card failing by itself and Try again; then, seeded (`e2e/family-home/seed.mjs`:
a child and another grown-up who sign in for real, Basil and Digit hired, the
child's chats with Digit and his Nessie, the parent's with Basil, a house rule,
both lists), the parent's Home with every card, ticking and adding on
Shopping, the helper's reply opening its chat, Ask Nessie opening the chat with
the question in it, Read opening the child's page where his assistant is
"Nessie"; the same Home in Czech; another grown-up's (no Children, no empty
helpers card); the child's (his helpers first, the rules line once, dismissed
and stored with him, gone on the phone). Then the closed faults with a screen:
work addresses opening family screens, the plain chat box and its `@` list,
Lists in the colour a person chose, a note's toolbar, Allow calendar on Me,
Setup's consent return and its refusal line, and a long title on a phone.

Re-run the journeys of the sections it touches, each on a fresh database:
`test:e2e:family-shell`, `family-chat`, `family-lists`, `family-calendar`,
`family-parents`, `family-setup`, `family-me`, `family-notes-safe` and
`family-helpers`.
