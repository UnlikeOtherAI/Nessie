# A family's address, creation and sign-in

Creating a family, the one address every family uses and sign-in from the
family website ([the standard](../../standards/team-hosts.md#a-family-has-no-address-of-its-own),
[the build contract](../../plans/2026-11-17-family-teams/as-built.md)).
Run with `DATABASE_URL` and `TZ=UTC` exported:

```sh
pnpm exec turbo run test:family-address --filter=@nessie/api --filter=@nessie/admin --concurrency=1
pnpm --filter @nessie/admin test:ui -- test/create-team-dialog-scope.test.ts
pnpm --filter @nessie/admin test:e2e:family-address
```

- `@nessie/api`: `NESSIE_FAMILY_ORIGIN` must be a bare https origin (http
  only on `localhost`); the family host is matched exactly, and CORS and the
  sign-in redirect list refuse `evil-family.<base>` and
  `family.<base>.evil.test`; the generated organisation address is random and
  legal for UOA; `/api/hosts/tls-check` refuses a family's organisation and
  team hosts and `/api/hosts/resolve` answers them `kind: null`, while the
  family host answers its app folder. Against Postgres: a family is created
  with a generated address, a retry with the same key replays it without a
  second UOA call, the same key asking for another interface is `409
  IDEMPOTENCY_KEY_REUSED`, a family with a `slug` is `400`, a work
  organisation is created as before, and the team is born a family where it
  is materialized only when its creator enters. The existing handoff, landing,
  CORS and login-handoff suites run beside them.
- `@nessie/admin`: the family website's answers are read and bounded, kept in
  `sessionStorage` and never in a cookie; a first sign-in with no doorway goes
  to the "family or work" question and a family sign-up keeps its own return;
  a switch to a family goes to the family address, and inside it the router
  moves.
- The local UI test renders the create dialog: the Family choice asks for a
  name and nothing else.
- The headless journey (1280 and 390 px, mocked API, screenshots in
  `~/.nessie/testing/family-address`): a family is created from the team
  menu's dialog and opens its setup route; and the admin is served under
  `/app` behind a local proxy whose root is a stand-in website, where the
  family website's sign-up link signs in, the code arrives on `/app/login`,
  the family is created and its setup opens with the answers still there, the
  manifest is the family one and the service worker's scope is `/app/`; and
  somebody already signed in who opens a crafted sign-up link is shown the
  name and nothing is created.
- The installed-shell fixture restores a work team in Nessie Family, retries a
  failed switch to an existing family and opens Family Chat. Reloading with
  that family selected makes no further switch. It also checks both installed
  apps with an account that only has teams for the other interface.

The UI test and the journey never run in CI. Neither covers a real UOA: the
provider's account chooser, whether UOA asks a brand-new person to found an
organisation before returning, and UOA accepting the family redirect are
unverified until the integration is configured.
