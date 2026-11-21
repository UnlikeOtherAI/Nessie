// The bookkeeping schema inside every team database, versioned in code. One
// numbered step each, never edited after it ships. A database is brought up
// to date the next time it is opened, so a deploy never waits on the number
// of teams. Two builds overlap on one database during a deploy, so a step is
// additive (a new table, a nullable column, an index); `minReaderVersion` is
// raised only by a step an older build truly cannot read.
// docs/plans/2026-11-17-team-databases/storage.md → "Inside a team database", "Format migrations"

export type TeamDataFormatMigration = {
  version: number
  /** The oldest build format that can still read a database at this version. */
  minReaderVersion: number
  statements: readonly string[]
}

const FORMAT_1: TeamDataFormatMigration = {
  version: 1,
  minReaderVersion: 1,
  statements: [
    'CREATE SCHEMA td',
    `CREATE TABLE td.meta (
  key text PRIMARY KEY, value jsonb NOT NULL
)`,
    `CREATE TABLE td.tables (
  id uuid PRIMARY KEY,
  key text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  project_id uuid,
  physical text NOT NULL UNIQUE,
  row_count bigint NOT NULL DEFAULT 0,
  schema_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL, created_by text NOT NULL,
  updated_at timestamptz NOT NULL, updated_by text NOT NULL,
  deleted_at timestamptz, deleted_by text
)`,
    'CREATE UNIQUE INDEX ON td.tables (key) WHERE deleted_at IS NULL',
    `CREATE TABLE td.columns (
  id uuid PRIMARY KEY,
  table_id uuid NOT NULL REFERENCES td.tables(id) ON DELETE CASCADE,
  key text NOT NULL,
  name text NOT NULL,
  description text NOT NULL DEFAULT '',
  kind text NOT NULL,
  options jsonb NOT NULL DEFAULT '{}',
  required boolean NOT NULL DEFAULT false,
  is_unique boolean NOT NULL DEFAULT false,
  position double precision NOT NULL,
  physical text NOT NULL,
  created_at timestamptz NOT NULL, created_by text NOT NULL,
  removed_at timestamptz, removed_by text
)`,
    'CREATE UNIQUE INDEX ON td.columns (table_id, key) WHERE removed_at IS NULL',
    `CREATE TABLE td.views (
  id uuid PRIMARY KEY,
  table_id uuid NOT NULL REFERENCES td.tables(id) ON DELETE CASCADE,
  name text NOT NULL,
  query jsonb NOT NULL,
  layout jsonb NOT NULL DEFAULT '{}',
  position double precision NOT NULL,
  created_at timestamptz NOT NULL, created_by text NOT NULL,
  updated_at timestamptz NOT NULL, updated_by text NOT NULL
)`,
    `CREATE TABLE td.changes (
  seq bigserial PRIMARY KEY,
  at timestamptz NOT NULL DEFAULT now(),
  actor text NOT NULL,
  run_id uuid,
  table_id uuid NOT NULL,
  kind text NOT NULL,
  row_count integer NOT NULL DEFAULT 0,
  detail jsonb NOT NULL DEFAULT '{}'
)`,
    'CREATE INDEX ON td.changes (table_id, seq DESC)',
    `CREATE TABLE td.idempotency (
  key text NOT NULL, actor text NOT NULL,
  result jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (actor, key)
)`,
    `CREATE TABLE td.imports (
  id uuid PRIMARY KEY, table_id uuid, state text NOT NULL,
  source jsonb NOT NULL, mapping jsonb NOT NULL DEFAULT '{}',
  rows_total integer, rows_done integer NOT NULL DEFAULT 0,
  rows_skipped integer NOT NULL DEFAULT 0, skipped jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL, created_by text NOT NULL,
  updated_at timestamptz NOT NULL
)`,
  ],
}

/**
 * A failed import's reason in a column of its own, beside the mapping that
 * held it in format 1. Additive: a format-1 build still reads and writes the
 * rows it knows, and an import that failed before the upgrade keeps its
 * reason inside `mapping`, where this build still reads it.
 */
const FORMAT_2: TeamDataFormatMigration = {
  version: 2,
  minReaderVersion: 1,
  statements: ['ALTER TABLE td.imports ADD COLUMN failure jsonb'],
}

const FORMAT_3: TeamDataFormatMigration = {
  version: 3,
  minReaderVersion: 1,
  statements: [
    'DELETE FROM td.imports i WHERE i.table_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM td.tables t WHERE t.id = i.table_id)',
    'ALTER TABLE td.imports ADD FOREIGN KEY (table_id) REFERENCES td.tables(id) ON DELETE CASCADE',
    'ALTER TABLE td.imports ADD COLUMN dispatch_actor jsonb',
    `ALTER TABLE td.imports ALTER COLUMN dispatch_actor SET DEFAULT '"legacy"'::jsonb`,
    `UPDATE td.imports SET dispatch_actor = '"legacy"'::jsonb WHERE state = 'queued'`,
    'CREATE INDEX ON td.imports (created_at) WHERE dispatch_actor IS NOT NULL',
  ],
}

// The actor and its original grant outlive dispatch and queue retention. Historical
// unrecorded grants stay null; neither user ids nor a later login can reconstruct them.
const FORMAT_4: TeamDataFormatMigration = {
  version: 4,
  minReaderVersion: 1,
  statements: ['ALTER TABLE td.imports ADD COLUMN execution_actor jsonb'],
}

/** Every step, in order. Append only. */
export const TEAM_DATA_FORMAT_MIGRATIONS: readonly TeamDataFormatMigration[] = [FORMAT_1, FORMAT_2, FORMAT_3, FORMAT_4]

/** The format this build writes and reads. */
export const TEAM_DATA_FORMAT_VERSION = TEAM_DATA_FORMAT_MIGRATIONS.at(-1)?.version ?? 0
