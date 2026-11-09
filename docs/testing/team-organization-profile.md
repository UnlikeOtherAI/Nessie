# Team and organisation profile forms

For the team and organisation profile forms, run the local headless
`pnpm --filter @nessie/admin test:e2e:team-organization-profile` with
`PROFILE_SCREENSHOTS` set to an absolute directory outside the worktree and
`CHROMIUM_PATH` set to the installed browser. It starts its own hot-reload
admin on the configured worktree port, using the UI catalog source aliases.
Managed, local and refused-save states run at 1280 and 390 pixels. The journey
checks visible labels above inputs, card bounds, horizontal overflow, name
autosave and explicit address confirmation. `--before` captures the same
fixture without the new geometry assertions. It never contacts UOA or runs in CI.

## Team rename backend

Run `pnpm exec turbo run test:team-rename --filter=@nessie/api --concurrency=2`
with `DATABASE_URL` exported. The two route suites cover the team profile and
legacy project settings doorway, the signed upstream PUT and normalized name,
provider refusals and outages, missing identity, selected-team isolation,
organisation administration, unchanged names and ordinary local project edits.
No admin rendering or native inputs change in this backend gate. The headless
profile forms journey above covers layout and rename controls.
