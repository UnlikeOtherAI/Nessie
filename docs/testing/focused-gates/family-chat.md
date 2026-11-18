# Family Chat and a family's starting set

What a family starts with ([the team model](../../standards/team-model/family.md#what-a-family-starts-with))
and the family's Chat section (`admin/src/family/chat`). Run from the
repository root, with `DATABASE_URL` exported for a migrated database:

```sh
pnpm exec turbo run test:family-chat --filter=@nessie/schemas --filter=@nessie/team-admin --filter=@nessie/api --filter=@nessie/admin
pnpm exec turbo run test:family-shell --filter=@nessie/admin
pnpm lint:navigation-surfaces
pnpm lint:translations
```

- `@nessie/schemas test:family-chat` (no database): each find rule picks its
  item by structure, never by name, including two rows written in the same
  millisecond.
- `@nessie/team-admin test:family-chat` (database): a family gets the chat,
  both lists with their columns, the protected parents' project and the notes
  space; a second run adds nothing; an interrupted first attempt leaves
  nothing and the next completes; a team with part of the set gets only what
  is missing and keeps what the family renamed; a work team gets nothing
  beyond what every team has; the Czech names.
- `@nessie/api test:family-chat` (database): the real path. A family created
  through `POST /api/teams/organizations` with `language: "cs"` is
  materialized with its starting set under the family's name, the person
  enters the family chat, an unknown language is refused, and a work
  organisation gets no starting set.
- `@nessie/admin test:family-chat` (unit): the chat list's order (the family
  chat first, then newest first), what each chat is called, which rooms are
  chats, New chat choosing one-to-one or group, who New chat offers, the New
  chat address with people or a helper chosen, and the surface rows, with the
  family shell's navigation gates.

The headless browser journey runs locally, never in CI, against a real local
API and admin on this worktree's ports, started or reused (recipe in
[the build contract](../../plans/2026-11-17-family-teams/build.md#as-built)):

```sh
FAMILY_CHAT_EVIDENCE_DIR=/absolute/folder/outside/the/checkout \
  pnpm --filter @nessie/admin test:e2e:family-chat
```

It makes the signed-in local team a family, checks it has its family chat and
both lists, adds two people (or reuses them), then at 1280 px reads the family
chat beside the list and sends a message, starts a one-to-one chat and a named
group chat, opens Add people, renames the group and leaves it, and checks the
family chat offers no way to leave; at 390 px it checks the list, a chat and
New chat are separate screens and Back returns to the list; and a Czech reader
gets the Czech words. On a failure it saves `failure.png` beside the
screenshots.
