#!/usr/bin/env node

// Deployment wrapper for `prisma migrate deploy`.
//
// After squashing 999 historical migrations into `20261208140000_squashed_baseline`,
// existing Postgres databases that already completed all 999 pre-squash
// migrations have those rows recorded in `public._prisma_migrations`. Before
// invoking Prisma, this script collapses those 999 pre-squash rows atomically
// into the single squashed baseline row when (and only when) the database has
// applied the entire pre-squash history cleanly with no unfinished migrations.
// Fresh databases and already-baselined databases pass straight through.

import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const MIGRATIONS_ADVISORY_LOCK_KEY = 72849103;
const BASELINE_SQUASH_PATH = path.join('prisma', 'baseline-squash.json');

export function resolveDefaultDatabaseUrl(env = process.env) {
  const configured = env.DATABASE_URL?.trim();
  if (configured) return configured;
  const user = env.PGUSER?.trim() || env.USER?.trim() || env.USERNAME?.trim() || 'nessie';
  return `postgresql://${encodeURIComponent(user)}@localhost:5432/nessie`;
}

export function computeMigrationChecksum(sqlBuffer) {
  return createHash('sha256').update(sqlBuffer).digest('hex');
}

export function loadSquashManifest(apiDir) {
  const manifestPath = path.join(apiDir, BASELINE_SQUASH_PATH);
  if (!fs.existsSync(manifestPath)) return null;
  const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (
    !parsed ||
    typeof parsed.baselineMigration !== 'string' ||
    !/^\d+_/.test(parsed.baselineMigration) ||
    typeof parsed.squashedThrough !== 'string' ||
    !/^\d+_/.test(parsed.squashedThrough) ||
    !Number.isInteger(parsed.squashedCount) ||
    parsed.squashedCount < 1
  ) {
    throw new Error(`Invalid ${BASELINE_SQUASH_PATH}: expected { baselineMigration, squashedThrough, squashedCount }`);
  }
  return parsed;
}

/**
 * Reconciles `public._prisma_migrations` against the squashed baseline once.
 * Fail-closed when an existing database has incomplete pre-squash history or
 * unexpected post-squash migrations without the squashed baseline row.
 */
export async function reconcileSquashedBaseline({
  client,
  squashManifest,
  baselineChecksum,
  log = console.log,
}) {
  if (!squashManifest) return { action: 'no_squash_manifest' };

  const tableCheck = await client.query("SELECT to_regclass('public._prisma_migrations') IS NOT NULL AS exists");
  if (!tableCheck.rows?.[0]?.exists) {
    return { action: 'fresh_no_table' };
  }

  await client.query('BEGIN');
  try {
    await client.query('SELECT pg_advisory_xact_lock($1)', [MIGRATIONS_ADVISORY_LOCK_KEY]);
    const { rows } = await client.query(
      'SELECT id, migration_name, checksum, finished_at, rolled_back_at FROM public._prisma_migrations ORDER BY migration_name, started_at',
    );

    if (rows.length === 0) {
      await client.query('ROLLBACK');
      return { action: 'fresh_empty_table' };
    }

    const hasBaseline = rows.some(
      (row) => row.migration_name === squashManifest.baselineMigration
        && row.finished_at !== null
        && row.rolled_back_at === null,
    );
    if (hasBaseline) {
      await client.query('ROLLBACK');
      return { action: 'already_baselined' };
    }

    const hasUnfinished = rows.some((row) => row.finished_at === null && row.rolled_back_at === null);
    if (hasUnfinished) {
      // Leave parked migrations untouched so `prisma migrate deploy` surfaces P3009 as expected.
      await client.query('ROLLBACK');
      return { action: 'has_unfinished' };
    }

    const activeNames = new Set(
      rows
        .filter((row) => row.finished_at !== null && row.rolled_back_at === null)
        .map((row) => row.migration_name),
    );
    const postSquash = [...activeNames].filter((name) => name > squashManifest.squashedThrough);
    if (postSquash.length > 0) {
      throw new Error(
        `Cannot auto-collapse _prisma_migrations: found unexpected post-squash migration(s) (${postSquash.join(', ')}) without ${squashManifest.baselineMigration}.`,
      );
    }

    if (!activeNames.has(squashManifest.squashedThrough) || activeNames.size !== squashManifest.squashedCount) {
      throw new Error(
        `Cannot auto-collapse _prisma_migrations: found ${activeNames.size}/${squashManifest.squashedCount} applied pre-squash migrations `
        + `(has ${squashManifest.squashedThrough}: ${activeNames.has(squashManifest.squashedThrough)}). `
        + `Migrate to pre-squash tip (${squashManifest.squashedThrough}) first or reset the scratch database.`,
      );
    }

    await client.query('DELETE FROM public._prisma_migrations');
    await client.query(
      'INSERT INTO public._prisma_migrations (id, checksum, finished_at, migration_name, logs, rolled_back_at, started_at, applied_steps_count) VALUES ($1, $2, now(), $3, NULL, NULL, now(), 1)',
      [randomUUID(), baselineChecksum, squashManifest.baselineMigration],
    );
    await client.query('COMMIT');
    log(
      `migrate-deploy: collapsed ${rows.length} pre-squash _prisma_migrations row(s) into 1 baseline row (${squashManifest.baselineMigration}).`,
    );
    return {
      action: 'collapsed',
      deletedRows: rows.length,
      baselineMigration: squashManifest.baselineMigration,
    };
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  }
}

async function main() {
  const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const requireFromApi = createRequire(path.join(apiDir, 'package.json'));
  const databaseUrl = resolveDefaultDatabaseUrl(process.env);
  const squashManifest = loadSquashManifest(apiDir);

  if (squashManifest) {
    const baselineSqlPath = path.join(apiDir, 'prisma', 'migrations', squashManifest.baselineMigration, 'migration.sql');
    if (!fs.existsSync(baselineSqlPath)) {
      throw new Error(`Missing squashed baseline SQL at ${baselineSqlPath}`);
    }
    const baselineChecksum = computeMigrationChecksum(fs.readFileSync(baselineSqlPath));
    const { Client } = requireFromApi('pg');
    const client = new Client({ connectionString: databaseUrl });
    await client.connect();
    try {
      await reconcileSquashedBaseline({ client, squashManifest, baselineChecksum });
    } finally {
      await client.end().catch(() => {});
    }
  }

  const prismaEntry = requireFromApi.resolve('prisma/build/index.js');
  execFileSync(process.execPath, [prismaEntry, 'migrate', 'deploy', '--schema', path.join('prisma', 'schema.prisma')], {
    cwd: apiDir,
    env: { ...process.env, DATABASE_URL: databaseUrl },
    stdio: 'inherit',
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`migrate-deploy: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
