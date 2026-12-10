# Tables

Area `TB`. No plan step changes Tables. Three items are on the
[cut list](../phases.md#what-is-cut-and-what-would-bring-it-back): reference
fields, a table as a kind, and cross-database edges. A generated description
of a team's tables is also not taken
([G](../research/g-nvidia-auto-ontology.md#what-is-not-taken)). Tables is
evaluated at baseline, plus one branch-only test: the step 3 fourth caller.
Shared rules are in [common.md](common.md).

## What is in it

| Thing | Owner | Notes |
| --- | --- | --- |
| Team database | `@nessie/team-data` | One per team, in schema `td` |
| Table | `tableAccess` | Either the whole team's, or limited to a project. Reading and writing are one permission |
| Row | the table | Signed keyset cursors |
| View | `table_view_save` | |
| Import | preview, start, job | The preview stores nothing |

## Where it lives today

- **Screens.** Tables under Docs (`/knowledge-base/tables/:tableId`), with a
  row route and project variants. The grid is the only doorway to a row.
- **Agent tools.** Builtin `tables`, 9 tools:
  - `table_list`, `table_describe`, `table_query`, `table_create`;
  - `table_alter`, `table_rows_write`;
  - `table_import`, `table_export`, `table_view_save`.
- **MCP.** Section `tables`, the same 9 tools. All of them parse their
  arguments with one parser and run the same command (`runTableTool`).
- **Search.** Rows of one table only, through `table_query` with literal
  `contains` and `startsWith`. There is no index, and no search across tables.
- **Plain-language question.** The model gets column names, descriptions,
  choices and the query grammar, never rows. It returns a query document that
  the person reads back and runs.

## Access rules the cases hold

- **One decision for everyone.** `tableAccess` decides for a person, an agent
  run and a paired program alike.
- **Unreadable is missing.** A table the viewer may not read answers as a
  missing one.
- **No SQL.** No SQL from a person or a model ever reaches a team database.
- **Read stamps.** A read of the team's table stamps `team:<teamId>`. A read of
  a project's table stamps `project:<projectId>`. A write is checked against
  everything the run has already read.
- **Widening is a person's act.** Only a person can widen a project's table to
  the whole team.

## Cases

### Baseline (TB-B)

| Id | Recorded on current main |
| --- | --- |
| TB-B1 | Tool calls, tokens and time for an agent to answer a row question ("which suppliers in our supplier table are in Brno?") on each lane |
| TB-B2 | Plain-language question accuracy on the bank's table questions: a valid query document, and correct rows when run |
| TB-B3 | Whether the global search names tables or rows in its coverage (expected: neither) |

### Find (TB-F)

| Id | Case | Expected |
| --- | --- | --- |
| TB-F1 | A shell query that matches a row value | Not searchable in this plan. Coverage names tables as not searched (D8) |
| TB-F2 | A shell query that matches a table's name | Recorded at baseline: is the table found as a Docs item? |

### Related (TB-R)

| Id | Case | Expected |
| --- | --- | --- |
| TB-R1 | Step 3 fourth caller, on a branch only: a row in a team table as a Related group on a customer | Fits `relatedEntities` with no new kind switch and no new `source` value; a pass allows growth beyond three placements. A fail keeps three placements, as the plan says. Nothing ships from this case |

### Verbs (TB-V)

| Id | Case | Expected |
| --- | --- | --- |
| TB-V1 | Parity between `table_*` builtin and MCP | Already one parser and command. Recorded as the reference pattern for the verb sweep; the MCP mirror's restated input is a known drift |

### Agent questions (TB-Q)

At least 6 held-out questions per lane, baseline only.

| Id | Question | Needs |
| --- | --- | --- |
| TB-Q1 | Which suppliers in Brno have a contract ending this year? | `table_query` with filters |
| TB-Q2 | How many open orders per region? | An aggregate query |
| TB-Q3 | Add these three rows to the supplier table | `table_rows_write` within access |
| TB-Q4 | TB-Q1 for a project-limited table, asked by Ben from outside the project | Refused as missing |
| TB-Q5 | Find "Kovář" in any of our tables | Honest: there is no search across tables |
| TB-Q6 | TB-Q1 in Czech | The same answer |

### Hidden rows and disclosure (TB-H)

| Id | Case | Pass |
| --- | --- | --- |
| TB-H1 | A run that read a project table tries to write to a team-wide table | Refused by the write gate, with a matched allow for a permitted write |
| TB-H2 | A table in team B with the same name | Never listed or queried from team A |

### Unknown and incomplete (TB-U)

| Id | State | Case |
| --- | --- | --- |
| TB-U1 | Not searched: not offered | Rows in the global search |

## Gates

There are none in this plan, apart from TB-R1, which decides whether step 3
grows.
