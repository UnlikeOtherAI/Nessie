import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, posix, relative, resolve } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  ADMIN_COMPONENTS,
  ADMIN_COMPONENT_IDS,
  GLOBAL_ADMIN_TRIGGER_PATHS,
  classifyAdminUnitTestFile,
  listAdminComponentTestFiles,
  resolveAffectedAdminComponents,
  verifyAdminComponentsPartition,
  walkAdminUnitTestFiles,
} from './admin-components.mjs'

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const adminDir = resolve(repoRoot, 'admin')
const registryCli = resolve(repoRoot, 'scripts/admin-components.mjs')
const runnerCli = resolve(repoRoot, 'admin/scripts/run-tests.mjs')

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
  if (pattern.includes('*')) {
    return posix.matchesGlob(filePath, pattern.endsWith('/') ? `${pattern}**` : pattern)
  }
  if (pattern.endsWith('/')) return filePath === pattern.slice(0, -1) || filePath.startsWith(pattern)
  return filePath === pattern
}

test('exactly 6 unique admin components partition 100% of non-UI admin unit tests disjointly and non-empty', () => {
  assert.equal(ADMIN_COMPONENTS.length, 6)
  assert.deepEqual(ADMIN_COMPONENT_IDS, [
    'shell-nav',
    'conversations-agents',
    'finance-clients',
    'knowledge-projects',
    'settings-ops',
    'platform-i18n',
  ])

  const diskUnitFiles = walkAdminUnitTestFiles(adminDir)
  assert.ok(diskUnitFiles.length >= 580, `expected >= 580 admin unit test files, found ${diskUnitFiles.length}`)
  assert.equal(diskUnitFiles.includes('test/finance-drafts-ui.test.tsx'), false)

  const seen = new Set()
  let sum = 0
  for (const component of ADMIN_COMPONENTS) {
    const files = listAdminComponentTestFiles(component.id, adminDir)
    assert.ok(
      files.length >= 50 && files.length <= 160,
      `component ${component.id} (${files.length}) should sit in 50..160`,
    )
    sum += files.length
    for (const file of files) {
      assert.equal(seen.has(file), false, `duplicate assignment for ${file}`)
      seen.add(file)
      assert.equal(classifyAdminUnitTestFile(file), component.id)
      assert.equal(classifyAdminUnitTestFile(`admin/${file}`), component.id)
      assert.equal(classifyAdminUnitTestFile(file.replaceAll('/', '\\')), component.id)
    }
  }

  assert.equal(sum, diskUnitFiles.length)
  assert.deepEqual([...seen].sort(), diskUnitFiles)

  const summary = verifyAdminComponentsPartition(adminDir)
  assert.equal(summary.skipped, false)
  assert.equal(summary.totalTests, diskUnitFiles.length)

  assert.throws(() => classifyAdminUnitTestFile('test/definitely-unknown-prefix-xyz.test.ts'), /did not match/)
  assert.throws(() => classifyAdminUnitTestFile('src/pages/ChannelsPage.tsx'), /Expected an admin test path/)
})

test('registry CLI --check passes on real repo, skips gracefully without admin/test, and fails on unmapped tests', t => {
  const realCheck = spawnSync(process.execPath, [registryCli, '--check'], { cwd: repoRoot, encoding: 'utf8' })
  assert.equal(realCheck.status, 0, realCheck.stderr)
  assert.match(realCheck.stdout, /verified \d+ unit test file\(s\) across 6 components/)

  const partialContext = mkdtempSync(join(tmpdir(), 'admin-comp-partial-'))
  t.after(() => rmSync(partialContext, { recursive: true, force: true }))
  writeFileSync(join(partialContext, 'package.json'), '{"name":"@nessie/admin"}\n')
  const skipped = spawnSync(process.execPath, [registryCli, '--check', '--admin-dir', partialContext], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
  assert.equal(skipped.status, 0, skipped.stderr)
  assert.match(skipped.stdout, /skipping partition check/)

  const uiIgnoredDir = mkdtempSync(join(tmpdir(), 'admin-comp-ui-skip-'))
  t.after(() => rmSync(uiIgnoredDir, { recursive: true, force: true }))
  mkdirSync(join(uiIgnoredDir, 'test'), { recursive: true })
  writeFileSync(join(uiIgnoredDir, 'test/unmapped-ui-only.test.tsx'), "import { JSDOM } from 'jsdom'\nvoid JSDOM\n")
  assert.deepEqual(walkAdminUnitTestFiles(uiIgnoredDir), [])

  const unmappedDir = mkdtempSync(join(tmpdir(), 'admin-comp-unmapped-'))
  t.after(() => rmSync(unmappedDir, { recursive: true, force: true }))
  mkdirSync(join(unmappedDir, 'test'), { recursive: true })
  writeFileSync(join(unmappedDir, 'test/unmapped-mystery-domain.test.ts'), 'export {}\n')
  const failed = spawnSync(process.execPath, [registryCli, '--check', '--admin-dir', unmappedDir], {
    cwd: repoRoot,
    encoding: 'utf8',
  })
  assert.equal(failed.status, 1)
  assert.match(failed.stderr, /did not match any component/)
})

test('resolveAffectedAdminComponents handles single domains, reverse-import coupling, E2E/UI skips, and global fallback', t => {
  assert.deepEqual(resolveAffectedAdminComponents([]), [])
  assert.deepEqual(resolveAffectedAdminComponents(['admin/e2e/navigation/run.mjs']), [])
  assert.deepEqual(resolveAffectedAdminComponents(['admin/test/finance-drafts-ui.test.tsx']), [])
  assert.deepEqual(resolveAffectedAdminComponents(['api/src/routes/finance.ts', 'docs/navigation/overview.md']), [])

  // Shell navigation tests also import the facades and helpers used by the sidebars.
  const componentCases = [
    ['admin/test/navigation-controller.test.ts', ['shell-nav']],
    ['admin/src/lib/dictation-text.ts', ['shell-nav', 'conversations-agents']],
    ['admin/test/agent-scope.test.ts', ['conversations-agents']],
    ['admin/src/components/features/channels/feed-streams.ts', ['shell-nav', 'conversations-agents']],
    ['admin/test/feed-streams.test.ts', ['conversations-agents']],
    ['admin/test/finance-cash-submit.test.ts', ['finance-clients']],
    ['admin/src/facades/tables/keys.ts', ['shell-nav', 'knowledge-projects']],
    ['admin/test/board-contract.test.ts', ['knowledge-projects']],
    ['admin/src/facades/secrets/keys.ts', ['shell-nav', 'settings-ops']],
    ['admin/test/executor-status.test.ts', ['settings-ops']],
    ['admin/src/components/shared/catalogue/highlight.ts', ['platform-i18n']],
    ['admin/scripts/check-bundle-budget.mjs', ['platform-i18n']],
    ['admin/test/localization-catalogs.test.ts', ['platform-i18n']],
  ]

  for (const [file, expected] of componentCases) {
    assert.deepEqual(resolveAffectedAdminComponents([file]), expected, file)
  }

  // FinanceSidebarContent also reads the cash API in the admin shell.
  assert.deepEqual(resolveAffectedAdminComponents(['admin/src/facades/finance-cash/api.ts']),
    ['shell-nav', 'finance-clients'])

  // The workflow designer access test also imports the phone navigation labels.
  assert.deepEqual(resolveAffectedAdminComponents(['admin/src/navigation/route-back-labels.ts']),
    ['shell-nav', 'conversations-agents'])

  // Shared utilities imported across all 6 domains reach all affected components via reverse-imports.
  assert.deepEqual(resolveAffectedAdminComponents(['admin/src/lib/blob-cache.ts']), ADMIN_COMPONENT_IDS)

  // External repo files read by admin unit tests trigger the owning component(s).
  assert.equal(resolveAffectedAdminComponents(['infrastructure/docker/admin-nginx.conf']).includes('shell-nav'), true)
  assert.equal(resolveAffectedAdminComponents(['native/dictation/contract.ts']).includes('conversations-agents'), true)
  assert.equal(resolveAffectedAdminComponents(['api/src/services/actor-context-switch.ts']).includes('shell-nav'), true)

  // Reverse-import cross-component coupling in an isolated workspace.
  const coupledRoot = mkdtempSync(join(tmpdir(), 'admin-comp-coupled-'))
  t.after(() => rmSync(coupledRoot, { recursive: true, force: true }))
  const coupledAdmin = join(coupledRoot, 'admin')
  mkdirSync(join(coupledAdmin, 'src/facades/finance-cash'), { recursive: true })
  mkdirSync(join(coupledAdmin, 'test'), { recursive: true })
  writeFileSync(join(coupledAdmin, 'src/facades/finance-cash/helper.ts'), 'export const cashHelper = 1\n')
  writeFileSync(
    join(coupledAdmin, 'test/agent-uses-cash.test.ts'),
    "import { cashHelper } from '../src/facades/finance-cash/helper'\nvoid cashHelper\n",
  )
  assert.deepEqual(
    resolveAffectedAdminComponents(['admin/src/facades/finance-cash/helper.ts'], { adminDir: coupledAdmin }),
    ['conversations-agents', 'finance-clients'],
  )

  // Global triggers fall back to all 6 components.
  const globalInputs = [
    'admin/src/i18n/i18n.ts',
    'admin/test/support/catalogs.ts',
    'admin/package.json',
    'admin/tsconfig.json',
    'admin/vite.config.ts',
    'admin/scripts/run-tests.mjs',
    'packages/schemas/src/index.ts',
    'api/prisma/schema.prisma',
    'scripts/admin-components.mjs',
    'package.json',
    'turbo.json',
    'pnpm-lock.yaml',
  ]
  for (const input of globalInputs) {
    assert.deepEqual(resolveAffectedAdminComponents([input]), ADMIN_COMPONENT_IDS, input)
  }

  // Every existing file under admin/src/** is explicitly covered without falling through silently.
  for (const file of walkDir(resolve(adminDir, 'src'))) {
    const affected = resolveAffectedAdminComponents([file])
    assert.ok(affected.length >= 1, `${file} must affect >= 1 component`)
    const matchedExplicitly = GLOBAL_ADMIN_TRIGGER_PATHS.some(pattern => matchesPattern(file, pattern))
      || ADMIN_COMPONENTS.some(c =>
        c.ownedPaths.some(p => matchesPattern(file, p))
        || c.sharedTriggerPaths.some(p => matchesPattern(file, p)))
    assert.equal(matchedExplicitly, true, `${file} fell through without explicit rule`)
  }
})

test('run-tests.mjs unit --component <id> --list covers the exact disjoint partition across all 6 components', () => {
  const union = new Set()
  for (const id of ADMIN_COMPONENT_IDS) {
    const listed = spawnSync(
      process.execPath,
      [runnerCli, 'unit', '--component', id, '--list'],
      { cwd: repoRoot, encoding: 'utf8', timeout: 60_000 },
    )
    assert.equal(listed.status, 0, listed.stderr)
    const files = listed.stdout.trim().split(/\r?\n/).filter(Boolean)
    assert.deepEqual(files, listAdminComponentTestFiles(id, adminDir), id)
    for (const file of files) {
      assert.equal(union.has(file), false, `duplicate component test ${file}`)
      union.add(file)
    }
  }
  assert.deepEqual([...union].sort(), walkAdminUnitTestFiles(adminDir))
})
