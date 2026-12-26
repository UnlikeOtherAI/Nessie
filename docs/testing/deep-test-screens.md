# DeepTest screens

Nessie is the interface for DeepTest, which itself runs headless. The screens
are under **Dev › DeepTest** and in the Projects menu. They read Nessie's API
(`/api/v1/integrations/deeptest/*`), which reads identity and the agreement from
UnlikeOtherAI's sign-in service and reviews from DeepTest. Only the example
report is made up, and it says so.

## Where the screens are

| Address | Screen |
| --- | --- |
| `/dev/deeptest` | Welcome with the three steps; once the reader has access, the security projects and Access |
| `/dev/deeptest/agreement` | The organisation's agreement, to read and to sign |
| `/dev/deeptest/example` | An example report, open to anybody who can open Dev |
| `/dev/deeptest/example/findings/:findingId` | One finding of the example report |
| `/projects/security/:projectId` | A security project: its findings, what was checked, its reviews. The gate, for a member whose identity is not verified |
| `/projects/security/:projectId/findings/:findingId` | One finding |

Doorways: the **DeepTest** row in Dev's menu (`buildDevMenuModel`), and one row
for each security project in the Projects menu (`buildProjectsMenuModel`), with
the warning triangle where a project's picture goes and a lock while the
reader's identity is not verified. The gate points back to Dev › DeepTest.

On a phone the header starts with Back and the team, and a mark placed after
them is drawn on top of the team's own. So there the pages keep their mark out
of the header (`useHeaderMark`), a security project's page starts with the
warning triangle and the project's name (`SecurityProjectLine`), and the
header's actions are their marks alone: the plus for "New project" on Dev ›
DeepTest, and on a security project "Start review" and its members. The team
switcher's chevron goes when the switcher has no room for it beside Back
(`.mobile-web-home-team` in `admin/src/styles.css`), on every page.

Each route is also listed in `packages/schemas/src/site-agent-routes.ts`. A
route missing there is treated as closed to the page assistant, and the shell
then draws no Help rail for it either: the rail's column stays blank. So the
page assistant is offered on the DeepTest pages as on any other page. Whether
it may read a security project's page once the findings are real is not
decided.

Routed pages are `admin/src/pages/DevDeepTestPage.tsx` and
`SecurityProjectPage.tsx`. Components live in
`admin/src/components/features/deep-test/` and take their data as props
(`deep-test-model.ts` names the shapes).

## Where the data comes from

- `admin/src/facades/deeptest/hooks.ts` reads and writes everything the pages
  show. The routes are in `api/src/routes/integrations/deeptest.ts`; the
  services beside them are `deeptest-access.ts` (identity, agreement, who is in
  a project), `deeptest-projects.ts` (projects and reviews),
  `deeptest-findings.ts` (findings, tickets, members) and `deeptest-mapper.ts`,
  which turns DeepTest's records into the shapes of
  `packages/schemas/src/deeptest.ts`.
- `example/` holds the made-up organisation. The example report and the picture
  suite below use it.
- `preview/` is left from the time before the API. No page reads it; only
  `admin/test/dev-deep-test-preview-people.test.ts` does.

## What the screens promise

- **Repository.** GitHub, GitLab and any other Git server are read the same
  way: an address, a branch and a read-only token. The token is stored
  encrypted (`SecurityProject.encryptedGitToken`). The team's GitHub connection
  is not used, because its credential never leaves the connector. There is no
  route that replaces a project's token; a new token needs a new project.
- **First review.** Creating a project starts it, and the answer's
  `reviewStarted` says whether it did. DeepTest2 starts a new investigation
  itself after preparing the source and refuses a start before that, so the
  server judges by the investigation's status, not by the start request. The
  project is kept either way. `investigationId` is null when no review was
  created (**Start a review** tries again) and set when one is waiting for a
  person (**Review again**).
- **Fix targets.** Critical 48 hours, High 7 days, Medium 30 days, Low the next
  quarter (90 days). DeepTest sends no due date: `fixDueAt` in the mapper counts
  it from when the finding was made, and `finding.target.*` names the same
  targets. Change both together.
- **Tickets.** A finding has no ticket until somebody chooses **Ticket** on it.

## Who owns what

- A person's identity check (Stripe Identity) and the organisation's signed
  agreement belong to UnlikeOtherAI's sign-in service. Nessie reads both
  through its API and stores neither.
- That a project is a security project, its repository and its findings'
  tickets belong to Nessie.
- Reviews, findings, coverage and reports come from DeepTest.

## Not built yet

MCP and WebMCP tools for DeepTest, and replacing a project's access token. The
[DeepTest guide](https://nessie.works/docs/deeptest) covers the screens.

## Verification

- `pnpm --filter @nessie/admin test:e2e:deep-test` draws every state of the
  components at 1280 and 390 px into `~/.nessie/testing/deep-test`, including
  the ones the example data never reaches (a review that is stuck, clean or not
  started; each dialog step). It then presses the first-time path (example
  report, verify, sign with a role and both declarations, a new project on
  another Git server, a finding and its ticket) and checks that a member who is
  not verified gets the gate on four project paths, with no finding text and no
  section rows. Its fixture (`admin/e2e/deep-test/`) has its own router and
  draws the Projects menu as it will read once a security project has every
  project section; its header comment lists the query switches.
- `pnpm --filter @nessie/admin test:e2e:deep-test-shell` walks the routed
  pages signed in, in the real admin on a seeded team, at 1280 and 390 px, with
  DeepTest's answers served by the suite: Dev's menu row, the example report and
  Back, verify, the agreement page, a new project with an invitee and a reload,
  Access listing both people, the security rows in the Projects menu, a finding
  and its ticket, the Members dialog, and the gate for a colleague who is not
  verified. At every
  pictured state it also checks that nothing of DeepTest reaches past the
  screen's right edge, which is how a too-wide control cuts a phone page off.
  On the phone it checks that Back and the team switcher stay clear of a
  security project's title; on the wide screen, that the header's Help
  doorway opens the shell's rail with DeepTest's help in it.
  It starts a disposable PostgreSQL through Docker and needs the API's and the
  worker's packages built; pictures go to `~/.nessie/testing/deep-test-shell`.
- `admin/test/project-security-dialogs.test.tsx` covers the new-project and
  members dialogs; `api/test/deeptest-access-and-projects.test.ts` the services,
  with fix dates and repository addresses.
- `test/projects-menu-model.test.ts` covers the security rows in the Projects
  menu; `test/project-avatar.test.ts` the warning triangle;
  `test/navigation-surfaces-total.test.ts` and `test/route-code-splitting.test.ts`
  the new routes.

UI suites stay out of CI ([testing](testing.md)).
