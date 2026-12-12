# Team databases: storage

Part of [the plan](overview.md). All of this lives in `@nessie/team-data`
(`packages/team-data`), which talks to team databases with `pg`. Prisma models
only the placement record in the main database.

## The placement record

One row per team that has a database, in the main database:

```prisma
enum TeamDatabaseState {
  provisioning
  ready
  failed
  moving
  archived
}

model TeamDatabase {
  id             String            @id @default(uuid()) @db.Uuid
  organizationId String            @map("organization_id") @db.Uuid
  teamId         String            @unique @map("team_id") @db.Uuid
  serverKey      String            @map("server_key")
  databaseName   String            @map("database_name")
  roleName       String            @map("role_name")
  /// The role's password, sealed with the encryption key ring. Never logged.
  roleSecret     String            @map("role_secret")
  state          TeamDatabaseState @default(provisioning)
  formatVersion  Int               @default(0) @map("format_version")
  failureCode    String?           @map("failure_code")
  sizeBytes      BigInt            @default(0) @map("size_bytes")
  sizeCheckedAt  DateTime?         @map("size_checked_at")
  readyAt        DateTime?         @map("ready_at")
  createdAt      DateTime          @default(now()) @map("created_at")
  updatedAt      DateTime          @updatedAt @map("updated_at")
  organization   Organization      @relation(fields: [organizationId], references: [id], onDelete: Restrict)
  team           Team              @relation(fields: [teamId], references: [id], onDelete: Restrict)

  @@unique([serverKey, databaseName])
  @@map("team_databases")
}
```

Migration directory: `api/prisma/migrations/20261117210000_team_databases`.
`onDelete: Restrict` is deliberate: nothing deletes a team that still has a
database without going through `dropTeamDatabase`.

**Every connection is resolved through this row.** No code builds a team
database address any other way: `teamId` → `TeamDatabase` → `serverKey` → the
server list → a connection. That is what lets a database live on another
server later without a change to the product or the tools.

## The server list

Servers are configuration, because their credentials are secrets and belong
with the other secrets, not in a table:

- `NESSIE_TEAM_DATA_SERVERS`: optional JSON,
  `[{"key":"primary","adminUrl":"postgres://…/postgres"}]`. When unset there
  is one server, `primary`, whose admin address is `DATABASE_URL` with the
  database name replaced by `postgres`. So a default install and production
  need no new setting: team databases are created beside the main one.
- `NESSIE_TEAM_DATA_NEW_ON`: the server key new databases are created on.
  Default `primary`.
- `NESSIE_TEAM_DATA_POOL_MAX`: team connections one process may hold at once.
  Default `3`.
- `NESSIE_TEAM_DATA`: `off` removes the section and the tools. Default on.

The admin role must be able to create roles and databases. Production's
`nessie` role is the cluster superuser, so it can. Parsed once in
`packages/config`, beside the other database settings, and documented in
[configuration](../../deployment/configuration.md).

## Automatic creation

`ensureTeamDatabase(teamId)` is called by every operation that needs a
database to exist: creating a table and starting an import, from the
interface, an agent tool or an MCP tool. Reads never call it. A team with no
row has no database, and a list answers `database: "none"` with no tables.

Names are a function of the team, so a retry, a race and a restore all find
the same database:

- database and role: `ntd_` + the team id's 32 hex digits (36 characters).

Steps, each safe to repeat:

1. Read the row. `ready` returns at once.
2. No row: insert one in state `provisioning` with `ON CONFLICT (team_id) DO
   NOTHING`, on the server `NESSIE_TEAM_DATA_NEW_ON` names.
3. Open the server's admin connection and take a session advisory lock keyed
   on the team id. Two racing requests queue here; the second finds the work
   done.
4. Re-read the row. `ready` returns.
5. Create the role if `pg_roles` has none: `LOGIN`, a fresh random password,
   `CONNECTION LIMIT 8`. If the role exists, set its password to the fresh
   one. Seal the password into `roleSecret`.
6. Create the database if `pg_database` has none: `OWNER` the role,
   `TEMPLATE template0`, `ENCODING 'UTF8'`. A duplicate-database error is
   success. Then `REVOKE CONNECT ON DATABASE … FROM PUBLIC`, and
   `ALTER DATABASE … SET statement_timeout = '15s'`,
   `idle_in_transaction_session_timeout = '30s'`.
7. Connect to the new database as the team role and apply the format
   migrations in one transaction.
8. Set the row `ready` with `formatVersion` and `readyAt`.

Typical time is under a second. The operation that asked then carries on.

**Nothing outside the team's own database is touched.** Creating a team
database revokes nothing and grants nothing on the main database or on any
other database. A Postgres login made at any time, before or after the first
team database, connects to the main database exactly as it did, with no
grant and no knowledge of this feature.

**What a person or agent sees meanwhile.** A request that arrives while
another is creating the database waits on the lock for up to 20 seconds and
then proceeds. Past that it gets the typed answer `database_being_created`:
the interface keeps its "Setting up your team's database" state and tries
again by itself; a tool result says the database is being created and to call
again in a few seconds, marked correctable.

**Failure.** Any step that fails sets the row `failed` with a `failureCode`
(`permission`, `server_unreachable`, `capacity`, `unknown`) and the caller
gets `database_unavailable`. Nothing is left to clean up by hand: the next
call that needs the database retries from step 3, at most once every 30
seconds per team, and every step tolerates what an earlier attempt left. The
interface shows what happened and a Try again button; a tool result says the
database could not be created and that a person can retry from Tables.

## What a team role can reach

- **Its own database, and only it can.** Step 6 closes each team database to
  every role but its own and the admin login, from creation. Another team's
  role and any ordinary login are refused. This touches no existing login,
  because the database is new.
- **In the main database, nothing of Nessie's.** Postgres lets every role
  connect to every database, and that is left as it is. A team role that
  connected to the main database would be one more unprivileged login
  there: it owns nothing, holds no privilege on any table or sequence, and
  cannot create a table or a schema. Nessie's tables carry no grant to
  `PUBLIC`.
- **It never gets there by a query.** A session cannot change database, so a
  flaw in the query compiler stays inside the one team's database. A team
  role's password is sealed in the placement record and used only by the
  server; no surface accepts SQL. Reaching the main database as a team role
  needs that password and the Postgres port, and whoever holds those
  already holds the key ring.
- **A `public` schema that still lets every role create.** A database made
  before Postgres 15, or restored from one, can keep the old default where
  `PUBLIC` may create in `public`. There a team role could create objects,
  exactly as every other login on that server already can. Nessie leaves it
  alone: closing it would take that right from logins that have it today.
  Production and the local compose database were created on Postgres 16 or
  17 and do not have it.

Tests against real Postgres pin each of these:
`packages/team-data/test/main-database-access-db.test.ts`.

## Connections

`createTeamDataConnections(config)` is built once per process by the API and
the worker and passed down, like the shared `pg.Pool`. It holds no authority:
the placement row is the truth and a second instance reads the same one.

- `withTeamDatabase(teamId, mode, fn)` resolves the placement, checks the
  state, borrows a connection and runs `fn`.
- At most `NESSIE_TEAM_DATA_POOL_MAX` connections are open per process,
  across all teams. A request past that waits in a queue for up to 10
  seconds, then answers `busy`.
- A released connection is kept idle for 30 seconds keyed by team, so a
  person editing cells does not reconnect per edit. Idle connections are
  closed first when another team needs the slot.
- `mode: "read"` runs `fn` inside `BEGIN TRANSACTION READ ONLY` with
  `SET LOCAL statement_timeout = '10s'`. Every query runs this way, so "a
  query cannot write" is enforced by Postgres, not only by the compiler.
- `mode: "write"` runs `fn` in a read-write transaction.
- Before the first use after a process start, and whenever the row's
  `formatVersion` is behind the code's, the connection applies pending
  format migrations under `pg_advisory_xact_lock` and updates the row.
- States: `provisioning` and `failed` answer as above; `moving` refuses
  writes with `database_moving` and serves reads; `archived` refuses all.
- `SIGTERM` closes idle connections and waits for borrowed ones inside the
  existing drain.

Connection budget: 3 per process (6 in local mode, where the API runs the
worker embedded and each builds its own). Production's peak during a deploy is two
API replicas and one worker, so 9 more connections against a margin of about
20. Raise `max_connections` to 200 before heavy use; the runbook step is the
existing one in [request timing](../../deployment/request-timing.md#connection-pool-size),
and this build adds the new term to that sum.

## Inside a team database

Everything about a team's data is inside its database, so a backup, a restore
and a move carry one consistent unit, and a column change and its bookkeeping
commit in one transaction. The main database keeps no copy.

Schema `td`, created by format migration 1:

```sql
CREATE TABLE td.meta (
  key text PRIMARY KEY, value jsonb NOT NULL
);  -- format_version, min_reader_version

CREATE TABLE td.tables (
  id uuid PRIMARY KEY,
  key text NOT NULL,            -- [a-z][a-z0-9_]{0,62}; unique among live tables
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  project_id uuid,              -- null: the whole team
  physical text NOT NULL UNIQUE,-- t_<12 hex>, never changes
  row_count bigint NOT NULL DEFAULT 0,
  schema_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL, created_by text NOT NULL,
  updated_at timestamptz NOT NULL, updated_by text NOT NULL,
  deleted_at timestamptz, deleted_by text
);
CREATE UNIQUE INDEX ON td.tables (key) WHERE deleted_at IS NULL;

CREATE TABLE td.columns (
  id uuid PRIMARY KEY,
  table_id uuid NOT NULL REFERENCES td.tables(id) ON DELETE CASCADE,
  key text NOT NULL,            -- unique among the table's live columns
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  kind text NOT NULL,           -- text|integer|decimal|boolean|date|instant|enum
  options jsonb NOT NULL DEFAULT '{}',
  required boolean NOT NULL DEFAULT false,
  is_unique boolean NOT NULL DEFAULT false,
  position double precision NOT NULL,
  physical text NOT NULL,       -- c_<12 hex>, never changes
  created_at timestamptz NOT NULL, created_by text NOT NULL,
  removed_at timestamptz, removed_by text
);
CREATE UNIQUE INDEX ON td.columns (table_id, key) WHERE removed_at IS NULL;

CREATE TABLE td.views (
  id uuid PRIMARY KEY,
  table_id uuid NOT NULL REFERENCES td.tables(id) ON DELETE CASCADE,
  name text NOT NULL,
  query jsonb NOT NULL,         -- the query document, columns by id
  layout jsonb NOT NULL DEFAULT '{}',  -- hidden columns, widths, footer
  position double precision NOT NULL,
  created_at timestamptz NOT NULL, created_by text NOT NULL,
  updated_at timestamptz NOT NULL, updated_by text NOT NULL
);

CREATE TABLE td.changes (
  seq bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor text NOT NULL,          -- user:<id> | agent:<id> | system
  run_id uuid,
  table_id uuid NOT NULL,
  kind text NOT NULL,
  row_count integer NOT NULL DEFAULT 0,
  detail jsonb NOT NULL DEFAULT '{}'
);
CREATE INDEX ON td.changes (table_id, seq DESC);

CREATE TABLE td.idempotency (
  key text NOT NULL, actor text NOT NULL,
  result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (actor, key)
);

CREATE TABLE td.imports (
  id uuid PRIMARY KEY, table_id uuid, state text NOT NULL,
  source jsonb NOT NULL, mapping jsonb NOT NULL DEFAULT '{}',
  rows_total integer, rows_done integer NOT NULL DEFAULT 0,
  rows_skipped integer NOT NULL DEFAULT 0, skipped jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL, created_by text NOT NULL,
  updated_at timestamptz NOT NULL
);
```

Each table a person sees is one real table, `td.<physical>`:

```sql
CREATE TABLE td.t_<hex> (
  id text PRIMARY KEY,          -- engine-generated UUID, or the caller's stable id
  _seq bigserial NOT NULL,      -- creation order, the default sort
  _version integer NOT NULL DEFAULT 1,
  _created_at timestamptz NOT NULL, _created_by text NOT NULL,
  _updated_at timestamptz NOT NULL, _updated_by text NOT NULL,
  _deleted_at timestamptz, _deleted_by text
  -- then one c_<hex> column per column
);
CREATE INDEX ON td.t_<hex> (_seq) WHERE _deleted_at IS NULL;
```

| Kind | Postgres type |
| --- | --- |
| `text` | `text` (NFC, `CHECK (c IS NFC NORMALIZED)`) |
| `integer` | `bigint` |
| `decimal` | `numeric` |
| `boolean` | `boolean` |
| `date` | `date` |
| `instant` | `timestamptz` |
| `enum` | `text` (the option's code; options checked on write) |

`required` is `NOT NULL` plus an empty-text check; `is_unique` is a partial
unique index over live rows. Physical names come from the bookkeeping only
and are always quoted; no model-written or person-written string is ever
used as an identifier.

**Bookkeeping and data change together.** Adding a column is `ALTER TABLE …
ADD COLUMN` and the `td.columns` insert in one transaction. Renaming a table
or a column changes a row in `td.tables` or `td.columns` and nothing else,
because physical names never change. Views name columns by id, so a rename
never breaks a saved view.

**Undo.** Deleting rows stamps `_deleted_at`. Removing a column stamps
`removed_at` and keeps the physical column. Deleting a table stamps
`deleted_at`. All three are restored from Recently deleted for 30 days. The
worker's existing sweep machinery runs one claimed job a day
(`team-data.purge`) that, per team database, removes what is older than 30
days and deletes `td.idempotency` rows older than a day.

**History.** Every write appends one `td.changes` row: `table.create`,
`table.update`, `table.delete`, `table.restore`, `column.add`,
`column.update`, `column.remove`, `column.restore`, `rows.insert`,
`rows.update`, `rows.delete`, `rows.restore`, `import`. `detail` keeps the ids of the rows a call named (a call names at most 500),
and for a change of up to 20 rows the before and after of each changed
cell. A change by filter keeps the filter and the count.

## Format migrations

The bookkeeping schema is versioned in code
(`packages/team-data/src/format/migrations.ts`), one numbered step each,
never edited after it ships. A database is brought up to date when it is
next opened, so a deploy never waits on the number of teams.

Two builds overlap on one database during a deploy, so a step is additive: a
new table, a new nullable column, a new index. `td.meta.min_reader_version`
is raised only by a step that an older build truly cannot read, and a build
below it answers `database_unavailable` and writes nothing.

## Limits and quotas

Checked before the work, with a refusal that names the limit and the remedy.

| Limit | Default | Setting |
| --- | --- | --- |
| Tables per team | 200 | `NESSIE_TEAM_DATA_MAX_TABLES` |
| Columns per table | 300 | `NESSIE_TEAM_DATA_MAX_COLUMNS` |
| Rows per table | 250,000 | `NESSIE_TEAM_DATA_MAX_ROWS` |
| Database size | 2 GiB | `NESSIE_TEAM_DATA_MAX_BYTES` |
| Text in one cell | 32 KiB | fixed |
| Rows per write call | 500 | fixed |
| Query time | 10 s | fixed |

`row_count` on `td.tables` is maintained by the write path. Database size is
`pg_database_size`, read at most every five minutes, on a write, and stored
on the placement row; a write that finds the database over its size is
refused, while deletes and restores still work.

## Backup and restore

- Team databases are in the same Postgres cluster and the same volume
  (`compose_nessie_pgdata`) as the main database. A volume snapshot or a
  physical base backup includes them with no change.
- A logical backup of the main database alone does **not** include them. The
  repository documents no logical backup today; whoever adds one must dump
  every `databaseName` in `team_databases` for the server, and
  `pg_dumpall --roles-only`. This build adds that sentence to
  [operations](../../deployment/operations.md).
- One team is restored with `pg_restore` into its own database. Because the
  bookkeeping is inside, the restored database is consistent by itself.
- If the main database is restored to a time before a team's database was
  created, the placement row is gone but the database is still on the
  server. The team's next table creation runs `ensureTeamDatabase`, finds
  the role and the database by name, adopts them and resets the password.
  Nothing is lost.

## Deletion

Nessie does not delete teams today: a team is archived and permanent deletion
is held ([team archives](../../testing/team-archives.md)). An archived team
admits no session, so no request reaches its database, and the database is
kept with the rest of the team's data.

`dropTeamDatabase(teamId)` is built now: `DROP DATABASE … WITH (FORCE)`,
`DROP ROLE`, delete the placement row, each step tolerant of a previous
attempt. The tests use it, and it is the one call permanent team deletion
must make when that ships. It is deliberately reachable from nowhere else.

## Moving a database to another server

Designed here, built later. Nothing in the product, the routes or the tools
changes when it is built, because they only ever name a team.

1. Add the server to `NESSIE_TEAM_DATA_SERVERS`. Point
   `NESSIE_TEAM_DATA_NEW_ON` at it to place new databases there.
2. To move one: set the row `moving` (writes refuse with `database_moving`,
   reads continue), create the role and database on the target with the same
   names, `pg_dump -Fc` from the source and `pg_restore` into the target,
   compare each table's row count, then set `serverKey` to the target and
   the state to `ready` in one update. Connections opened after that go to
   the target; idle ones to the source are closed by the next resolve.
3. Drop the source database after a retention period.

A move is a claimed worker job with its step recorded on the row, so a
worker that dies mid-move is resumed by another.
