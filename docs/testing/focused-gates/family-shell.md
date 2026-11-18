# The family shell

The frame a family team's screens sit in
([navigation](../../navigation/overview.md#family-shell),
[the family look](../../standards/family-shell.md)). Run from the repository root:

```sh
pnpm exec turbo run test:family-shell --filter=@nessie/admin
pnpm lint:navigation-surfaces
node scripts/lint-translations.mjs && node --test scripts/lint-translation-scopes.test.mjs scripts/lint-translations.test.mjs
node scripts/lint-admin-layers.mjs
```

- `test:family-shell` (unit, no database): the JSON section list and the
  registry agree; every section is a tab root under `/family`, owned by its own
  section; no work route classifies as family; Safe and Parents only for
  parents, with the supervised gate ready; navigation items end with Me and
  never show Setup; family namespaces are scoped to `en-GB` and `cs`, a family
  offers those two languages, and a language without a family namespace reads
  it in English; the route code-splitting and surface totality gates, which
  now read each section's own route and surface files.
- `lint:navigation-surfaces`: every family route has a row and no row is dead.
- The translation tests: a `family-*` namespace is required in English and
  Czech, optional elsewhere, checked when present, registered as a quoted key,
  never in the start-up list, and a namespace added later is covered as is.
- The layer gate admits exactly one upward edge, `navigation/family-surfaces.ts`
  to each section's `surfaces.ts`.

The headless browser journey runs locally, never in CI, against a real local
API and admin on this worktree's ports (recipe and timings in
[the build contract's As built](../../plans/2026-11-17-family-teams/as-built.md#wave-1-the-family-shell)):

```sh
export DATABASE_URL=postgresql://…   # a migrated local database
export FAMILY_SHELL_EVIDENCE_DIR=/absolute/folder/outside/the/checkout
pnpm --filter @nessie/admin test:e2e:family-shell
```

It makes the signed-in local team a family, opens every section at 1280 and
390 px and checks its title (Home's is its greeting), the rail, the tab bar
and its More sheet, that work routes land on family Home or on the family
screen they name (`/channels` on Chat), that an ordinary member (a child or other
grown-up) gets neither Safe nor Parents, that Czech loads, and that the team as
a work team keeps the work shell with a family route landing on `/channels`.
It leaves the team a family. Not covered: a native app (its tab parser refuses
the family list today), a real UOA sign-in, and the `/app` base path on the
family host.
