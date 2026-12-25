# DeepTest screens

Nessie is the interface for DeepTest, which itself runs headless. The screens
are in the product, under **Dev › DeepTest** and in the Projects menu, and run
on example data: nothing reads an API yet, no identity is checked, no agreement
is signed and no repository is read. Every page says so in a notice at its top.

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
(`admin/src/lib/deep-test-model.ts` names the shapes).

## The example data

- `example/` holds the made-up organisation: its people, three security
  projects, a finished review's seven findings and the placeholder agreement.
- `preview/preview-store.ts` keeps what the reader did, in the browser tab's
  session storage: how far they got through the steps, and the projects. It
  grants nothing and is sent nowhere. The Projects menu reads it on first load,
  so it imports none of the example data.
- `preview/useDeepTestPreview.ts` turns the two into what the pages draw, under
  the reader's own name, and holds the actions: verify (answers after a
  moment), sign, ask a colleague, start a project, start a review.
- The notice on Dev › DeepTest has a **Show** menu that jumps to each state a
  person can be in: first visit, identity refused, verified but unsigned,
  somebody asked to sign, added to a project without a verified identity,
  access complete with and without projects.

When the API exists, the routed pages read it in place of
`useDeepTestPreview`; the store, the notice and the `/projects/security/…`
addresses go, and a security project becomes a project like any other with a
Security section (`/projects/:projectId/security`).

## Who owns what

- A person's identity check (Stripe Identity) and the organisation's signed
  agreement belong to UnlikeOtherAI's sign-in service. Nessie reads both
  through its API and stores neither.
- That a project is a security project, its repository and its findings'
  tickets belong to Nessie.
- Reviews, findings, coverage and reports come from DeepTest.

## Not built yet

The API and its MCP and WebMCP tools; the Stripe identity check and the
agreement in UnlikeOtherAI's sign-in service; security projects as real
projects with a board, documents and chat; hiding those from members who are
not verified, in search results and notifications as well; writing findings as
tickets; the legal text of the agreement (the wording shown is a placeholder).
The [Dev guide](https://nessie.works/docs/dev#deeptest) covers the preview.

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
  pages signed in, in the real admin on a seeded team, at 1280 and 390 px: Dev's
  menu row, the example report and Back, verify, the agreement page, a new
  project with an invitee and a reload, Access listing both people in the new
  project and hiding the list when there are no projects, the security rows among the
  team's own project in the Projects menu, a finding, where the preview stops,
  the gate for a colleague who is not verified, and no security project for
  somebody new. At every
  pictured state it also checks that nothing of DeepTest reaches past the
  screen's right edge, which is how a too-wide control cuts a phone page off.
  On the phone it checks that Back and the team switcher stay clear of a
  security project's title; on the wide screen, that the header's Help
  doorway opens the shell's rail with DeepTest's help in it.
  It starts a disposable PostgreSQL through Docker and needs the API's and the
  worker's packages built; pictures go to `~/.nessie/testing/deep-test-shell`.
- `test/projects-menu-model.test.ts` covers the security rows in the Projects
  menu; `test/project-avatar.test.ts` the warning triangle;
  `test/navigation-surfaces-total.test.ts` and `test/route-code-splitting.test.ts`
  the new routes.

UI suites stay out of CI ([testing](testing.md)).
