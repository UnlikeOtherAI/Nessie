# G — NVIDIA Auto Ontology

Part of [the ontology proposal](../overview.md). Read on 2026-12-10 from the
project's own files: the README, `docs/architecture.md`, `docs/mcp.md`,
`docs/authentication.md`, `docs/conversation-retrieval-plan.md` and the
evaluation repository's README. Nothing was installed or run.

## Verdict

Auto Ontology solves a different problem from this plan, and it does not
reopen anything the plan cut. It drafts a semantic layer over databases whose
meaning nobody wrote down, so a model can write SQL against them. Nessie's
kinds, keys and links are declared in code, and the plan already refuses its
two core mechanisms for Nessie's own content: a model that extracts entities
and relations, and SQL written by a model
([phases](../phases.md#what-not-to-build)).

Three of its practices are worth taking, and they are small. One possible
use is left to a team, with no Nessie work.

## What it is

- An Apache-2.0 project at
  [github.com/NVIDIA/auto-ontology](https://github.com/NVIDIA/auto-ontology),
  created 2026-04-27: 19,829 stars, 1,828 forks and 336 open issues on
  2026-12-10.
- Four services: a Next.js web app that owns sign-in and the public API, a
  FastAPI backend with the answering agent, an ingestion service, and Postgres
  with pgvector. An MCP server runs beside them.
- It connects to relational engines (Postgres, MySQL, Oracle, Snowflake,
  Databricks, BigQuery, DuckDB and others). Its own files give the number as
  11, 12 and 13.
- "The *Auto* in the name covers the first draft." People edit and certify.

Its ontology has six elements:

| Question | Element | Stored as |
| --- | --- | --- |
| What does it mean? | Concept | A term with a description and synonyms |
| Where is it? | Mapping | Column attributes tying a term to tables and columns |
| What is connected? | Relationship | Declared keys, plus inferred joins confirmed against the data |
| How is it calculated? | Metric | Reviewed SQL under a term |
| Where does it come from? | Lineage | Source tables and columns; the SQL returned with each answer |
| Should I use it? | Certification | A reviewed mark on a name, description or attribute |

## How the draft is generated

1. **Catalog ingest (SQL).** Tables, columns, keys, views and query history;
   tables and columns are embedded. PII tagging is off by default.
2. **Per table.** SQL samples up to 1,000 rows and profiles them. A model
   proposes foreign key candidates and junction tables, writes column
   descriptions and names the terms.
3. **Across tables.** For a foreign key with no declared target: embedding
   search, a model's pick, then two checks in SQL. The two columns' distinct
   values are compared, and **the link is stored only if joining the columns
   returns a row**. A model then suggests calculations from query history.
4. **Output.** Terms, attributes and joins in Postgres, exportable as
   [Apache Ossie](https://ossie.apache.org/) YAML.

Its documentation is candid about the limits:

- Certifying something "doesn't change how the agent retrieves". It is a
  label.
- A later run compiles only tables that have no term, so edits survive; but
  every run re-selects the default join, "so turning one off doesn't stick".
- When the model fails to name a term, a placeholder is stored and every
  later run skips that table.
- Calculations come from "the first 10 found, not the most used".

## How a question is answered

A model loops over three tools, none of which calls a model itself:

- `retrieve` searches terms, attributes and saved calculations by embedding
  and by name, and returns tables, columns, stored sample values and join
  paths.
- `run_sql` checks every table and column name against the catalog, rejects
  a table no `retrieve` result named, then runs the query.
- `submit` applies the same checks to the final query. Two more checks are
  on by default: a join that repeats the rows an aggregate adds up, and an
  empty result whose filters match no stored value.

At 24 tool calls or 10 queries without an accepted answer the agent refuses.
A separate call, `check_answerable`, grades whether the ontology covers a
question before any SQL is written, and `check_readiness` reports whether
the deployment can answer anything at all.

## How agents reach it

- The MCP server publishes **9 read-only tools out of 87 API operations**,
  from an explicit allow-list. Startup fails if a listed operation no longer
  exists. The reason given is that exposing all of them "would degrade tool
  selection badly"; that is stated, not measured.
- There is deliberately no tool for browsing raw tables.
- The server sends instructions at handshake on how the tools sequence,
  because a model "tends to reach straight for `ask_question`".
- Each person signs in through OAuth; permissions are read from the account
  on every call, never from the token.
- A planned third source, past conversations, is added as a third `purpose`
  value on `retrieve`, "a rendering choice over one dispatch, not three
  tools", and stays off by default because "a tool offered without a source
  behind it is a distraction the model pays for on every question".

## Evidence

- The README carries badges for first place on BIRD-Interact and BEAVER.
  The leaderboards were not checked here, and the README gives no accuracy
  figure.
- The maintainers test with a frontier model on an internal endpoint; the
  public default is a 30B model. A published rank says little about the
  default.
- A "90% less time to create an ontology" figure appears in press coverage
  and in none of the files read.
- The evaluation method is sound: one model, the same questions with and
  without the ontology, a deterministic verifier, a list of questions the
  ontology fixed and a list it broke. The headline number is withheld when
  more than 5% of questions got no model output.
- Independent: AutoOntologyBench
  ([arXiv:2611.27734](https://arxiv.org/abs/2611.27734)) reports that
  ontologies built by agents add 6.1 points of task success over retrieval
  and trail an expert-built reference by 13.0. Only the abstract was read,
  and its sources are scientific knowledge bases, not business databases.

## What does not transfer

| Auto Ontology | Nessie |
| --- | --- |
| Meaning is inferred because nobody declared it | Kinds, keys and links are declared in the schema and the owner packages |
| One connection credential per source; access is a role in the app | Access is decided per viewer at read time, inside the selected team |
| Sampled and distinct values are stored in the ontology, embedded, and shown to the model | The plain-language question in Tables gives the model names, descriptions and choices, never rows ([team tables](../../../standards/team-tables.md#no-sql-reaches-a-team-database)) |
| `run_sql` runs SQL a model wrote; the name check is a correctness check | No SQL written by a person or a model reaches a team database |
| The backend trusts a forwarded user header; the ingestion service has no authentication | A paired program is admitted per tool as the person it acts for ([paired agents](../../../standards/paired-agents.md)) |
| Its own users, sessions and roles | UnlikeOtherAI is the only identity authority |

Running it inside Nessie would add a second identity store and a second
access model. Tables already does the safe half of its answer path: the
model is given table and column names, descriptions and choices, returns one
closed query document, and `validateQuery` refuses anything that does not
resolve (`api/src/services/tables/query-draft.ts`).

## What is taken

1. **Coverage is part of the answer.** `check_answerable` and
   `check_readiness` separate "nothing matched" from "this was not
   searched". The search sweep returns, with every response, which kinds
   were searched, which timed out and which the viewer has not connected
   ([retrieval](../retrieval.md#search)).
2. **Fixed and broken, not one number.** A recorded comparison lists the
   questions a change fixed and the ones it broke, and reports no headline
   when more than 5% of runs produced no output
   ([overview](../overview.md#how-each-step-is-checked)).
3. **An allow-list that fails loudly.** Where a generic read replaces named
   reads in step 4, the published set is an explicit list checked at
   startup. This matches what the plan already says and adds a second
   independent example of nine tools standing in for a much larger API.

Two more are confirmations, not changes: an inferred link is kept only when
the data confirms it, as stored content references here resolve to an
admitted thing; and one search function with a kind filter instead of one
tool per kind.

## What is not taken

- **A generated description of a team's tables** (synonyms, joins between
  tables confirmed against the data, saved calculations) feeding the
  plain-language question. It is the one place Auto Ontology's method fits,
  because a team's tables are the only structure in Nessie nobody declared.
  It is not added: there is no recorded failure of that question caused by
  missing meaning. If it is built, the join check runs as the asking person
  over tables they may read, no sampled value is stored, and Ossie YAML is
  the import and export format.
- **Certification.** A reviewed mark that does not change retrieval drives
  no decision.
- **Deploying it.** A team with its own warehouse can run Auto Ontology and
  add its MCP server as a custom app; answers then come from that
  deployment under its own roles. That path was not tested.
