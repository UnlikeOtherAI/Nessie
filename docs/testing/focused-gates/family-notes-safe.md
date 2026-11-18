# The family Notes and Safe

What Notes and the Safe ([as built](../../plans/2026-11-17-family-teams/as-built.md#wave-2-notes-and-safe))
promise, checked. A note is a document: the family notes are the family
project's documents space and a person's own notes are their personal space.
The Safe is the secrets and documents space of the parents' project, opened
by the parents and any grown-up a parent has made a member of it.

From the repository root, with `DATABASE_URL` exported for a migrated
database and `TZ=UTC`:

```sh
pnpm exec turbo run test:family-notes-safe --concurrency=1 --filter=@nessie/api --filter=@nessie/admin
pnpm exec turbo run test:family-shell --concurrency=1 --filter=@nessie/admin
pnpm lint:translations && pnpm lint:navigation-surfaces
```

- `@nessie/api` (Postgres, `test/family-notes-safe-db.test.ts`), on a family
  made by `applyTeamInterface` with a parent, a grown-up and a supervised
  child:
  - `findTeamNotesSpace` and `POST /api/knowledge-base/projects/:id/documents`
    name the same family notes space; everyone reads and writes it.
  - Each person's My Docs is read by its owner only: a parent does not read a
    child's, a child does not read a parent's.
  - A child does not list the parents' project (`GET /api/projects`), is
    refused its members (`404`) and its documents space, and lists none of its
    secrets.
  - `POST /api/projects/:projectId/members` refuses a supervised member for a
    protected project (`403 SUPERVISED_MEMBER_PROTECTED_PROJECT`), asked by a
    parent or by a grown-up who was let in; an ordinary project still admits
    them.
  - A grown-up lists the parents' project, reads and writes its documents and
    lists its secrets only between being added and being taken off.
  - `GET /api/secrets` answers `no-store` and no list read contains a value or
    a vault location; a grown-up let in writes a project secret (a protected
    project's members manage its secrets) and a child is refused one; a
    grown-up let in can let another grown-up in through the API.
- `@nessie/admin` (unit, `test/family-notes-safe.test.ts`): a shelf lists live
  documents only, newest first; search needs every typed word in the title or
  the line, in any language; a note's line is the first text of its body
  without markup; a note is `splitInline` beside the shelves and its own
  screen on a phone; a login's details survive the description encoding, a
  secret saved on Access keys reads as a login, a web address links only for
  http and https, and the secret's name is a valid key; the Safe lists only
  the live secrets of the parents' project; the Safe section shows to parents
  and to a grown-up let in (`familyViewer(me, { keepsSafe })`), never to a
  supervised member, and letting someone in opens nothing else; who can open
  it lists parents first and skips people who never signed in; the Safe's
  documents are its files without folders. The gate also runs the family
  shell's navigation, the route and surface totals and the work document
  editor's tests, which `usePageAutosave` now serves.

## The headless journey

Local only, never in CI, against a real local API and admin on this
worktree's ports (recipe in
[as built](../../plans/2026-11-17-family-teams/as-built.md#wave-1-the-family-shell)):

```sh
export DATABASE_URL=postgresql://…   # a migrated local database
export FAMILY_NOTES_SAFE_EVIDENCE_DIR=/absolute/folder/outside/the/checkout
pnpm --filter @nessie/admin test:e2e:family-notes-safe
```

It makes the local team a family with Gran (`gran-family-notes@example.test`)
and Tom (`tom-family-notes@example.test`, marked supervised), then:

- 1280 px, the parent: writes a family note and a note of their own; each
  saves with its line; search narrows both shelves.
- Gran sees the family note and not the parent's own; she has no Safe, and
  its address lands on Home.
- The parent adds a login: saved, its row shows the details with the password
  hidden; or, on an install with no secret vault (local development), the
  form says nothing was saved and clears the password. Uploads a document,
  opens it in the shared viewer, renames it; lets Gran in with her switch;
  Tom is not listed.
- Gran, let in, has the Safe in her menu, reads its documents, and has no
  Who can open it, and may add a login. Taken off, she loses it in the menu, at
  its address and from `GET /api/projects`.
- 390 px, Tom: the Safe's address lands on Home, More has no Safe, the server
  refuses its members and documents, and a parent cannot add him; he reads
  the family note, not the parent's.
- 390 px, the parent: the shelves and a note are separate screens; the Safe's
  three tabs.
- Czech at 1280 and 390 px: Notes, the Safe's documents and the login form.

Every screenshot is checked for the typed password before it is taken.
