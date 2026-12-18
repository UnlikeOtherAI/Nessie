import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix, relative, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  API_COMPONENTS,
  API_COMPONENT_IDS,
  GLOBAL_API_TRIGGER_PATHS,
  classifyApiTestFile,
  listComponentTestFiles,
  resolveAffectedApiComponents,
  verifyApiComponentsPartition,
  walkApiTestFiles,
} from './api-components.mjs'
import { buildComponentRunnerPlan } from '../api/scripts/run-api-component.mjs'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const apiDir = resolve(repoRoot, 'api')
const registryCli = resolve(repoRoot, 'scripts/api-components.mjs')
const runnerCli = resolve(repoRoot, 'api/scripts/run-api-component.mjs')

function walkDir(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...walkDir(fullPath))
    else out.push(relative(repoRoot, fullPath).replaceAll('\\', '/'))
  }
  return out.sort()
}

function matchesPattern(filePath, pattern) {
  if (pattern.endsWith('/')) return filePath.startsWith(pattern)
  if (pattern.includes('*')) return posix.matchesGlob(filePath, pattern)
  return filePath === pattern
}

test('exactly 10 unique API components partition 100% of api/test/**/*.test.ts disjointly and non-empty', () => {
  assert.equal(API_COMPONENTS.length, 10)
  assert.equal(new Set(API_COMPONENT_IDS).size, 10)

  const diskFiles = walkApiTestFiles(apiDir)
  assert.ok(diskFiles.length >= 1200, `expected >= 1200 API test files, found ${diskFiles.length}`)

  const seen = new Set()
  let sum = 0
  for (const component of API_COMPONENTS) {
    const files = listComponentTestFiles(component.id, apiDir)
    assert.ok(files.length >= 80 && files.length <= 180, `component ${component.id} (${files.length}) should sit in 80..180`)
    sum += files.length
    for (const file of files) {
      assert.equal(seen.has(file), false, `duplicate assignment for ${file}`)
      seen.add(file)
      assert.equal(classifyApiTestFile(file), component.id)
      assert.equal(classifyApiTestFile(`api/${file}`), component.id)
      assert.equal(classifyApiTestFile(file.replaceAll('/', '\\')), component.id)
    }
  }

  assert.equal(sum, diskFiles.length)
  assert.deepEqual([...seen].sort(), diskFiles)

  const summary = verifyApiComponentsPartition(apiDir)
  assert.equal(summary.skipped, false)
  assert.equal(summary.totalTests, diskFiles.length)

  assert.throws(() => classifyApiTestFile('test/definitely-unknown-prefix-xyz.test.ts'), /did not match/)
  assert.throws(() => classifyApiTestFile('src/routes/health.ts'), /Expected an API test path/)
})

test('registry CLI --check passes on real repo, skips gracefully without api/test, and fails on unmapped tests', t => {
  const realCheck = spawnSync(process.execPath, [registryCli, '--check'], { cwd: repoRoot, encoding: 'utf8' })
  assert.equal(realCheck.status, 0, realCheck.stderr)
  assert.match(realCheck.stdout, /verified \d+ test file\(s\) across 10 components/)

  const partialContext = mkdtempSync(join(tmpdir(), 'api-comp-partial-'))
  t.after(() => rmSync(partialContext, { recursive: true, force: true }))
  writeFileSync(join(partialContext, 'package.json'), '{"name":"@nessie/api"}\n')
  const skipped = spawnSync(process.execPath, [registryCli, '--check', '--api-dir', partialContext], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
  assert.equal(skipped.status, 0, skipped.stderr)
  assert.match(skipped.stdout, /skipping partition check/)

  const unmappedDir = mkdtempSync(join(tmpdir(), 'api-comp-unmapped-'))
  t.after(() => rmSync(unmappedDir, { recursive: true, force: true }))
  mkdirSync(join(unmappedDir, 'test'), { recursive: true })
  writeFileSync(join(unmappedDir, 'test/unmapped-mystery-domain.test.ts'), 'export {}\n')
  const failed = spawnSync(process.execPath, [registryCli, '--check', '--api-dir', unmappedDir], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
  assert.equal(failed.status, 1)
  assert.match(failed.stderr, /did not match any component/)
})

test('resolveAffectedApiComponents targets single components, coupled paths, docs fixtures, and shared infra', () => {
  assert.deepEqual(resolveAffectedApiComponents([]), [])
  assert.deepEqual(resolveAffectedApiComponents(['admin/src/pages/ChannelsPage.tsx', 'docs/navigation/overview.md']), [])

  const singleDomainCases = [
    ['api/src/routes/scoped-settings.ts', ['foundation']],
    ['api/test/auth-debug-login.test.ts', ['foundation']],
    ['api/src/routes/agent-portraits.ts', ['agents']],
    ['api/test/agent-avatar.test.ts', ['agents']],
    ['api/src/routes/threads.ts', ['conversations']],
    ['api/test/voice-tool-catalog.test.ts', ['conversations']],
    ['api/src/routes/knowledge-base.ts', ['knowledge']],
    ['api/test/spreadsheet-routes.test.ts', ['knowledge']],
    ['api/src/routes/boards.ts', ['work-boards']],
    ['api/test/workflow-cancel.test.ts', ['work-boards']],
    ['api/src/routes/finance.ts', ['finance']],
    ['api/src/services/finance-money/exact.ts', ['finance']],
    ['api/test/finance-cash.test.ts', ['finance']],
    ['api/src/routes/comms/newsletter.ts', ['comms']],
    ['api/test/hubspot-sync-connection.test.ts', ['comms']],
    ['api/src/routes/t3-environment-http.ts', ['t3-sessions']],
    ['api/test/t3-session-source-mapping.test.ts', ['t3-sessions']],
    ['api/src/routes/mcp/oauth.ts', ['mcp-integrations']],
    ['api/test/mcp-oauth-rules.test.ts', ['mcp-integrations']],
    ['api/src/routes/billing.ts', ['billing-ops']],
    ['api/src/routes/access-check.ts', ['billing-ops']],
    ['api/test/disclosure-grants-service.test.ts', ['billing-ops']],
    ['api/test/tool-group-evaluation.test.ts', ['billing-ops']],
  ]

  for (const [file, expected] of singleDomainCases) {
    assert.deepEqual(resolveAffectedApiComponents([file]), expected, file)
  }

  // Coupled cross-domain files select only their coupled components.
  assert.deepEqual(resolveAffectedApiComponents(['api/src/routes/agents.ts']), ['foundation', 'agents'])
  assert.deepEqual(resolveAffectedApiComponents(['api/src/services/trigger-dispatch.ts']),
    ['foundation', 'conversations', 'work-boards'])
  assert.deepEqual(resolveAffectedApiComponents(['api/src/mcp/tools/finance.ts']), ['finance', 'mcp-integrations'])

  // Specific docs/ and external fixtures consumed by API tests trigger their owning component.
  assert.deepEqual(resolveAffectedApiComponents(['docs/contracts/research-event.v1.examples.json']), ['knowledge'])
  assert.deepEqual(resolveAffectedApiComponents(['docs/examples/themes/skoda-auto.zip']), ['billing-ops'])
  assert.deepEqual(resolveAffectedApiComponents(['docs/platform-skills/browser/SKILL.md']), ['agents'])
  assert.deepEqual(resolveAffectedApiComponents(['api/test/fixtures/t3-session-source-upgrade.sql']), ['t3-sessions'])
  assert.deepEqual(resolveAffectedApiComponents(['infrastructure/docker/web-nginx.conf']), ['mcp-integrations'])
  assert.deepEqual(resolveAffectedApiComponents(['infrastructure/compose/redeploy.sh']), ['billing-ops'])
  assert.deepEqual(resolveAffectedApiComponents(['executor/src/coding-session/codex-driver.ts']), ['t3-sessions'])
  assert.deepEqual(resolveAffectedApiComponents(['admin/src/facades/secrets/reveal.ts']), ['billing-ops'])
  for (const input of [
    'admin/src/components/features/channels/agent-card-surface.ts',
    'admin/src/facades/voice/gemini-live-protocol.ts',
  ]) assert.deepEqual(resolveAffectedApiComponents([input]), ['conversations'], input)

  // Shared API infrastructure & workspace dependencies trigger all 10 components.
  const globalInputs = [
    'api/src/server.ts',
    'api/src/register-api-routes.ts',
    'api/src/sections/registry.ts',
    'api/src/contracts/api-sections.ts',
    'api/src/routes/types.ts',
    'api/src/db/index.ts',
    'api/src/lib/public-origin.ts',
    'api/src/services/rate-limit-rules.ts',
    'api/prisma/schema.prisma',
    'api/test/support/memory-file-service.ts',
    'api/scripts/compile-api.mjs',
    'api/package.json',
    'api/tsconfig.build.json',
    'worker/src/index.ts',
    'packages/schemas/src/index.ts',
    'scripts/api-components.mjs',
    'package.json',
    'turbo.json',
    'pnpm-lock.yaml',
  ]
  for (const input of globalInputs) {
    assert.deepEqual(resolveAffectedApiComponents([input]), API_COMPONENT_IDS, input)
  }

  // Every existing file under api/src/** is explicitly covered without falling through silently.
  for (const file of walkDir(resolve(apiDir, 'src'))) {
    const affected = resolveAffectedApiComponents([file])
    assert.ok(affected.length >= 1, `${file} must affect >= 1 component`)
    if (affected.length === API_COMPONENT_IDS.length) {
      const matchedExplicitly = GLOBAL_API_TRIGGER_PATHS.some(pattern => matchesPattern(file, pattern))
        || API_COMPONENTS.some(c =>
          c.ownedPaths.some(p => matchesPattern(file, p))
          || c.sharedTriggerPaths.some(p => matchesPattern(file, p)))
        || file.startsWith('api/src/services/')
      assert.equal(matchedExplicitly, true, `${file} fell through without explicit rule`)
    }
  }
})

test('run-api-component.mjs supports --dry-run, --list, sharding, safe Windows argv lengths, and rejects invalid inputs', t => {
  let totalPlanned = 0
  for (const id of API_COMPONENT_IDS) {
    const plan = buildComponentRunnerPlan([id, '--dry-run'], {}, apiDir)
    assert.equal(plan.componentId, id)
    assert.ok(plan.testCount > 0)
    assert.ok(
      plan.commandLineLength < 20_480,
      `component ${id} commandLineLength (${plan.commandLineLength}) must stay under 20 KB`,
    )
    assert.deepEqual(plan.args.slice(0, 3), ['--test', '--import', 'tsx'])
    totalPlanned += plan.testCount

    const dryCli = spawnSync(process.execPath, [runnerCli, id, '--dry-run'], { cwd: apiDir, encoding: 'utf8' })
    assert.equal(dryCli.status, 0, dryCli.stderr)
    const parsed = JSON.parse(dryCli.stdout)
    assert.equal(parsed.componentId, id)
    assert.equal(parsed.testCount, plan.testCount)

    const listCli = spawnSync(process.execPath, [runnerCli, id, '--list'], { cwd: apiDir, encoding: 'utf8' })
    assert.equal(listCli.status, 0, listCli.stderr)
    const listed = listCli.stdout.trim().split(/\r?\n/).filter(Boolean)
    assert.deepEqual(listed, plan.testFiles)
  }
  assert.equal(totalPlanned, walkApiTestFiles(apiDir).length)

  const shardedPlan = buildComponentRunnerPlan(['foundation', '--shard=2/5', '--dry-run'], {}, apiDir)
  assert.equal(shardedPlan.shard, '2/5')
  assert.deepEqual(shardedPlan.args.slice(0, 4), ['--test', '--import', 'tsx', '--test-shard=2/5'])

  const envShardedPlan = buildComponentRunnerPlan(['agents', '--dry-run'], { TEST_SHARD: '1/3' }, apiDir)
  assert.equal(envShardedPlan.shard, '1/3')
  assert.deepEqual(envShardedPlan.args.slice(0, 4), ['--test', '--import', 'tsx', '--test-shard=1/3'])

  const t3Plan = buildComponentRunnerPlan(['t3-sessions', '--shard=2/2'], {}, apiDir)
  assert.deepEqual(t3Plan.args.slice(0, 5),
    ['--test', '--import', 'tsx', '--test-concurrency=1', '--test-shard=2/2'])

  // In CI (where containers use soft --cpus quotas and os.availableParallelism()
  // returns host CPUs), DB shards default to bounded concurrency=3 instead of
  // spawning host-CPU-count workers per shard.
  const ciDbPlan = buildComponentRunnerPlan(['foundation', '--mode=db', '--dry-run'], { CI: 'true' }, apiDir)
  assert.deepEqual(ciDbPlan.args.slice(0, 4), ['--test', '--import', 'tsx', '--test-concurrency=3'])
  const ciCustomPlan = buildComponentRunnerPlan(['foundation', '--mode=db', '--dry-run'], { CI: 'true', CI_API_DB_CONCURRENCY: '2' }, apiDir)
  assert.deepEqual(ciCustomPlan.args.slice(0, 4), ['--test', '--import', 'tsx', '--test-concurrency=2'])
  const ciUnitPlan = buildComponentRunnerPlan(['foundation', '--mode=unit', '--dry-run'], { CI: 'true' }, apiDir)
  assert.deepEqual(ciUnitPlan.args.slice(0, 4), ['--test', '--import', 'tsx', '--test-concurrency=6'])

  for (const badArgs of [['unknown-comp'], [], ['finance', '--shard=0/2'], ['finance', '--shard=4/3'], ['finance', '--nope']]) {
    const bad = spawnSync(process.execPath, [runnerCli, ...badArgs], { cwd: apiDir, encoding: 'utf8' })
    assert.notEqual(bad.status, 0, `expected failure for ${badArgs.join(' ')}`)
  }

  const emptyApi = mkdtempSync(join(tmpdir(), 'api-runner-empty-'))
  t.after(() => rmSync(emptyApi, { recursive: true, force: true }))
  assert.throws(() => buildComponentRunnerPlan(['finance'], {}, emptyApi), /resolved to 0 test files/)
})
