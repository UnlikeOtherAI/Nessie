import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix, relative, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  DB_WORKER_TRIGGER_PATHS,
  GLOBAL_WORKER_TRIGGER_PATHS,
  WORKER_COMPONENTS,
  WORKER_COMPONENT_IDS,
  WORKER_DB_COMPONENT_IDS,
  WORKER_UNIT_COMPONENT_IDS,
  classifyWorkerTestFile,
  listWorkerComponentTestFiles,
  normalizeWorkerTestPath,
  resolveAffectedWorkerComponents,
  verifyWorkerComponentsPartition,
  walkWorkerTestFiles,
} from './worker-components.mjs'
import { buildWorkerComponentRunnerPlan } from '../worker/scripts/run-worker-component.mjs'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const workerDir = resolve(repoRoot, 'worker')
const registryCli = resolve(repoRoot, 'scripts/worker-components.mjs')
const runnerCli = resolve(repoRoot, 'worker/scripts/run-worker-component.mjs')
const SKIP_WALK_DIRS = new Set(['node_modules', 'dist', '.artifacts', '.turbo'])

function walkDir(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_WALK_DIRS.has(entry.name)) continue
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

function stripComments(source) {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')
}

function collectWorkerImports(filePath, workerFileSet) {
  const txt = stripComments(readFileSync(resolve(repoRoot, filePath), 'utf8'))
  const imports = []
  const re = /(?:import|export)\s+(?:(?!type\s)[\s\S]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g
  let match
  while ((match = re.exec(txt)) !== null) {
    if (/^(?:import|export)\s+type\b/.test(match[0])) continue
    const spec = match[1] || match[2]
    if (!spec || !spec.startsWith('.')) continue
    const target = posix.normalize(posix.join(posix.dirname(filePath), spec))
    for (const candidate of [
      target,
      target.replace(/\.js$/, '.ts'),
      target.replace(/\.mjs$/, '.mts'),
      `${target}.ts`,
      `${target}/index.ts`,
    ]) {
      if (workerFileSet.has(candidate)) {
        imports.push(candidate)
        break
      }
    }
  }
  return imports
}

test('exactly 8 unique worker components partition 100% of worker test files disjointly and non-empty', () => {
  assert.equal(WORKER_COMPONENTS.length, 8)
  assert.equal(new Set(WORKER_COMPONENT_IDS).size, 8)
  assert.deepEqual(WORKER_UNIT_COMPONENT_IDS, ['unit-runtime', 'unit-tools'])
  assert.deepEqual(WORKER_DB_COMPONENT_IDS, [
    'db-orchestration',
    'db-comms',
    'db-knowledge',
    'db-boards',
    'db-workflows',
    'db-sessions',
  ])

  for (const component of WORKER_COMPONENTS) {
    if (component.id.startsWith('unit-')) {
      assert.equal(component.requiresDb, false)
      assert.equal(component.concurrency, 4)
      assert.equal(component.timeoutMs, null)
    } else {
      assert.equal(component.requiresDb, true)
      assert.equal(component.concurrency, 1)
      assert.equal(component.timeout, 180_000)
      assert.equal(component.timeoutMs, 180_000)
    }
  }

  const diskFiles = walkWorkerTestFiles(workerDir)
  assert.ok(diskFiles.length >= 890, `expected >= 890 worker test files, found ${diskFiles.length}`)

  const seen = new Set()
  let sum = 0
  for (const component of WORKER_COMPONENTS) {
    const files = listWorkerComponentTestFiles(component.id, workerDir)
    if (component.requiresDb) {
      assert.ok(files.length >= 35 && files.length <= 120, `DB component ${component.id} (${files.length}) in 35..120`)
    } else {
      assert.ok(
        files.length >= 150 && files.length <= 350,
        `unit component ${component.id} (${files.length}) in 150..350`,
      )
    }
    sum += files.length
    for (const file of files) {
      assert.equal(seen.has(file), false, `duplicate assignment for ${file}`)
      seen.add(file)
      assert.equal(classifyWorkerTestFile(file), component.id)
      assert.equal(classifyWorkerTestFile(`worker/${file}`), component.id)
      assert.equal(classifyWorkerTestFile(file.replaceAll('/', '\\')), component.id)
    }
  }

  assert.equal(sum, diskFiles.length)
  assert.deepEqual([...seen].sort(), diskFiles)
  assert.equal(normalizeWorkerTestPath('.\\worker\\src\\run\\tools.test.ts'), 'src/run/tools.test.ts')

  const summary = verifyWorkerComponentsPartition(workerDir)
  assert.equal(summary.skipped, false)
  assert.equal(summary.totalTests, diskFiles.length)

  assert.throws(() => classifyWorkerTestFile('test/definitely-unknown-prefix-xyz.test.ts'), /did not match/)
  assert.throws(() => classifyWorkerTestFile('src/run/definitely-unknown-xyz.test.ts'), /did not match/)
  assert.throws(() => classifyWorkerTestFile('src/run/pa-tools/unmapped-tool-db.test.ts'), /did not match/)
  assert.throws(() => classifyWorkerTestFile('src/index.ts'), /Expected a worker test path/)
})

test('pure unit components contain zero Postgres or DATABASE_URL deps and DB tests outside test/db are caught', () => {
  const allWorkerCode = walkDir(workerDir).filter(file => /\.(?:ts|mts|mjs|js)$/.test(file))
  const workerFileSet = new Set(allWorkerCode)
  const dbSignals = [
    { name: 'DATABASE_URL', re: /\bDATABASE_URL\b/ },
    { name: 'new PrismaClient', re: /\bnew\s+PrismaClient\b/ },
    { name: 'getPrismaClient', re: /\bgetPrismaClient\s*\(/ },
    { name: 'runDatabaseTest', re: /\brunDatabaseTest\b/ },
    { name: '-db/-postgres suffix', re: /-(?:db|postgres)\.test\.ts$/ },
  ]

  for (const unitId of WORKER_UNIT_COMPONENT_IDS) {
    const unitFiles = listWorkerComponentTestFiles(unitId, workerDir)
    for (const rel of unitFiles) {
      assert.equal(rel.startsWith('test/db/'), false, `${rel} under test/db/ must never be in ${unitId}`)
      const repoPath = `worker/${rel}`
      const seen = new Set([repoPath])
      const queue = [repoPath]
      while (queue.length > 0) {
        const current = queue.shift()
        const body = stripComments(readFileSync(resolve(repoRoot, current), 'utf8'))
        for (const signal of dbSignals) {
          const hit = signal.name === '-db/-postgres suffix' ? signal.re.test(current) : signal.re.test(body)
          assert.equal(hit, false, `${repoPath} (via ${current}) matched DB signal ${signal.name} in ${unitId}`)
        }
        for (const dep of collectWorkerImports(current, workerFileSet)) {
          const isLocalFixture = dep.startsWith('worker/test/')
            || /(?:\.fixture|-fixture|\.test-support)\.ts$/.test(dep)
          if (!seen.has(dep) && isLocalFixture) {
            seen.add(dep)
            queue.push(dep)
          }
        }
      }
    }
  }

  const nonTestDbDirExamples = [
    ['src/control/catalog-content-review.test.ts', 'db-knowledge'],
    ['src/run/generic-worker-persistence.test.ts', 'db-orchestration'],
    ['src/run/pa-tools/knowledge-folder.test.ts', 'db-knowledge'],
    ['src/run/pa-tools/todos.test.ts', 'db-workflows'],
    ['src/task-sets/processor.test.ts', 'db-workflows'],
    ['test/account-connections.test.ts', 'db-sessions'],
    ['test/agent-config-tools.test.ts', 'db-orchestration'],
    ['test/agent-protected-access-tools.test.ts', 'db-sessions'],
    ['test/agent-store-prepare.test.ts', 'db-orchestration'],
    ['test/board-source-attempt-state-db.test.ts', 'db-boards'],
    ['test/comms-contact-judge.test.ts', 'db-comms'],
    ['test/continuation-source-authority.test.ts', 'db-orchestration'],
    ['test/executor-command-cancellation.test.ts', 'db-sessions'],
    ['test/helper-list-tools-db.test.ts', 'db-boards'],
    ['test/kelpie-image-resume-db.test.ts', 'db-sessions'],
    ['test/knowledge-transfer.test.ts', 'db-knowledge'],
    ['test/team-week-tool-db.test.ts', 'db-boards'],
    ['test/workflow-agent-task-target.test.ts', 'db-workflows'],
    ['test/xero-first-party-recovery.test.ts', 'db-sessions'],
  ]
  for (const [rel, expectedComponent] of nonTestDbDirExamples) {
    assert.equal(classifyWorkerTestFile(rel), expectedComponent, rel)
    assert.equal(WORKER_DB_COMPONENT_IDS.includes(expectedComponent), true, rel)
  }
})

test('registry CLI --check passes, skips gracefully without worker/test, and fails on unmapped tests', t => {
  const realCheck = spawnSync(process.execPath, [registryCli, '--check'], { cwd: repoRoot, encoding: 'utf8' })
  assert.equal(realCheck.status, 0, realCheck.stderr)
  assert.match(realCheck.stdout, /verified \d+ test file\(s\) across 8 components/)

  const partialContext = mkdtempSync(join(tmpdir(), 'worker-comp-partial-'))
  t.after(() => rmSync(partialContext, { recursive: true, force: true }))
  writeFileSync(join(partialContext, 'package.json'), '{"name":"@nessie/worker"}\n')
  mkdirSync(join(partialContext, 'src'), { recursive: true })
  const skipped = spawnSync(process.execPath, [registryCli, '--check', '--worker-dir', partialContext], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
  assert.equal(skipped.status, 0, skipped.stderr)
  assert.match(skipped.stdout, /skipping partition check/)

  const unmappedDir = mkdtempSync(join(tmpdir(), 'worker-comp-unmapped-'))
  t.after(() => rmSync(unmappedDir, { recursive: true, force: true }))
  mkdirSync(join(unmappedDir, 'test'), { recursive: true })
  writeFileSync(join(unmappedDir, 'test/unmapped-mystery-domain.test.ts'), 'export {}\n')
  const failed = spawnSync(process.execPath, [registryCli, '--check', '--worker-dir', unmappedDir], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
  assert.equal(failed.status, 1)
  assert.match(failed.stderr, /did not match any component/)
})

test('resolveAffectedWorkerComponents targets domains, prisma, fixtures, and covers worker sources and imports', () => {
  assert.deepEqual(resolveAffectedWorkerComponents([]), [])
  assert.deepEqual(
    resolveAffectedWorkerComponents(['admin/src/pages/ChannelsPage.tsx', 'docs/navigation/overview.md']),
    [],
  )

  const singleTestCases = [
    ['worker/src/run/dev-ticket-base-head.ts', ['unit-runtime', 'unit-tools', 'db-sessions']],
    ['worker/src/run/dev-ticket-pr-read.ts', ['unit-runtime', 'unit-tools', 'db-sessions']],
    ['worker/src/run/execute/prompt.test.ts', ['unit-runtime']],
    ['worker/src/run/pa-tools/mail-presentation.test.ts', ['unit-tools']],
    ['worker/test/db/run-pause.test.ts', ['db-orchestration']],
    ['worker/test/db/clients-email.test.ts', ['db-comms']],
    ['worker/test/db/knowledge-diff.test.ts', ['db-knowledge']],
    ['worker/test/db/board-issue-triage.test.ts', ['db-boards']],
    ['worker/test/db/workflow-overlap.test.ts', ['db-workflows']],
    ['worker/test/db/executor-coding-session-tools.test.ts', ['db-sessions']],
  ]
  for (const [file, expected] of singleTestCases) {
    assert.deepEqual(resolveAffectedWorkerComponents([file]), expected, file)
  }

  assert.deepEqual(
    resolveAffectedWorkerComponents(['worker/src/run/pa-tools/mail-presentation.ts']),
    ['unit-tools', 'db-comms'],
  )
  assert.deepEqual(resolveAffectedWorkerComponents(['worker/src/evaluation/tool-groups/scoring.ts']), ['unit-tools'])
  assert.deepEqual(
    resolveAffectedWorkerComponents(['worker/src/documents/office-reader.ts']),
    ['unit-tools', 'db-knowledge'],
  )
  assert.deepEqual(
    resolveAffectedWorkerComponents(['worker/src/control/newsletter/send-batch.ts']),
    ['unit-runtime', 'db-comms'],
  )
  assert.deepEqual(
    resolveAffectedWorkerComponents(['worker/src/control/board-source-attempt-state.ts']),
    ['unit-runtime', 'db-boards'],
  )
  assert.deepEqual(
    resolveAffectedWorkerComponents(['worker/src/control/workflows.ts']),
    ['unit-runtime', 'db-workflows'],
  )
  assert.deepEqual(
    resolveAffectedWorkerComponents(['worker/src/run/browser-cloud/browser-tools.ts']),
    ['unit-tools', 'db-sessions'],
  )

  // api/prisma/** triggers all 6 DB components without unnecessarily running pure unit suites.
  assert.deepEqual(resolveAffectedWorkerComponents(['api/prisma/schema.prisma']), WORKER_DB_COMPONENT_IDS)
  const msgEmbeddingSql = 'api/prisma/historical-test-fixtures/20260911110002_message_embedding_projection/migration.sql'
  assert.deepEqual(
    resolveAffectedWorkerComponents([msgEmbeddingSql]),
    ['unit-runtime', ...WORKER_DB_COMPONENT_IDS],
  )

  // External cross-repo triggers and docs fixtures consumed by worker tests.
  assert.deepEqual(resolveAffectedWorkerComponents(['executor/src/mcp-dispatch.ts']), ['unit-tools', 'db-sessions'])
  assert.deepEqual(resolveAffectedWorkerComponents(['admin/e2e/secure-entry/chrome.mjs']), ['db-sessions'])
  assert.deepEqual(resolveAffectedWorkerComponents(['api/src/services/workflow-run-controls.ts']), ['db-workflows'])
  assert.deepEqual(resolveAffectedWorkerComponents(['api/src/services/agent-mail-folders.ts']), ['db-comms'])
  assert.deepEqual(resolveAffectedWorkerComponents(['admin/src/i18n/locales/en-GB/channels.json']), ['unit-runtime'])
  assert.deepEqual(
    resolveAffectedWorkerComponents(['docs/plans/2026-11-17-supported-apps/services.json']),
    ['unit-tools'],
  )

  const globalInputs = [
    'worker/src/index.ts',
    'worker/src/queue.ts',
    'worker/src/run/execute.ts',
    'worker/src/run/tools.ts',
    'worker/package.json',
    'worker/tsconfig.typecheck.json',
    'packages/schemas/src/index.ts',
    'scripts/worker-components.mjs',
    'package.json',
    'turbo.json',
    'pnpm-lock.yaml',
  ]
  for (const input of globalInputs) {
    assert.deepEqual(resolveAffectedWorkerComponents([input]), WORKER_COMPONENT_IDS, input)
  }

  // Every existing non-test file under worker/src/** and worker/test/** has an explicit rule (no silent fallthrough).
  for (const root of [resolve(workerDir, 'src'), resolve(workerDir, 'test')]) {
    for (const file of walkDir(root)) {
      if (file.endsWith('.test.ts')) continue
      const affected = resolveAffectedWorkerComponents([file])
      assert.ok(affected.length >= 1, `${file} must affect >= 1 component`)
      const matchedExplicitly = GLOBAL_WORKER_TRIGGER_PATHS.some(pattern => matchesPattern(file, pattern))
        || DB_WORKER_TRIGGER_PATHS.some(pattern => matchesPattern(file, pattern))
        || WORKER_COMPONENTS.some(component =>
          component.ownedPaths.some(pattern => matchesPattern(file, pattern))
          || component.sharedTriggerPaths.some(pattern => matchesPattern(file, pattern))
          || component.docsFixtures.some(pattern => matchesPattern(file, pattern)))
      assert.equal(matchedExplicitly, true, `${file} fell through without explicit rule`)
    }
  }

  // Every local worker/ module or fixture imported by a test triggers at least that test's component.
  const allWorkerCode = walkDir(workerDir).filter(file => /\.(?:ts|mts|mjs|js)$/.test(file))
  const workerFileSet = new Set(allWorkerCode)
  for (const relTest of walkWorkerTestFiles(workerDir)) {
    const owner = classifyWorkerTestFile(relTest)
    const testPath = `worker/${relTest}`
    const seen = new Set([testPath])
    const queue = [testPath]
    while (queue.length > 0) {
      const current = queue.shift()
      for (const imp of collectWorkerImports(current, workerFileSet)) {
        if (!imp.endsWith('.test.ts')) {
          const affected = resolveAffectedWorkerComponents([imp])
          assert.ok(
            affected.includes(owner),
            `${imp} (imported by ${testPath} in ${owner}) did not trigger ${owner}: got [${affected.join(', ')}]`,
          )
        }
        const isLocalFixture = imp.startsWith('worker/test/')
          || /(?:\.fixture|-fixture|\.test-support)\.ts$/.test(imp)
        if (!seen.has(imp) && isLocalFixture) {
          seen.add(imp)
          queue.push(imp)
        }
      }
    }
  }
})

test('run-worker-component.mjs supports --dry-run, --list, sharding, safe argv lengths, and rejects bad inputs', t => {
  let totalPlanned = 0
  for (const component of WORKER_COMPONENTS) {
    const plan = buildWorkerComponentRunnerPlan([component.id, '--dry-run'], {}, workerDir)
    assert.equal(plan.componentId, component.id)
    assert.equal(plan.requiresDb, component.requiresDb)
    assert.equal(plan.concurrency, component.concurrency)
    assert.equal(plan.timeoutMs, component.timeoutMs)
    assert.ok(plan.testCount > 0)
    assert.ok(
      plan.commandLineLength < 20_480,
      `component ${component.id} commandLineLength (${plan.commandLineLength}) must stay under 20 KB`,
    )
    const expectedPrefix = component.timeoutMs
      ? [
          '--test',
          `--test-concurrency=${component.concurrency}`,
          `--test-timeout=${component.timeoutMs}`,
          '--import',
          'tsx',
        ]
      : ['--test', `--test-concurrency=${component.concurrency}`, '--import', 'tsx']
    assert.deepEqual(plan.args.slice(0, expectedPrefix.length), expectedPrefix)
    totalPlanned += plan.testCount

    const dryCli = spawnSync(process.execPath, [runnerCli, component.id, '--dry-run'], {
      cwd: workerDir,
      encoding: 'utf8',
    })
    assert.equal(dryCli.status, 0, dryCli.stderr)
    const parsed = JSON.parse(dryCli.stdout)
    assert.equal(parsed.componentId, component.id)
    assert.equal(parsed.testCount, plan.testCount)

    const listCli = spawnSync(process.execPath, [runnerCli, component.id, '--list'], {
      cwd: workerDir,
      encoding: 'utf8',
    })
    assert.equal(listCli.status, 0, listCli.stderr)
    const listed = listCli.stdout.trim().split(/\r?\n/).filter(Boolean)
    assert.deepEqual(listed, plan.testFiles)
  }
  assert.equal(totalPlanned, walkWorkerTestFiles(workerDir).length)

  const shardedUnit = buildWorkerComponentRunnerPlan(['unit-runtime', '--shard=2/5', '--dry-run'], {}, workerDir)
  assert.equal(shardedUnit.shard, '2/5')
  assert.deepEqual(
    shardedUnit.args.slice(0, 5),
    ['--test', '--test-concurrency=4', '--import', 'tsx', '--test-shard=2/5'],
  )

  const envShardedDb = buildWorkerComponentRunnerPlan(['db-comms', '--dry-run'], { TEST_SHARD: '1/3' }, workerDir)
  assert.equal(envShardedDb.shard, '1/3')
  assert.deepEqual(envShardedDb.args.slice(0, 6), [
    '--test',
    '--test-concurrency=1',
    '--test-timeout=180000',
    '--import',
    'tsx',
    '--test-shard=1/3',
  ])

  const invalidArgsList = [
    ['unknown-comp'],
    [],
    ['unit-tools', '--shard=0/2'],
    ['db-boards', '--shard=4/3'],
    ['db-sessions', '--nope'],
  ]
  for (const badArgs of invalidArgsList) {
    const bad = spawnSync(process.execPath, [runnerCli, ...badArgs], { cwd: workerDir, encoding: 'utf8' })
    assert.notEqual(bad.status, 0, `expected failure for ${badArgs.join(' ')}`)
  }

  const emptyWorker = mkdtempSync(join(tmpdir(), 'worker-runner-empty-'))
  t.after(() => rmSync(emptyWorker, { recursive: true, force: true }))
  assert.throws(() => buildWorkerComponentRunnerPlan(['unit-runtime'], {}, emptyWorker), /resolved to 0 test files/)
})

test('worker typecheck configuration enables worktree-portable relative tsbuildinfo', () => {
  const workerTypecheck = JSON.parse(readFileSync(join(workerDir, 'tsconfig.typecheck.json'), 'utf8'))
  assert.equal(workerTypecheck.compilerOptions?.incremental, true)
  assert.equal(workerTypecheck.compilerOptions?.tsBuildInfoFile, './.artifacts/typecheck.tsbuildinfo')
  assert.equal(existsSync(join(workerDir, 'tsconfig.workspace-declarations.json')), true)
})
