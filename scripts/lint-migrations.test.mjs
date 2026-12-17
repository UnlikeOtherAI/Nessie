import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import {
  changedMigrationsFromBase,
  collectHistoryViolations,
  deployCompatibilityViolation,
  incompatibleClauses,
  loadSquashManifest,
  splitStatements,
} from './lint-migrations.mjs'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const migrationsDir = join(repoRoot, 'api', 'prisma', 'migrations')
const manifestPath = join(repoRoot, 'api', 'prisma', 'deploy-incompatible-migrations.json')
const squashManifestPath = join(repoRoot, 'api', 'prisma', 'baseline-squash.json')

const fixture = `
ALTER TABLE "dashboards" DROP COLUMN "home";
`

test('the single-active-draft cutover drains version-id-only replicas', () => {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  assert.ok(manifest.some(entry => entry.migration === '20261216220000_single_active_document_draft'))
})

test('a migration with DROP COLUMN and no manifest entry is a violation', () => {
  const violation = deployCompatibilityViolation('20990101000000_drop_home', fixture, new Set())
  assert.ok(violation.includes('20990101000000_drop_home'))
  assert.ok(violation.includes('DROP COLUMN'))
  assert.ok(violation.includes('deploy-incompatible-migrations.json'))
})

test('the same migration passes once the manifest lists it', () => {
  const violation = deployCompatibilityViolation(
    '20990101000000_drop_home',
    fixture,
    new Set(['20990101000000_drop_home']),
  )
  assert.equal(violation, null)
})

test('DROP TABLE and SET NOT NULL are incompatible too', () => {
  const sql = `
DROP TABLE IF EXISTS "agent_categories";
ALTER TABLE "tasks" ALTER COLUMN "organization_id" SET NOT NULL;
`
  assert.deepEqual(incompatibleClauses(sql).sort(), ['DROP TABLE', 'SET NOT NULL'])
})

test('the words inside comments and string literals never trip the gate', () => {
  const sql = `
-- TODO: DROP COLUMN "legacy" once the backfill lands
/* the old shape did ALTER TABLE "t" SET NOT NULL by hand */
INSERT INTO "notes" ("body") VALUES ('reminder: DROP COLUMN is deferred; SET NOT NULL later');
INSERT INTO "notes" ("body") VALUES ('it''s not DROP TABLE either');
CREATE FUNCTION "f"() RETURNS void AS $$
BEGIN
  RAISE NOTICE 'DROP TABLE "x"';
END;
$$ LANGUAGE plpgsql;
ALTER TABLE "notes" ADD COLUMN "body2" TEXT;
`
  assert.deepEqual(incompatibleClauses(sql), [])
})

test('splitting survives quoted semicolons and keeps quoted identifiers', () => {
  const statements = splitStatements(`
INSERT INTO "notes" ("body") VALUES ('a;b');
CREATE INDEX "notes_body_idx" ON "messages" ("body");
`)
  assert.equal(statements.length, 2)
  assert.ok(statements[1].includes('ON "messages"'))
})

// The whole-tree invariant main() enforces, checked here without git so the
// test runs anywhere: every genuinely incompatible migration in the tree is
// covered by the checked-in manifest.
test('every incompatible migration in the tree is manifest-listed', () => {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const names = new Set(manifest.map((entry) => entry.migration))
  const uncovered = []
  for (const name of readdirSync(migrationsDir)) {
    const sqlPath = join(migrationsDir, name, 'migration.sql')
    if (!existsSync(sqlPath)) continue
    const violation = deployCompatibilityViolation(name, readFileSync(sqlPath, 'utf8'), names)
    if (violation) uncovered.push(violation)
  }
  assert.deepEqual(uncovered, [])
})

test('squashed baseline manifest keeps post-squash immutability and blocks stale pre-squash folders', () => {
  const squash = loadSquashManifest(squashManifestPath)
  assert.ok(squash, 'api/prisma/baseline-squash.json must exist')
  assert.ok(existsSync(join(migrationsDir, squash.baselineMigration, 'migration.sql')))

  const ok = collectHistoryViolations({
    atBase: ['20260408000223_phase1_step1_init', squash.squashedThrough],
    current: new Set([squash.baselineMigration]),
    changedFromBase: new Set([squash.baselineMigration]),
    squashManifest: squash,
  })
  assert.deepEqual(ok, [])

  const bad = collectHistoryViolations({
    atBase: ['20260408000223_phase1_step1_init', squash.baselineMigration],
    current: new Set(['20260408000223_phase1_step1_init', squash.baselineMigration]),
    changedFromBase: new Set([squash.baselineMigration]),
    squashManifest: squash,
  })
  assert.equal(bad.length, 2)
  assert.match(bad[0], /immutable/)
  assert.match(bad[1], /pre-squash migration remained/)
})

test('every manifest entry names a real migration and gives a reason', () => {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const squash = loadSquashManifest(squashManifestPath)
  if (!squash) assert.ok(manifest.length > 0)
  for (const entry of manifest) {
    assert.match(entry.migration, /^\d+_/, `bad migration name in ${JSON.stringify(entry)}`)
    assert.ok(entry.reason?.length > 0, `missing reason for ${entry.migration}`)
    assert.ok(
      existsSync(join(migrationsDir, entry.migration, 'migration.sql')),
      `${entry.migration} has no migration directory; redeploy.sh would drain for it forever`,
    )
  }
})

test('changedMigrationsFromBase detects edits, untracked files, and renames in two batched git calls', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'lint-migrations-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

  git('init')
  git('config', 'user.name', 'Test User')
  git('config', 'user.email', 'test@example.com')

  const m1 = join(root, 'api/prisma/migrations/20260101000000_init')
  const m2 = join(root, 'api/prisma/migrations/20260102000000_second')
  const m3 = join(root, 'api/prisma/migrations/20260103000000_third')
  mkdirSync(m1, { recursive: true })
  mkdirSync(m2, { recursive: true })
  writeFileSync(join(m1, 'migration.sql'), 'CREATE TABLE "a" ("id" TEXT);\n')
  writeFileSync(join(m2, 'migration.sql'), 'CREATE TABLE "b" ("id" TEXT);\n')
  git('add', '.')
  git('commit', '-m', 'base migrations')
  const baseSha = git('rev-parse', 'HEAD')

  assert.deepEqual([...changedMigrationsFromBase(baseSha, { cwd: root })], [])

  // New migration does not flag base migrations.
  mkdirSync(m3, { recursive: true })
  writeFileSync(join(m3, 'migration.sql'), 'CREATE TABLE "c" ("id" TEXT);\n')
  git('add', 'api/prisma/migrations/20260103000000_third')
  git('commit', '-m', 'new migration')
  assert.deepEqual([...changedMigrationsFromBase(baseSha, { cwd: root })], ['20260103000000_third'])

  // Unstaged edit to base m1 and untracked extra file inside base m2 are both detected.
  writeFileSync(join(m1, 'migration.sql'), 'CREATE TABLE "a" ("id" INT);\n')
  writeFileSync(join(m2, 'extra.sql'), '-- stray file\n')
  assert.deepEqual(
    [...changedMigrationsFromBase(baseSha, { cwd: root })].sort(),
    ['20260101000000_init', '20260102000000_second', '20260103000000_third'],
  )

  // Reset m1/m2 then test git mv rename detection.
  writeFileSync(join(m1, 'migration.sql'), 'CREATE TABLE "a" ("id" TEXT);\n')
  rmSync(join(m2, 'extra.sql'))
  git('mv', 'api/prisma/migrations/20260102000000_second', 'api/prisma/migrations/20260102999999_renamed')
  assert.deepEqual(
    [...changedMigrationsFromBase(baseSha, { cwd: root })].sort(),
    ['20260102000000_second', '20260102999999_renamed', '20260103000000_third'],
  )
})
