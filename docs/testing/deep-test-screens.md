# DeepTest screens

Nessie is the interface for DeepTest, which itself runs headless. The screens
are under **Dev › DeepTest**, in the Projects menu and, for architecture, inside
every project. They read Nessie's API (`/api/v1/integrations/deeptest/*`), which
reads identity and the agreement from UnlikeOtherAI's sign-in service and reviews
from DeepTest. Only the example report is made up, and it says so. Who may do
what, and how findings become tickets, is in
[code reviews](../standards/deeptest-reviews.md).

## Where the screens are

| Address | Screen |
| --- | --- |
| `/dev/deeptest` | Welcome with the three steps; once the reader has access, the security projects and Access |
| `/dev/deeptest/agreement` | The organisation's agreement, to read and to sign |
| `/dev/deeptest/example` | An example report, open to anybody who can open Dev |
| `/dev/deeptest/example/findings/:findingId` | One finding of the example report |
| `/projects/security/:projectId` | A security project: its review's tracks, findings, reports, what was checked, its reviews. The gate, for a member whose identity is not verified |
| `/projects/security/:projectId/findings/:findingId` | One finding |
| `/projects/:projectId/architecture` | **Architecture** in an ordinary project: the same review page, for whoever can open the project |
| `/projects/:projectId/architecture/findings/:findingId` | One finding of it |

Doorways: the **DeepTest** row in Dev's menu (`buildDevMenuModel`), and one row
for each security project in the Projects menu (`buildProjectsMenuModel`), with
the warning triangle where a project's picture goes and a lock while the
reader's identity is not verified. The gate points back to Dev › DeepTest.
**Architecture** is a section of each project's menu (`project-sections.ts`).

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
page assistant is offered on the DeepTest pages as on any other page, and reads
a security project's page only as the member who has it open.

Routed pages are `admin/src/pages/DevDeepTestPage.tsx` and
`SecurityProjectPage.tsx`; `ReviewPage.tsx` draws the review of either kind of
project. Components live in
`admin/src/components/features/deep-test/` and take their data as props
(`admin/src/lib/deep-test-model.ts` names the shapes).

## Where the data comes from

- `admin/src/facades/deeptest/hooks.ts` reads and writes everything the pages
  show. The routes are in `api/src/routes/integrations/deeptest*.ts`; the
  services are `api/src/services/deeptest-*.ts`: `access` (identity and
  agreement), `review-project` (who may open a project), `projects`,
  `start` and `launch` (starting a review), `review-detail` and `review-sync`
  (reading one), `findings`, `import` (tickets, epics, ignoring), `inference`,
  `reports`, `operations` (the same for programs) and `mapper`, which turns
  DeepTest's records into the shapes of `packages/schemas/src/deeptest.ts`.
- `example/` holds the made-up organisation: its people, three security
  projects and a finished review's seven findings. `/dev/deeptest/example`
  draws them, and so does the picture suite below.
- `preview/` is left from the time before the API. No page reads it; only
  `admin/test/dev-deep-test-preview-people.test.ts` does.

## What the screens promise

- **Repository.** GitHub, GitLab and any other Git server are read the same
  way: an address, a branch and a read-only token. The token is stored
  encrypted (`DeepTestRepository.encryptedGitToken`), can be replaced or removed
  in the start dialog, and is dropped when the address changes, so it is never
  sent to another repository. The team's GitHub connection is not used, because
  its credential never leaves the connector.
- **First review.** Creating a project starts it, and the answer's
  `reviewStarted` says whether it did. The server judges by the status DeepTest
  gives the new review (`reviewWillRun` in the mapper), not by the request
  having been accepted. The project is kept either way. `investigationId` is
  null when no review was created (**Start a review** tries again) and set when
  one exists but waits for a person (**Review again**).
- **Tickets.** A finding has no ticket until somebody chooses **Create ticket** on
  it or **Create tickets** for many. The dialog shows how many tickets and which
  epics it will make before it makes them.
- **Where it runs.** The start dialog offers external inference and Nessie
  inference; one that is not available is greyed out. No model name is shown.

## Tracks, live progress and reports

A review is one DeepTest job with a track for each thing it looks at: Security
review, Architecture and Decepticon. DeepTest runs one investigation per track.

- **States.** Nessie's words for DeepTest's states are in
  `api/src/services/deeptest-mapper.ts`. A paused review or track has the state
  `stopped` and `paused: true`, so the phone apps, which have no pausing, still
  read it correctly. `stuck` ("Needs you") means that DeepTest could not finish
  some of its checks; the track's card says why and offers Retry.
- **Live progress.** The page opens
  `/api/v1/integrations/deeptest/projects/:projectId/ws`
  (`api/src/routes/integrations/deeptest-ws.ts`), which relays DeepTest's own
  stream after the same identity, agreement and membership checks as every
  other read, and repeats them every 30 seconds. A page that opens gets only
  the findings and reports that arrive from then on; one that lost its
  connection asks for what it missed (`after`). DeepTest's raw event data is
  not relayed.
- **Reports.** DeepTest makes an HTML and a JSON report when a track finishes.
  Others (Markdown, PDF) are made on request. An HTML report is shown in a
  sandboxed frame.
- **A finding.** The date to fix it by counts from when it was found: 2 days
  for Critical, 7 for High, 30 for Medium and 90 for Low
  (`finding.target.*` names the same targets; change both together). The
  second opinion is the DeepTest reviewer's own ruling. A finding that reviewer
  turned down is left out of the list and the counts, and its page returns to
  the project. DeepTest sends no scores, steps or checks for a finding, so the
  page leaves those parts out; the example report still shows them.
- **Reviews started elsewhere.** A review of the same repository that was
  started in DeepTest itself is taken into the project once it is five minutes
  old, unless another project already has it.

The phone apps have the same pages in their own design system: tracks, progress,
findings, tickets, ignoring, reports and the start sheet. While a review runs they
read it again every ten seconds instead of keeping the live connection open.

## Who owns what

- A person's identity check (Stripe Identity) and the organisation's signed
  agreement belong to UnlikeOtherAI's sign-in service. Nessie reads both
  through its API and stores neither.
- That a project is a security project, its repository and its findings'
  tickets belong to Nessie.
- Reviews, findings, coverage and reports come from DeepTest.

## Not built yet

The GitHub and GitLab connections. The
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
- `api/test/deeptest-import.test.ts` and `deeptest-operations.test.ts` cover
  tickets, epics, ignoring and what programs may do, against Postgres;
  `admin/test/deep-test-triage.test.ts` and `deep-test-page-tools.test.ts` the
  page's grouping and its own tools.
- `test/projects-menu-model.test.ts` covers the security rows in the Projects
  menu; `test/project-avatar.test.ts` the warning triangle;
  `test/navigation-surfaces-total.test.ts` and `test/route-code-splitting.test.ts`
  the new routes.

UI suites stay out of CI ([testing](testing.md)).
