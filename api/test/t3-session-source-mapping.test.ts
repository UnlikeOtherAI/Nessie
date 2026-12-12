import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test from 'node:test'

if (!process.env.DATABASE_URL) throw Error('T3_MAPPING_REQUIRES_MIGRATED_ISOLATED_DATABASE')

test('additive PostgreSQL upgrade preserves app associations and admitted root conflicts', () => {
  const connection = new URL(process.env.DATABASE_URL!)
  const schema = `t3_mapping_${randomUUID().replaceAll('-', '')}`
  const migration = (name: string): string => readFileSync(new URL(`../prisma/historical-test-fixtures/${name}/migration.sql`,
    import.meta.url), 'utf8')
  const fixture = readFileSync(new URL('./fixtures/t3-session-source-upgrade.sql', import.meta.url), 'utf8')
  const sql = `BEGIN;
    DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM public._prisma_migrations
      WHERE migration_name IN ('20261108002000_t3_admitted_source_roots', '20261208140000_squashed_baseline') AND finished_at IS NOT NULL)
      THEN RAISE EXCEPTION 'MIGRATE_THIS_REVISION_FIRST'; END IF; END $$;
    CREATE SCHEMA ${schema}; SET LOCAL search_path = ${schema}, public;
    CREATE TABLE executors (id uuid PRIMARY KEY);
    CREATE TABLE executor_host_sessions (executor_id uuid, session_id uuid, PRIMARY KEY(executor_id,session_id));
    ${migration('20261107214500_t3_session_foundation')}
    INSERT INTO executors VALUES ('00000000-0000-4000-8000-000000000001');
    INSERT INTO executor_t3_environments(executor_id,environment_id,route_key)
      VALUES ('00000000-0000-4000-8000-000000000001','environment:one','route:one');
    INSERT INTO executor_host_sessions VALUES
      ('00000000-0000-4000-8000-000000000001','00000000-0000-4000-8000-000000000002');
    INSERT INTO executor_t3_session_sources(executor_id,environment_id,thread_id,session_id,source_kind,
      source_storage_key,source_schema_version,updated_at) VALUES ('00000000-0000-4000-8000-000000000001',
      'environment:one','app:original','00000000-0000-4000-8000-000000000002','t3_v2','storage:one',2,now());
    INSERT INTO executor_t3_native_aliases VALUES ('00000000-0000-4000-8000-000000000001',
      'environment:one','app:original','codex','native:one','home:shared','history:original','strong');
    ${migration('20261108002000_t3_admitted_source_roots')}
    ${fixture}
    ROLLBACK; SELECT 'T3_MAPPING_UPGRADE_PASSED';`
  let output: string
  try {
    output = execFileSync(process.env.T3_SESSION_PSQL ?? 'psql', ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1'], {
      input: sql, encoding: 'utf8', windowsHide: true, timeout: 45_000,
      env: { ...process.env, PGHOST: connection.hostname, PGPORT: connection.port,
        PGDATABASE: decodeURIComponent(connection.pathname.slice(1)), PGUSER: decodeURIComponent(connection.username),
        PGPASSWORD: decodeURIComponent(connection.password), PGCONNECT_TIMEOUT: '5', PGOPTIONS: '-c timezone=UTC' },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
  } catch (error) {
    // psql diagnostics contain SQL fixtures only; the connection stays in environment variables.
    if (error instanceof Error && 'stderr' in error && Buffer.isBuffer(error.stderr)) {
      throw Error(error.stderr.toString('utf8'))
    }
    if (error instanceof Error && 'stderr' in error && typeof error.stderr === 'string') throw Error(error.stderr)
    throw error
  }
  assert.match(output, /T3_MAPPING_UPGRADE_PASSED/)
})
