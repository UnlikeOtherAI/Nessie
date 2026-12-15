# Step 5 — Verb sweep: creating a ticket

Part of [the ontology proposal](overview.md). Scope comes from
[phases.md → "5 — Verb sweep, ticket create first"](phases.md) and the TK-V
cases in [the tickets evals](evals/projects-boards-tickets.md); it is not
widened here. Traced from the code at `d19577363a`. Written 2026-12-11 on
branch `ontology/step5-verb-ticket-create`. The plan's other files (phases,
evals, step 0 results) are on `t3/ontology-flexibility-proposal`; the relative
links here resolve once both land.

**Status.** Creating a ticket has one input schema. The route, the Personal
Assistant's `ticket_create` and the paired `nessie_task_create` parse it, the
builtin's and the MCP tool's schemas are generated from it, and the command
takes its output as the arguments. The four hand-written schemas are deleted,
and tests fail if one returns or drifts.

## 1. The four schemas at `d19577363a`

Three doors take these arguments, and four schemas spelled them out: the
route's `CreateTaskBodySchema`, the builtin's `parameters` (what a model reads),
the worker handler's `CreateInput` (what parses the call) and the MCP tool's
`inputSchema`. Running the four on the same arguments gave this table. "Dropped"
means the schema did not know the field, so it removed it and made the ticket
without it, saying nothing.

| Argument | Route | Builtin | MCP |
| --- | --- | --- | --- |
| Fields offered | 16 | 12 | 10 |
| `title` | any string of at least one character; a blank one was stored | trimmed, blank refused | as the route |
| `purpose`, `detail` | taken | taken | taken |
| `projectId` | optional | optional (the handler fills in the channel's project) | **required** |
| `boardId`, `typeId`, `labelIds`, `priority` | taken | taken | taken |
| The epic | `parentTaskId` | `parentTicketId` | `parentTaskId` |
| `assigneeUserId`, `assigneeAgentId` | taken | taken | dropped |
| `ownerUserId` | taken | dropped | dropped |
| `iterationId` | taken | dropped | dropped |
| `storyPoints` (whole, 0 or more) | checked | dropped, whatever the value | dropped |
| `attachmentIds` | taken | dropped | dropped |
| `dueDate` | any date string; `null` clears | any date string; **`null` was stored as 1970-01-01** | a full ISO date and time only, handed on as the string |

The evidence is the fixture `packages/schemas/src/__tests__/fixtures/ticket-create.saved-arguments.json`:
its `before` half was produced by the four schemas of that commit, run on the
pristine sources before any of them changed.

## 2. Written down before the work

**Not arguments of the verb on any door.** Custom field values and the column a
ticket starts in. No schema took either; the command has no input for either;
both are set once the ticket exists. A parity test now fails on the first door
to grow one alone. TK-V1 names both, so for them the case is **PARTIAL** by
decision, not by omission; adding them is a feature of the command, not a
consolidation of schemas.

**Where a door genuinely differs** (`CREATE_TICKET_SURFACE_DIFFERENCES`; each is
declared with its reason and nothing else may differ):

- MCP makes `projectId` required. A program has no conversation to take a
  project from.
- MCP does not offer `attachmentIds`. It has no upload: `nessie_task_attachment_add`
  puts a file on a ticket that exists, so an id named at creation could only be
  one already linked elsewhere, and the command would skip it without a word.

**Recorded, not changed.**

- The other ticket verbs still spell their arguments per door (`ticket_update`,
  comment add, move, label create, file add, checklist write, assign, type
  create). That is TK-B6 and TK-V9: drift recorded, the next area is Ondřej's
  decision.
- MCP spells an assignee as one `assignee` object on `nessie_task_search` and
  `nessie_task_assign`. `nessie_task_create` takes the pair the route takes,
  `assigneeUserId` and `assigneeAgentId`. One spelling across the verbs is part
  of the next sweep.
- The builtin's `ticket_update` and `ticket_move` publish no `task.updated`;
  the route and MCP do for the same changes.
- No agent read lists a project's sprints. `iterationId` can be one a person
  supplies or one `ticket_read` shows on a ticket already in a sprint.
- The admin's `CreateTaskInput` (`admin/src/facades/tasks/hooks.ts`) is a
  hand-written TypeScript type of the route's body. It validates nothing and no
  screen changed, so it is left as it is.
- API-app operations, connector-projected tools and retained import are not in
  scope. The callers that make a ticket on a person's behalf without these
  arguments (`nessie_clients_conversation_ticket_create`, the mail bridges, the
  Sentry webhook) call the same command with inputs of their own.

## 3. The contract

| Piece | Where |
| --- | --- |
| The fields, the alias table, the parse, the declared differences and `createTicketFieldsFor` | `packages/schemas/src/task-create.ts` |
| The owning command, whose arguments are the schema's output | `createProjectTask`, `packages/team-admin/src/project-tasks.ts`; `CreateProjectTaskArguments = CreateTicketInput` |
| The route: parses the schema and spreads its output into `createHumanTask` | `api/src/routes/tasks.ts`; the contract re-exports the schema |
| The builtin: `parameters` generated from the builtin shape, with the tool's own words | `packages/runtime/src/builtin-ticket-tools.ts`; `parametersOf` in `builtin-tool-parameters.ts` |
| The builtin's handler: parses the schema | `worker/src/run/pa-tools/tickets.ts` |
| MCP: `inputSchema` is the MCP shape with the tool's own words; the handler parses the schema | `api/src/mcp/tools/boards.ts` |

**The honest count:** one schema, one command, and a description per door.
There is no single declaration: `TICKET_CREATE_DESCRIPTIONS` (builtin) and
`CREATE_TICKET_DESCRIPTIONS` (MCP) are each door's words, typed by argument
name, so a word for a name that is not an argument does not compile.

**Why the schema is not in `project-tasks.ts`.** The plan's table puts "one
input schema and one owning command" there. `@nessie/runtime`, which holds the
builtin's definition, cannot import `@nessie/team-admin` (team-admin already
depends on runtime). `@nessie/schemas` is the package every door can import,
and it already holds the other ticket wire schemas. The command's *arguments*
are derived from the schema, which is the tie the plan asks for.

**Aliases.** `CREATE_TICKET_ALIASES` maps `parentTaskId` to `parentTicketId`.
Every door parses both and offers both, each with the field's own type. Two
names with different values are refused on `parentTicketId`.

**The caller is settled before the target is read**, on every door:

| Door | Holder | Team binding and scope | Then |
| --- | --- | --- | --- |
| MCP | the credential, admitted per call (`contextIn`) before the tool runs | team admission; then `requireScope('boards_write')` | the project named must be the caller's (`projectAccess`); only then the command reads the board, labels, type, epic and sprint |
| Builtin | the tool policy (`authorizeToolCall`: PA, or the live project grant), then `resolveActingMember` | `projectFor`: the channel's project for a shared agent, or the requester's own access; `assertProjectWriteDestination` | the command |
| Route | `requireActorContext`, `requireUserActor` | the arguments, then the project named must be in `listAccessibleProjectIds` | the command |

## 4. What changed for a caller

Each is in the fixture beside the case that shows it; a difference from before
that is not written there fails the test.

- **The builtin and MCP keep what they used to drop:** an assignee, an owner,
  a sprint, story points, the other name for an epic, and (builtin) uploads.
- **An invalid value in one of those is refused now**, where before the field
  was dropped and the ticket made: negative or fractional points on both; a
  malformed `parentTaskId` on the builtin.
- **A cleared due date on the builtin is no due date.** It was 1970-01-01.
- **A title is trimmed and never blank on any door.** The route and MCP stored
  a blank title; the admin already trims before it sends.
- **`dueDate` on MCP takes any date a person can type**, as the route does. It
  demanded a full ISO date and time, and handed the command a string.
- **A null due date is none on MCP.** It was refused.
- **A ticket made by an agent is announced.** `nessie_task_create` and
  `ticket_create` publish `task.updated` to the ticket's team, as `POST /api/tasks`
  did alone.

Old arguments still parse: nothing that parsed on a door before is refused
now, except a blank title and a value in a field that door did not check.

## 5. Checks that fail if a copy returns

- `api/test/ticket-create-parity.test.ts` reads each door's schema from the
  door. It fails when an argument is on one door only, when a door offers a
  name that is not an argument, when what a door offers is not the one schema
  converted (read through the real MCP server for MCP), and when a door's words
  name an argument that door does not offer. It also reads the three doors'
  sources: `ticket_create`'s `parameters` must be a generated call,
  `nessie_task_create`'s `inputSchema` a generated shape, the worker handler
  must parse `CreateTicketInputSchema` and have no schema of its own, and the
  route's `CreateTaskBodySchema` must stay deleted.
- `packages/schemas/src/__tests__/task-create.test.ts` holds the fields, the
  alias table, the declared differences and the saved-argument bank. The bank
  has 34 shapes: what the admin sends, what a model sends to `ticket_create`,
  what a program sends to `nessie_task_create`, and refusals. Each is checked
  through the door it was saved from.
- `api/test/mcp-skills.test.ts` D1–D11 read the new schemas.

## 6. The cases

| Case | Result | Where |
| --- | --- | --- |
| TK-V1 Field parity | **PASS** for 11 of the 13 fields named: each is on every door. `attachmentIds` is on the route and the builtin by declared difference. Custom fields and the column are on no door (§2). | parity test, first two cases |
| TK-V2 Aliases | **PASS** | schema test; fixture |
| TK-V3 Saved arguments | **PASS** for the 34 shapes of the bank. The evaluation's own bank was not available; these were built from the admin's three call sites and the two agent schemas. | schema test; fixture |
| TK-V4 Same command, result, event, announcement | **PASS** for the route and MCP against one database: same row and labels, the same `TaskEvent`s apart from `attachment_added` (the route links uploads; MCP offers none) and one `task.updated` each. The builtin is checked to the same expected facts in the worker. No `AuditLog` row is written on any door; the `TaskEvent` is the record. | parity test, `TK-V4`; worker test |
| TK-V5 Gated before lookup | **PASS** | parity test; worker test |
| TK-V6 Descriptions | **PASS** | parity test |
| TK-V7 Small reader | **NOT RUN.** A model run on the small-reader lane; request-only. | — |
| TK-V8 Retirement | **PASS** | parity test |
| TK-V9 Other verbs | **Recorded only** (§2) | — |

## 7. Verification

Run on 2026-12-11 on dictator, branch `ontology/step5-verb-sonnet`, with a
throwaway `pgvector/pgvector:pg16` migrated by `prisma:migrate:deploy`. A
database-less run skips the database cases, so the counts below are the full run.

| Check | Result |
| --- | --- |
| Typecheck: schemas, runtime, team-admin, api, worker | all exit 0 |
| ESLint, `--max-warnings 0`, on every file this change touches | exit 0 |
| `pnpm lint:release-notes`, `lint:migrations`, `lint:platform-skills`, `lint:test-globs`, `lint:component-partitions`, `lint:size-boundaries` | pass |
| `pnpm lint:markdown-structure` (inside `lint-repo-gates`) | fails on `docs/standards/disclosure-boundaries.md`, 1005 lines against 1000. The file is not touched here; it came in with the integration base. |
| `@nessie/schemas` `task-create.test.ts` | 7 of 7 |
| `@nessie/runtime` ticket and toolset tests | 22 of 22 |
| `@nessie/team-admin`, the seven suites that call `createProjectTask` | 38 of 38 |
| `@nessie/worker`, `ticket-create-verb` and the five ticket tool suites | 33 of 33 |
| `@nessie/api`, parity, the ticket MCP, route and realtime suites, `mcp-skills` D1 to D11 | 61 of 61 |

The first database run failed five cases, all in the new tests and none in the
code: a file linked at creation is an `attachment_added` event of its own; the
agent's own row is read when settling who is asking; the harness's outsider was
let into the project by its access answer; the MCP context had no team to read
people from; and the route also announces the epic made first. Each was
corrected in the test, and the guard-removal run below shows the cases fail for
the right reason.

**Guard removals.** Each guard was removed alone, its test run, and the file
restored; every one made a test fail.

| Guard removed | Fails |
| --- | --- |
| The alias `parentTaskId: ['parentTicketId']` | TK-V2 |
| `null` read as no due date | TK-V3 and the due date case |
| Title trim and blank refusal | the title case and TK-V3 |
| A hand-written `CreateInput` back in the worker handler | TK-V8 retirement |
| `CreateTaskBodySchema` back in the contract | TK-V8, twice |
| MCP: the scope check ahead of the parse | TK-V5, MCP |
| MCP: the project check ahead of the command | TK-V5, MCP |
| Route: the project entitlement check | TK-V5, route |
| Builtin: `projectFor` before the destination check | TK-V5, builtin |
| A field offered by the builtin only | TK-V1 and TK-V8 |
| A description naming a parameter that is not there | TK-V6 |

**Not verified.** TK-V7 (a model on the small-reader lane) was not run. The
admin and the native apps were not exercised: no screen or client changed. The
hosted CI and the merge queue have not run on this branch.

## 8. Decisions, each with its reason

1. **The schema lives in `@nessie/schemas`**, not in `project-tasks.ts` (§3).
2. **`zod-to-json-schema` is now a dependency of `@nessie/runtime`.** The
   builtin's `parameters` must be the generated schema where every consumer
   reads it: the model's catalog, argument coercion and the Tools registry.
   The converter was already locked for `api`, `worker` and `admin`; the
   lockfile gains one importer line. The alternative, a converter written here
   for these field types, would be a second thing to keep true.
3. **Both names of the epic are offered**, not only parsed. The MCP SDK parses
   a tool's offered shape before the handler runs, so a name that is only
   parsed never arrives there.
4. **A title is trimmed everywhere.** The one rule has to be one: the builtin's
   was the only one that refused a blank title, and the admin already trims.
5. **A null due date is read in the field**, not by the door. The MCP SDK's
   pre-parse would otherwise turn it into the epoch before any handler saw it.
6. **Agents can set an owner, a sprint and story points, and uploads (builtin).**
   This is what parity means for fields the route had. None has an agent read
   that lists a project's sprints yet (§2).
7. **Agents' tickets are announced.** The standard already required it
   ([ticket activity](../../standards/ticket-activity.md): each tool publishes
   the same event as the route); two doors did not.
