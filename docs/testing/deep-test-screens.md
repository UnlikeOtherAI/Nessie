# DeepTest screens

Nessie is the interface for DeepTest, which itself runs headless. This change
adds the screens only, over mock data: nothing here reads an API, and no route
or menu entry reaches them in the product yet.

## What the screens are

Components live in `admin/src/components/features/deep-test/` and take their
data as props (`deep-test-model.ts` names the shapes). The fixture in
`admin/e2e/deep-test/` fills them and stands in for the routes they will have:

| Route | Screen |
| --- | --- |
| `/dev/deeptest` | Welcome with the three steps, or the security projects and Access once the reader has access |
| `/dev/deeptest/agreement` | The organisation's agreement, to read and to sign |
| `/dev/deeptest/example` | An example report, open to anybody in the team |
| `/projects/:id/security` | A security project's findings, what was checked, and its reviews |
| `/projects/:id/security/findings/:findingId` | One finding |
| any other `/projects/:id/*` of a security project | The gate, for a member whose identity is not verified |

A security project is an ordinary project with `ProjectAvatar security` (the
warning triangle in place of its picture) and a Security section. Each finding
is a ticket on the project's board; the finding page links to it.

## Who owns what

- A person's identity check (Stripe Identity) and the organisation's signed
  agreement belong to UnlikeOtherAI's sign-in service. Nessie reads both
  through its API and stores neither.
- That a project is a security project, its repository and its findings'
  tickets belong to Nessie.
- Reviews, findings, coverage and reports come from DeepTest.

## Not in this change

Routes and the Dev menu row; the API and its MCP and WebMCP tools; the Stripe
identity check and the agreement in UnlikeOtherAI's sign-in service; hiding a
security project's board, documents, chat, search results and notifications
from members who are not verified; writing findings as tickets; the legal text
of the agreement (the fixture's wording is a placeholder); user documentation,
which follows when a person can reach the screens.

## Verification

- `pnpm --filter @nessie/admin test:e2e:deep-test` draws every state at 1280
  and 390 px into `~/.nessie/testing/deep-test`, then presses the first-time
  path (example report, verify, sign with a role and both declarations, a new
  project on another Git server, a finding and its ticket) and checks that a
  member who is not verified gets the gate on four project paths, with no
  finding text and no section rows.
- The fixture's header comment lists its query switches. It enables
  `NESSIE_DEEP_TEST_E2E_FIXTURE=1` source aliases only in its own dev server
  and adds no production entry point.
- `node --test admin/test/project-avatar.test.ts` covers the shared avatar.

UI suites stay out of CI ([testing](testing.md)).
