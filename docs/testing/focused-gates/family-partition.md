# Two apps, one sign-in

Nessie Family and Nessie for work as separate apps with one sign-in
([the standard](../../standards/two-apps.md)). Run with `DATABASE_URL` and
`TZ=UTC` exported:

```sh
pnpm exec turbo run test:family-partition --filter=@nessie/api --filter=@nessie/worker --filter=@nessie/admin --concurrency=1
FAMILY_PARTITION_EVIDENCE_DIR=… pnpm --filter @nessie/admin test:e2e:family-partition
```

- `@nessie/api` (`test/app-partition.test.ts`, `test/app-partition-routes.test.ts`,
  then the family creation and address suites): a sign-in's app is its exact
  redirect and a request's address its exact `Origin`, look-alikes are work;
  the token's app cannot be edited and a renewal keeps the stored one;
  admission refuses a session at the other app's address in both directions
  and treats a selected team of the other interface as not the person's, with
  only `withoutAppTeam` routes open; `/me` lists hold the app's teams only;
  a local sign-in lands in a team of its app or in none; a switch, a refresh,
  the accounts list, a UOA switch and an invitation acceptance across apps
  are refused; a family's invitation returns to the family sign-in and a
  work team's to the work one; a new team's interface is the session's, not
  the body's; the creator's own unentered family counts as a family; the
  app-team pick is the last used there, else stable; without a family address
  nothing changes.
- `@nessie/worker` (`test/push-app.test.ts`): a push's app is its team's (an
  organisation's own push, its teams'), the native and web fan-outs ask only
  for that app's registrations, and without a family address for all.
- `@nessie/admin` (`test/family-partition.test.ts` with the entry and Me
  units): the shell is held back for a session with no team in its app; the
  work app has no Family choice, sends no interface and asks no question at a
  first sign-in; "Your families" names families only.
- The journey (real API in local mode, the family address behind a proxy on
  port 5612, 1280 and 390 px, English and Czech, on a freshly migrated
  database): a person with a work team and a family sees only the family at
  the family address, cannot reach the work team by id or address, sees only
  the work team at the work address with no Family choice; a work session is
  not signed in at the family address; a person with only a work team is asked
  to make a family and shown nothing of work. The family-address journey
  (`test:e2e:family-address`, mocked sign-in service) checks the work create
  dialog has no Family choice and that a family's invitation opened in the
  work app leaves for the family address without entering the team.

Never in CI: the journey and the admin UI suites. Not covered: a real UOA
sign-in and its hosted chooser, and push to real devices.
