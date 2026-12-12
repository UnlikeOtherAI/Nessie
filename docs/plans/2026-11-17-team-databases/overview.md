# Team databases: Tables

Status, 18 November 2026: built and integrated on `t3/team-agent-tables`,
with `main` merged in: storage, tables, rows, queries, views, history, import
and export, the routes, the interface, the nine agent tools and their MCP
mirrors, the docs. Not merged to `main`, not deployed. The standing rule is
[team tables](../../standards/team-tables.md); what was checked is in
[the build plan](build.md#how-the-integrated-check-went).

A team gets a database of its own: tables with typed columns that people edit
like a spreadsheet and that people and agents filter, count and query. This
plan is the contract the builders work from.

## Table of Contents

| Page | What it fixes |
| --- | --- |
| This page | What exists, the isolation model and its cost, the decisions, what is reused from AgQL |
| [Storage](storage.md) | Placement record, automatic creation, connections, layout inside a team database, limits, backup, deletion, moving |
| [Data and queries](data-and-queries.md) | Column types, table operations, the query document, limits, import and export, plain language |
| [Access and agents](access-and-agents.md) | Who may do what, disclosure, API routes, agent tools, MCP tools |
| [Interface](interface.md) | Navigation, every screen and state, desktop and phone, the words |
| [Build](build.md) | Tranches, file ownership, order, verification |

## Why

A Sales Director agent worked a venue list of 4,340 rows and 147 columns held
in a spreadsheet document:

- A read is a cell range of at most 10,000 cells. There is no filter and no
  count, so "how many food venues have an email" took a 49-minute run.
- There is nowhere to keep working state per row: researched, verified,
  message prepared, replied.
- Nothing joins or removes duplicates across lists.
- The list was a project's document, so reading it stopped the agent
  preparing messages into the team-wide Outbox
  ([source admission](../../standards/clients-outbox.md#agent-tools)).

## What exists today

- **Agent tables were designed and never built.**
  [The August plan](../2026-08-31-agent-tables.md) has no code: no models, no
  package, no tools. It is superseded by this plan. Its ownership model
  (tables owned by an agent, visibility inherited from the agent, organisation
  as the boundary) is dropped: tables are the team's, and
  [the team is the data boundary](../../standards/team-model.md#the-team-is-the-data-boundary).
  Its metadata-driven shared row store is also dropped, because Ondrej chose a
  database per team.
- **AgQL has a running reference implementation** (`UnlikeOtherAI/AgQL`,
  public): a closed query document, an ingest contract, a Postgres and a
  SQLite adapter, an MCP profile, 157 conformance fixtures passing. Its
  packages are source-only TypeScript (`"exports": "./src/index.ts"`,
  `noEmit`, Node 24, version `0.0.0`, unpublished), its catalog is fixed per
  deployment, its provisioner has no column changes and it requires pgvector.
  See "AgQL" below.
- **"SQLite-backed files"** exist in one place only: a batch job can read a
  `.sqlite` file as a source (`packages/knowledge/src/task-set-workbooks.ts`).
  No branch holds a SQLite-backed table store.
  [The sales agent plan](../2026-11-16-sales-agent-in-app.md) names "tables
  above 10,000 cells" as a separate change. This is that change.
- **Spreadsheets** stay what they are: IronCalc workbooks inside Documents,
  loaded whole, addressed by cell range. They keep formulas, formatting and
  free layout. Tables take typed columns, large row counts and queries.

## Isolation: a Postgres database per team

Ondrej's decision, 17 November: each team gets its own database, created
automatically when something first needs it, on the same Postgres server as
Nessie's main database to start with, movable to other servers later.

What a database per team protects against:

- **A query cannot cross teams.** A Postgres connection is bound to one
  database and has no cross-database queries. A wrong predicate, a compiler
  bug or an injected value can reach one team's tables and nothing else.
- **A query cannot reach Nessie's own data.** A session cannot change
  database, and a team database's login role owns nothing and holds no
  privilege in the main database. Users, sessions, secrets and tokens are
  out of its reach, without revoking anything from anyone
  ([storage](storage.md#what-a-team-role-can-reach)).
- **A team is one unit.** Back up, restore, move or delete one team's data
  without touching another's.
- **A heavy team is contained.** Statement timeout, connection limit and size
  quota are set per database.

It is storage placement, not a second permission system. The selected team
picks the database, which is a lookup that grants nothing. Who may read a
table is decided by the access rules that already decide projects
([access](access-and-agents.md)).

What it costs on one server:

| Cost | Size | What the design does about it |
| --- | --- | --- |
| Disk per database | About 8 MB empty (a copy of `template0` plus the bookkeeping tables). 1,000 teams is about 8 GB before any data | No empty databases: one is created only on first use |
| Connections | A connection belongs to one database, so teams cannot share a pool. Production has `max_connections = 100` and about 20 spare at a deploy's peak ([request timing](../../deployment/request-timing.md#connection-pool-size)) | No per-team pools. Each process opens at most 3 team connections at once and keeps an idle one 30 seconds: 9 at a deploy's peak. Raise `max_connections` to 200 before heavy use |
| Changing the bookkeeping tables | N databases cannot be migrated in one deploy step | Each database records its format version and is brought up to date the next time it is opened, under a lock. Changes are additive, so the previous build keeps working during a deploy |
| Backup | A dump of the main database does not include team databases | A volume or cluster backup covers them. A logical backup must dump every database listed in `team_databases`, and roles ([storage](storage.md#backup-and-restore)) |
| Housekeeping | Autovacuum visits databases one at a time; `pg_upgrade` and dump time grow with the count | Fine to the low thousands of active databases on one server. Past that, new databases go to another server through the placement record |

The alternatives, for the record:

| Option | Protects against | Why not |
| --- | --- | --- |
| Shared tables with a team column | Nothing beyond the predicate | One wrong `WHERE` shows another team's rows; one team cannot be restored or moved |
| A schema and role per team in one database | Cross-team reads, if every grant and `search_path` is right | Pools well, but isolation rests on grant discipline; hundreds of thousands of tables in one catalog; moving a team is still dump and restore |
| A SQLite file per team | Everything, and cheapest | API and worker replicas would need a shared disk and one writer, which the [scaling rules](../../standards/horizontal-scaling/overview.md) forbid |

## AgQL: what is reused and what is not

Reused now, as the contract:

- **The query document.** `records` and `aggregate` modes, the closed
  predicate set, `order`, `take`, dimensions, metrics, `having`, and the
  structural limits (64 predicate nodes, depth 2, 100 `in` values).
- **The closed type set** and exact numerics: decimals travel as strings.
- **The ingest shape**: stable row ids, `ifVersion`, an idempotency key and
  one outcome per row.
- **The refusal style**: every rejection names the offending part by JSON
  pointer, states the rule and lists the legal alternatives; a table the
  caller may not read answers exactly as a missing one.
- **Its Postgres layout**: one real table per dataset with typed columns.
- **Its invariants**: no native-query passthrough, every model-written string
  is matched against a catalog key or bound as a parameter, relative time
  reads an explicit anchor.

Not reused now, with the reason:

- **The runtime packages as code.** They cannot be loaded from `node_modules`
  by Nessie's compiled API and worker (TypeScript source with `.ts` imports),
  they are unpublished, and the AgQL repository is read-only for this work.
  Nessie implements the same shapes in `@nessie/team-data`.
- **Its MCP binding.** It is a custom stateless binding with its own bearer
  keys. Nessie's MCP server already carries a person's identity and scopes,
  so the tools are `nessie_table_*` on that server.
- **A fixed catalog.** A team's tables change at run time; the catalog is
  built from each team database's own bookkeeping.

Named differences from AgQL v0, so convergence is a translator and not a
rewrite: field references are column keys without a dataset prefix; `select`
and `order` are optional; a `caseInsensitive` flag on text predicates; the
`inTable` and `notInTable` predicates (a bounded lookup into one column of
another table, where AgQL v0 refuses joins); row updates that name only the
changed columns; text ordering under ICU root collation, not code point
order; no `retrieve` mode, no `ratio` metric and no `money` type in this
version.

The convergence step, when AgQL publishes built packages: replace
`@nessie/team-data`'s validator and compiler with `@agql/schemas`,
`@agql/engine` and `@agql/adapter-postgres` behind the same service
functions. Tool names, stored views and the interface do not change.

## Decisions for Ondrej to overturn

Each was decided with the default that serves the person using it.

1. **The section is called Tables**, in the rail between Knowledge and Admin,
   at `/tables`. The copy says "your team's database" once, where it explains
   what Tables are. A person looks for their tables, not for a database.
2. **Open to every team, no superuser rollout flag.** A section hidden behind
   a flag while agents can already create tables would be data nobody can
   reach. One deployment switch, `NESSIE_TEAM_DATA=off`, removes the section
   and the tools together.
3. **A table belongs to the whole team by default.** Everyone in the team
   reads and edits it, so a run that read it may still prepare messages into
   the team-wide Outbox. A table can be limited to one project; then the
   project's own rule decides (a public project is the team, a protected one
   its members). There is no per-person sharing of a table.
4. **Anyone who may read a table may edit its rows and its columns**, the
   equal-rights rule boards already follow. The safety net is undo: deleted
   rows, removed columns and deleted tables are kept 30 days and restored
   with one click, and every change is in the table's history.
5. **Agents work unattended with no approval step**: create a table, add a
   column, insert, update, delete, import. The same 30-day undo and history
   cover them. Two things stay a person's: making a project's table visible
   to the whole team, and emptying the bin early.
6. **No SQL.** A query is one document that a person builds by clicking, gets
   drafted from plain language, or edits as text. The text form is the
   document itself (JSON), the same one agents write. A SQL-like text form
   that compiles to the same document is a later option; raw SQL passthrough
   is not, because it would bypass per-table access.
7. **One lookup across tables, not general joins.** "Rows whose email is, or
   is not, in that other table's column" covers excluding protected accounts.
   Duplicates and "one operator behind several venues" are a group-by with a
   count. Row links between tables and wider joins wait for real use.
8. **Types** a person sees: Text, Long text, Number, Whole number, Yes/No,
   Date, Date and time, Choice, Email, Link, Phone. No formulas, no computed
   columns and no cell formatting: those stay in spreadsheets.
9. **Limits to start with**: 200 tables a team, 300 columns and 250,000 rows
   a table, 2 GB a team database, 10 seconds a query. A person's grid loads
   200 rows at a time; an agent gets at most 200 rows and 5,000 cells a call
   and exports the rest to a file. There are no secondary indexes yet, which
   is what the row limit protects.
10. **Paired programs (ChatGPT, Claude, CLI agents) use the existing
    `documents_read` and `documents_write` scopes** for tables. A separate
    scope would need a new consent line and a re-pair for every connection.
11. **A team's database is created on the first table or import**, by a
    person or an agent, with nothing to press first. Reading or listing never
    creates one. A team with none sees an explanation and two ways to start.
12. **Each team database has its own login role** with a random password held
    encrypted in the placement record. One shared role would have been less
    to manage, but a leaked connection string would then open every team.
13. **Moving a database to another server is designed and not built** in this
    round. The placement record, the server list and routing every connection
    through them are built.
14. **Plain-language queries call the team's model through the existing
    `chatJson` path**, billed like the Clients import's column suggestions.
    The person always sees the drafted query in the builder and presses Run.
15. **The August agent-tables plan is superseded**, not extended.

## Not in this round

Row links between tables and general joins; formulas and computed columns;
charts; semantic search over rows; per-column indexes; a table as a batch-job
source or output; a project page's own Tables tab; the SQL-like text form;
moving a database between servers; a search-page integration; updating the
published Sales Director skill pages to name tables (a follow-up, because a
published skill is released separately).
