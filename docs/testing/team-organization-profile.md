# Team and organisation profile forms

For the team and organisation profile forms, run the local headless
`pnpm --filter @nessie/admin test:e2e:team-organization-profile` with
`CHROMIUM_PATH` set to the installed browser. It starts its own hot-reload
admin on the configured worktree port, using the UI catalog source aliases.
Managed, local and refused-save states run at 1280 and 390 pixels. The journey
checks visible labels above inputs, card bounds, horizontal overflow, name
autosave, the organisation's explicit Save button and explicit address confirmation.
It captures no images by default. `--capture` requires `PROFILE_SCREENSHOTS`
outside the worktree and captures twelve images; count them against the PR cap
before opting in. `--before --capture` uses the same fixture without the new
geometry assertions. It never contacts UOA or runs in CI.

## Team rename backend

Project and team names are independent, including the original project linked
by `Team.projectId`. **Project → Settings → General** changes only the Nessie
project through `PATCH /api/projects/:projectId`, under the ordinary project
modifier permission. **Admin → Team → General** changes the selected team's
name through `PATCH /api/teams/:teamId`; a bound team's rename goes to UOA and
never changes its projects. Sign-in preserves existing project names. Correct
an accidental team rename through the team form and UOA API; never copy the
team name into local records or infer its intended name from a project.

Run `pnpm exec turbo run test:team-rename --filter=@nessie/api --concurrency=2`
with `DATABASE_URL` exported. The two route suites cover independent project
and team names, including the team's original project. Project members can
rename that project without team administration or an upstream write. Team
renames retain the signed upstream PUT, normalized name, provider refusals and
outages, missing-identity checks and selected-team isolation. Restoring a team
name leaves the renamed project untouched; invalid project fields and refused
project access still prevent local writes.
No admin rendering or native inputs change in this backend gate. The headless
profile forms journey above covers layout and rename controls.
