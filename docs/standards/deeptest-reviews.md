# Code reviews (DeepTest)

DeepTest reviews a repository; Nessie starts the review, shows what it found and turns findings into
tickets. This page holds the rules shared by the web pages, the phone apps and programs. The screens are
in [DeepTest screens](../testing/deep-test-screens.md), the user guide at
[nessie.works/docs/deeptest](https://nessie.works/docs/deeptest).

## Who may see and do what

| Project | What is reviewed | Who reads | Who changes |
| --- | --- | --- | --- |
| Security project (`Project.isSecurityProject`) | Security, Decepticon, Architecture | Its members, each with a verified identity, under a signed agreement | The same people |
| Any other project | Architecture only (`ORDINARY_PROJECT_TRACKS`) | Whoever can open the project | Whoever may change it |

`requireReviewProject` (`api/src/services/deeptest-review-project.ts`) answers this for every caller. A
project somebody may not see answers as if it did not exist. Asking for a report is reading; starting,
stopping, the repository, tickets and ignoring are changes.

An architecture review also reports weaknesses that matter for security, and in an ordinary project
everyone who can open the project reads them. The start dialog and the guide say so and point to a
security project, which can have its architecture reviewed too. Do not drop that note.

## Where the model calls run

`GET /inference` lists two choices, `external` and `nessie`, and whether each is available. Both are always
listed, and one that is not available is greyed out. No model or provider name reaches Nessie. DeepTest
names its options in its own configuration (`inference_options`), sends every call through Ledger, and
refuses an option it does not offer; Nessie refuses it first with `DEEPTEST_INFERENCE_UNAVAILABLE`.

## From findings to tickets

- **A decision** about a finding is `new`, `ticket` or `ignored`. The next review reports the same problem
  under a new id, so decisions follow the finding's *lineage*, its fingerprint
  (`findingLineage`). A closed ticket is the exception: when a later review finds the problem again, it is
  `new` again.
- **Deciding first is optional.** An import takes every undecided finding, or a severity, a track or chosen
  ids. It never brings back an ignored finding unless that finding is named.
- **Epics** come from the grouping: severity, rule, folder, one for all, or none. `deepTestFindingGroup`
  (`packages/schemas`) makes the groups for the page and the import, so a person sees the epics before
  they exist. `DeepTestFindingEpic` remembers each one, and the next import adds to it while it is open.
- **One ticket for one problem.** Imports of a project run one at a time (a row lock on its repository), so
  two people pressing Import make nothing twice.
- **Batches.** A request makes 40 tickets and returns `remaining`; the page repeats it.
  It makes the most severe last: a board has its newest tickets on top and shows the newest 500, so the worst
  are what people see first however many there are.
- An import is a system action. It starts no agent and no column rule. A finding's ticket carries the
  priority its severity names (`TICKET_PRIORITY`), and a new epic the priority of the worst finding it is
  made for.
- Boards whose tickets come from another service are refused (`BOARD_MANAGED`), and so is an epic grouping
  on a board without an epic type (`EPIC_TYPE_REQUIRED`).

## For programs

Everything a page does is an operation of `packages/schemas/src/code-review-tools.ts`, and
`runCodeReviewOperation` (`api/src/services/deeptest-operations.ts`) runs it for every caller below. Add an
operation there and all have it.

| Caller | How it is reached |
| --- | --- |
| A paired assistant | The MCP section `code-reviews`: one tool for each operation, `nessie_code_review_<operation>`, with `boards_read` or `boards_write` |
| Nessie's own agents | `code_reviews_read` and `code_reviews_change`, in the **Code reviews** category of the tools catalogue. An assistant holds them in its owner's own chat; any other agent needs them granted. Both need the person to be there |
| DeepTest itself, for the person using it | Three of the same MCP tools, with the person's UnlikeOtherAI pass instead of a pairing: [product delegation](product-delegation.md) |
| A program on the open page | WebMCP on the review page: read and open findings, ignore them, open the tickets dialog filled in |

- `project_list` names the ordinary projects with a repository set for review as well as the security ones. Only a
  program needs it: a person finds an ordinary project's review on the project itself.
- `code_reviews_read` is loaded from the start of every turn a person is there for (`holdStartupTools`,
  `startup-tools.ts`), and its description names `code_reviews_change`. Without it in sight, a real model asked what
  a review found searched memory, documents and the board, and answered from whatever tickets there were.
- An access token is never an argument. The person types it on the page; a program can only remove it.
- Creating tickets for a program repeats batches for up to 8 seconds and then answers with `remaining`.
- What an agent read in a security project stays with the person who asked (their own scope), not with the
  project. An ordinary project's answer has the project's scope.
- A change whose connection broke is not repeated by itself (`clients-identity-transport.ts`): DeepTest may have
  started the review already.

## Who reads a security ticket

A member of the security project whose identity UnlikeOtherAI confirms at that moment, on the page and through a
connected program alike. Everybody else, organisation owners included, gets "not found".

- A read of one named ticket (the ticket, its comments, files, dependencies and priority, and every MCP ticket tool)
  passes the ticket's id to `taskVisibilityFor(actor, taskId)`, which asks `isProjectAccessibleToActor`.
  The shared ticket functions behind that gate are told so by `taskActorFromContext(…, task)`.
- The bytes of a file on a security ticket stay closed on the attachment address, which has no identity check.
- A search answers with security tickets only when it names their project or board (`searchableProjectIds`).
- Lists, searches that name neither, and everything else built on `listAccessibleProjectIds` leave them out.

## Tests

`api/test/deeptest-*.test.ts` (Postgres), `worker/src/run/pa-tools/code-reviews.test.ts`,
`admin/test/deep-test-*.test.ts` and the page suites in
[DeepTest screens](../testing/deep-test-screens.md#verification).
