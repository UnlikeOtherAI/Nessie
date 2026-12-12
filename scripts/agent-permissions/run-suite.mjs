import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { weeklyDestinationCase, weeklyOrderCases, weeklyPublicationCases }
  from '../../api/test/fixtures/weekly-publication-cases.mjs'
import { scoreBatches } from './score-batches.mjs'
import { caseKey } from './score.mjs'
import { comparisons, planCoverage } from './suite-coverage.mjs'
import { pnpm, withPermissionDatabase } from './suite-database.mjs'
import { startTest } from './suite-process.mjs'

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const json = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' })
const args = process.argv.slice(2)
const planOnly = args[0] === '--plan'
if (planOnly) args.shift()
assert.ok(!args.length || (args.length === 3 && args[0] === '--inventory' && /^[a-f0-9]{64}$/.test(args[2])),
  'Usage: pnpm test:permissions [--plan] [--inventory candidate-inventory.json SHA256]')
const root = git('rev-parse', '--show-toplevel')
process.chdir(root)
const revision = git('rev-parse', 'HEAD')
const clean = () => {
  assert.equal(git('rev-parse', 'HEAD'), revision, 'Candidate revision changed during the evaluation')
  assert.equal(git('status', '--porcelain', '--untracked-files=normal'), '', 'Run from a clean, committed candidate')
}
clean()
mkdirSync('.artifacts', { recursive: true })
const output = mkdtempSync(resolve('.artifacts/permissions-suite-'))
console.log('Permission suite evidence', output)
const inventory = join(output, 'inventory.json')
const reference = '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4'
if (args.length) {
  const bytes = readFileSync(args[1])
  assert.equal(hash(bytes), args[2], 'Candidate inventory digest mismatch')
  assert.equal(JSON.parse(bytes).sourceRevision, revision, 'Inventory must name the running revision')
  writeFileSync(inventory, bytes, { flag: 'wx' })
} else {
  // Use only the frozen list of expectations. No past attempt or outcome enters this run.
  const bytes = execFileSync('tar', ['-xOf', 'docs/testing/agent-permissions/306835dc-75-score-inputs.tar.gz',
    'fresh-replay/inventory.json'], { maxBuffer: 16 * 1024 * 1024 })
  assert.equal(hash(bytes), 'b0519016e697bd0a6e4458a45522f0165bee213360137296f5dca8b6c52dd3b1')
  const baseline = JSON.parse(bytes)
  assert.equal(baseline.sourceRevision, reference)
  json(inventory, { sourceRevision: revision, sourceTree: git('rev-parse', 'HEAD^{tree}'),
    regressionInventoryRevision: reference, cases: baseline.cases, unclassified: baseline.unclassified,
    unsupported: baseline.unsupported })
}
const census = JSON.parse(readFileSync(inventory))
const coverage = planCoverage(census)
json(join(output, 'coverage.json'), coverage)
console.log(coverage.plannedKeys + ' distinct keys have live comparisons out of ' + coverage.inventoryKeys)
if (planOnly) process.exit(0)
const keys = census.cases.map(caseKey)
assert.ok(keys.length > 0 && keys.length === new Set(keys).size)
const inventoryDigest = hash(readFileSync(inventory))
const batches = []
const checks = []
const authSecret = randomBytes(32).toString('hex')
const localEnvironment = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !/^(NESSIE_|GOAL_|PG(?:HOST|PORT|USER|DATABASE|PASSWORD|SERVICE|OPTIONS)|UOA_|OPENAI_|DATABASE_URL$|NODE_OPTIONS$)/i.test(key)))
const env = { ...localEnvironment, NODE_OPTIONS: '--require="' + join(root, 'scripts/agent-permissions/loopback-only.cjs').replaceAll('\\', '/') + '"',
  NESSIE_MODE: 'local', NESSIE_AUTH_SECRET: authSecret, NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION: 'fixture',
  NESSIE_ENCRYPTION_KEY_RING: JSON.stringify({ fixture: randomBytes(32).toString('hex') }),
  NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_NAME: 'mock-model', NESSIE_MODEL_API_KEY: 'fixture',
  NESSIE_MODEL_BASE_URL: 'http://127.0.0.1:9/v1', NESSIE_EMBEDDING_BASE_URL: 'http://127.0.0.1:9/v1' }

const template = 'permission_suite_template'
async function run(database) {
  const dbEnv = { ...localEnvironment, DATABASE_URL: database.url(template), NESSIE_DB_URL: database.url(template) }
  pnpm(['--filter', '@nessie/api', 'prisma:generate'], dbEnv)
  pnpm(['--filter', '@nessie/api', 'prisma:migrate:deploy'], dbEnv)
  execFileSync(process.execPath, ['scripts/with-turbo-cache.mjs', 'run', 'build',
    '--filter=@nessie/api^...', '--filter=@nessie/worker...', '--concurrency=1'],
  { env: { ...dbEnv, TURBO_SCOPE: '', TURBO_CONCURRENCY: '1' }, stdio: 'inherit' })
  clean()
  await startTest('scripts/agent-permissions/loopback-only.test.mjs', env, join(output, 'guard.tap')).done
  database.sql(template, 'postgres', `CREATE ROLE resource_reader LOGIN NOINHERIT;
    ALTER ROLE resource_reader SET default_transaction_read_only=on`)
  async function check(name, work, expectedKeys) {
    const directory = join(output, name)
    mkdirSync(directory)
    let failure
    try {
      await work(directory)
    } catch (error) {
      failure = error.message
    }
    const normalized = join(directory, 'normalized')
    const batchList = join(normalized, 'batches.json')
    if (expectedKeys && (!failure || existsSync(join(normalized, 'index.json')) || existsSync(batchList))) {
      try {
        const expected = new Set(expectedKeys.map(key => JSON.stringify(key)))
        const seen = new Set()
        const normalizedRoot = realpathSync(normalized)
        const pin = ref => {
          const path = realpathSync(resolve(normalizedRoot, ref.file))
          const rel = relative(normalizedRoot, path)
          assert.ok(rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep), 'File outside comparison')
          const sha256 = hash(readFileSync(path))
          if (ref.sha256 !== undefined) assert.equal(sha256, ref.sha256, 'Normalized evidence changed')
          return { file: relative(output, path).replaceAll('\\', '/'), sha256 }
        }
        const repetitions = existsSync(batchList) ? JSON.parse(readFileSync(batchList)) :
          [{ plan: { file: 'plan.json' }, index: { file: 'index.json' } }]
        const groupBatches = repetitions.map(repetition => {
          const plan = pin(repetition.plan)
          const index = pin(repetition.index)
          for (const row of JSON.parse(readFileSync(join(output, plan.file))).cases) {
            const key = caseKey(row)
            assert.ok(expected.has(key), 'Unexpected comparison in ' + name)
            seen.add(key)
          }
          return { name: repetition.name ? name + '/' + repetition.name : name, plan, index }
        })
        assert.deepEqual(seen, expected, 'Missing declared comparisons in ' + name)
        batches.push(...groupBatches)
      } catch (error) {
        failure = [failure, error.message].filter(Boolean).join('\n')
      }
    }
    checks.push({ name, completed: !failure, ...(failure ? { error: failure } : {}) })
    console.log(name, checks.at(-1).error ?? 'completed')
  }
  for (const comparison of comparisons) {
    await check(comparison.name, directory =>
      comparison.run({ database, directory, env, revision, inventory, inventoryDigest }), comparison.keys)
  }
  async function fixture(name, db, file, settings = {}, extraDbs = []) {
    await check(name, async directory => {
      for (const target of [db, ...extraDbs]) database.clone(target)
      const local = { ...env, DATABASE_URL: database.url(db), NESSIE_DB_URL: database.url(db),
        ...settings, NESSIE_PA_PRESENCE_EVIDENCE: join(directory, 'placement') }
      // The weekly cross-occurrence fixture selects its per-scenario clone via DATABASE_URL.
      if (extraDbs.length) delete local.NESSIE_DB_URL
      await startTest(file, local, join(directory, 'result.tap'), ['--import', 'tsx']).done
    })
  }
  await fixture('manual-run', 'manual_trigger_test', 'api/test/trigger-visibility-routes.test.ts',
    { NESSIE_MANUAL_TRIGGER_WORKER_FIXTURE: '1' })
  await fixture('ordinary-chat', 'ordinary_chat_test', 'worker/test/db/run-chat-entry-resources.test.ts')
  await fixture('shared-assistant', 'shared_assistant_test', 'worker/test-harness/shared-pa-presence.eval.ts')
  await fixture('workflow-recovery', 'workflow_recovery_test', 'worker/test/db/nested-workflow-event.test.ts')
  await fixture('native-history', 'message_history_test', 'worker/test/db/message-history.test.ts')
  await fixture('settled-card-history', 'settled_card_history_test', 'worker/test/db/prepared-card-call.test.ts')
  await fixture('direct-page-share', 'direct_page_share_test', 'worker/test/db/knowledge-direct-page-share.test.ts')
  await fixture('weekly-member-consent', 'weekly_projection_test_member', 'api/test/fixtures/weekly-member-consent.test.mjs')
  const weekly = 'api/test/fixtures/weekly-publication.product.test.mjs'
  await fixture('weekly-publication', 'weekly_projection_test', weekly, {},
    [...weeklyPublicationCases, ...weeklyOrderCases].map(row => row.database))
  await fixture('weekly-destination', 'weekly_projection_test_move', weekly, { NESSIE_WEEKLY_DESTINATION: '1' },
    [weeklyDestinationCase.database])
  await fixture('weekly-calendar-replacement', 'weekly_projection_test_source',
    'api/test/fixtures/weekly-publication-calendar-source.test.mjs')
  await fixture('weekly-stable-subject', 'weekly_projection_test_subject', 'api/test/fixtures/weekly-stable-subject.test.mjs')
  clean()
}

try {
  await withPermissionDatabase(template, run)
} catch (error) {
  checks.push({ name: 'suite-setup-or-teardown', completed: false, error: error.message })
}
const manifest = join(output, 'manifest.json')
json(manifest, { inventory: { file: 'inventory.json', sha256: inventoryDigest }, batches })
const manifestDigest = hash(readFileSync(manifest))
let report = {
  product: revision, inventorySha256: inventoryDigest, manifestSha256: manifestDigest,
  verdict: 'OPEN', inventoryKeys: keys.length, measured: 0, qualified: 0, failed: 0, incomplete: 0,
  unmeasured: keys.length, missing: keys, unclassified: census.unclassified.length, sources: [], cases: [],
}
if (batches.length) {
  try {
    report = scoreBatches(manifest, manifestDigest)
  } catch (error) {
    checks.push({ name: 'scoring', completed: false, error: error.message })
  }
}
json(join(output, 'score.json'), report)
if (report.sources.length) {
  try {
    const python = process.platform === 'win32' ? 'python' : 'python3'
    execFileSync(python, ['scripts/agent-permissions/archive-score.py', manifest, manifestDigest], { stdio: 'inherit' })
    console.log('Scorer manifest SHA-256', manifestDigest)
  } catch (error) {
    checks.push({ name: 'archive-score', completed: false, error: error.message })
  }
}
const complete = checks.every(check => check.completed)
const inventoryScope = args.length ? 'candidate' : 'regression'
const verdict = !complete || report.verdict === 'FAIL' ? 'FAIL' : inventoryScope === 'candidate' ? report.verdict : 'OPEN'
const summary = { revision, inventoryScope, verdict, measured: report.measured, qualified: report.qualified,
  failed: report.failed, incomplete: report.incomplete, unmeasured: report.unmeasured, checks }
json(join(output, 'summary.json'), summary)
console.log(JSON.stringify(summary, null, 2))
process.exitCode = { PASS: 0, FAIL: 1, OPEN: 2 }[verdict]
