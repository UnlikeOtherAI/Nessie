import assert from 'node:assert/strict'
import { execFile, execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import test from 'node:test'

const execFileAsync = promisify(execFile)
import { ADMIN_COMPONENT_IDS } from './admin-components.mjs'
import { WORKER_COMPONENT_IDS, WORKER_DB_COMPONENT_IDS } from './worker-components.mjs'

test('branch CLI checks the task diff rather than unrelated main changes', () => {
  const root = mkdtempSync(join(tmpdir(), 'nessie-task-scope-'))
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  try {
    git('init', '-q', '-b', 'main')
    git('config', 'user.email', 'ci-scope@example.invalid')
    git('config', 'user.name', 'CI scope fixture')
    writeFileSync(join(root, 'README.md'), 'baseline')
    mkdirSync(join(root, 'admin'))
    writeFileSync(join(root, 'admin', 'package.json'), '{"name":"@nessie/admin"}')
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - "admin"\n  - "packages/*"\n')
    git('add', '.'); git('commit', '-qm', 'baseline')
    git('switch', '-qc', 'task')
    writeFileSync(join(root, 'turbo.json'), '{"tasks":{"test:focused":{}}}')
    git('add', '.'); git('commit', '-qm', 'focused test configuration')
    git('switch', '-q', 'main')
    mkdirSync(join(root, 'desktop'))
    writeFileSync(join(root, 'desktop', 'unrelated.rs'), '// another task')
    git('add', '.'); git('commit', '-qm', 'unrelated desktop work')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    git('switch', '-q', 'task')
    const outputs = join(root, 'outputs')
    const environment = join(root, 'environment')
    const script = fileURLToPath(new URL('./ci-scope.mjs', import.meta.url))
    const env = { ...process.env, GITHUB_REF: 'refs/heads/task', GITHUB_EVENT_NAME: 'push',
      CI_SCOPE_BASE: 'origin/main', GITHUB_BASE_REF: '', CI_TEST_GROUP: 'worker-unit',
      GITHUB_OUTPUT: outputs, GITHUB_ENV: environment }
    execFileSync(process.execPath, [script], { cwd: root, env, stdio: 'pipe' })
    const values = Object.fromEntries(readFileSync(outputs, 'utf8').trim().split('\n')
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    assert.equal(values.full, '')
    assert.equal(values.test_leg, '')
    assert.equal(values.affected_worker_components, '[]')
    assert.equal(values.affected_admin_components, '[]')
    assert.equal(values.turbo_scope, '--filter=!*')
    assert.equal(values.desktop, '')
    assert.equal(values.windows_native, '')
    assert.ok(values.base)
    assert.equal(readFileSync(environment, 'utf8'), `TURBO_SCM_BASE=${values.base}\n`)
    mkdirSync(join(root, 'admin', 'src'), { recursive: true })
    writeFileSync(join(root, 'admin', 'src', 'changed.ts'), 'export const changed = true')
    mkdirSync(join(root, 'packages', 'runtime'), { recursive: true })
    writeFileSync(join(root, 'packages', 'runtime', 'turbo.json'), '{"tasks":{"build":{}}}')
    git('add', 'admin', 'packages'); git('commit', '-qm', 'admin source and package config')
    writeFileSync(outputs, '')
    execFileSync(process.execPath, [script], { cwd: root, env, stdio: 'pipe' })
    const mixed = readFileSync(outputs, 'utf8')
    assert.match(mixed, /turbo_scope=--filter=\.\.\.@nessie\/admin\n/)
    for (const key of ['full', 'test_api', 'test_worker', 'test_worker_unit',
      'test_other', 'test_executors', 'desktop', 'windows_native']) {
      assert.match(mixed, new RegExp(`(?:^|\\n)${key}=\\n`))
    }
    assert.match(mixed, /test_admin_unit=1\n/)
    assert.match(mixed, /image_admin=1\n/)
    assert.deepEqual(
      JSON.parse(Object.fromEntries(mixed.trim().split('\n')
        .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)])).affected_admin_components),
      ADMIN_COMPONENT_IDS,
    )
    writeFileSync(outputs, '')
    execFileSync(process.execPath, [script], {
      cwd: root, env: { ...env, CI_TEST_GROUP: 'admin-unit' }, stdio: 'pipe',
    })
    assert.match(readFileSync(outputs, 'utf8'), /test_leg=1\n/)
    writeFileSync(outputs, '')
    execFileSync(process.execPath, [script], {
      cwd: root, env: { ...env, CI_TEST_GROUP: 'other' }, stdio: 'pipe',
    })
    assert.match(readFileSync(outputs, 'utf8'), /test_leg=\n/)

    mkdirSync(join(root, 'api', 'prisma'), { recursive: true })
    writeFileSync(join(root, 'api', 'prisma', 'schema.prisma'), '// changed schema')
    git('add', 'api'); git('commit', '-qm', 'shared database input')
    writeFileSync(outputs, '')
    execFileSync(process.execPath, [script], { cwd: root, env, stdio: 'pipe' })
    const schema = readFileSync(outputs, 'utf8')
    assert.match(schema, /turbo_scope=--filter=\*\n/)
    for (const key of ['test_api', 'test_admin_unit', 'test_other', 'upgrade']) {
      assert.match(schema, new RegExp(`(?:^|\\n)${key}=1\\n`))
    }
    assert.match(schema, /(?:^|\n)test_worker=\n/)
    assert.match(schema, /(?:^|\n)test_worker_unit=\n/)
    assert.match(schema, /(?:^|\n)test_leg=\n/)
    const schemaDb = Object.fromEntries(readFileSync(outputs, 'utf8').trim().split('\n')
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    assert.deepEqual(JSON.parse(schemaDb.affected_worker_components), WORKER_DB_COMPONENT_IDS)

    // Single-domain API route selects only that component and skips upgrade/admin_e2e.
    git('switch', '-q', 'main')
    mkdirSync(join(root, 'api', 'src', 'routes'), { recursive: true })
    writeFileSync(join(root, 'api', 'package.json'), '{"name":"@nessie/api"}')
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - "admin"\n  - "api"\n  - "packages/*"\n')
    writeFileSync(join(root, 'api', 'src', 'routes', 'finance.ts'), 'export const finance = 1')
    git('add', 'api', 'pnpm-workspace.yaml'); git('commit', '-qm', 'baseline api package')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    git('switch', '-qc', 'finance-only')
    writeFileSync(join(root, 'api', 'src', 'routes', 'finance.ts'), 'export const finance = 2')
    git('add', 'api/src/routes/finance.ts'); git('commit', '-qm', 'single-domain finance change')
    writeFileSync(outputs, '')
    execFileSync(process.execPath, [script], { cwd: root, env, stdio: 'pipe' })
    const financeOut = Object.fromEntries(readFileSync(outputs, 'utf8').trim().split('\n')
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    assert.equal(financeOut.test_api, '1')
    assert.equal(financeOut.affected_api_components, '["finance"]')
    assert.equal(financeOut.upgrade, '')
    assert.equal(financeOut.admin_e2e, '')

    // Fixture-bearing docs trigger code + owning API component instead of skipping.
    git('switch', '-q', 'main'); git('switch', '-qc', 'docs-fixture')
    mkdirSync(join(root, 'docs', 'platform-skills', 'browser'), { recursive: true })
    writeFileSync(join(root, 'docs', 'platform-skills', 'browser', 'SKILL.md'), '# skill')
    git('add', 'docs'); git('commit', '-qm', 'docs fixture skill')
    writeFileSync(outputs, '')
    execFileSync(process.execPath, [script], { cwd: root, env, stdio: 'pipe' })
    const docsFixOut = Object.fromEntries(readFileSync(outputs, 'utf8').trim().split('\n')
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    assert.equal(docsFixOut.code, '1')
    assert.equal(docsFixOut.test_api, '1')
    assert.equal(docsFixOut.affected_api_components, '["agents"]')
    assert.equal(docsFixOut.affected_worker_components, '[]')
    assert.equal(docsFixOut.turbo_scope, '--filter=...@nessie/api')

    // Worker docs fixture triggers code + unit-tools without unrelated API components.
    git('switch', '-q', 'main')
    mkdirSync(join(root, 'worker'), { recursive: true })
    writeFileSync(join(root, 'worker', 'package.json'), '{"name":"@nessie/worker"}')
    writeFileSync(join(root, 'pnpm-workspace.yaml'), 'packages:\n  - "admin"\n  - "api"\n  - "worker"\n  - "packages/*"\n')
    git('add', 'worker', 'pnpm-workspace.yaml'); git('commit', '-qm', 'baseline worker package')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    git('switch', '-qc', 'worker-docs-fixture')
    mkdirSync(join(root, 'docs', 'plans', '2026-11-17-supported-apps'), { recursive: true })
    writeFileSync(join(root, 'docs', 'plans', '2026-11-17-supported-apps', 'services.json'), '[]')
    git('add', 'docs'); git('commit', '-qm', 'worker docs fixture')
    writeFileSync(outputs, '')
    execFileSync(process.execPath, [script], { cwd: root, env, stdio: 'pipe' })
    const workerDocsOut = Object.fromEntries(readFileSync(outputs, 'utf8').trim().split('\n')
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    assert.equal(workerDocsOut.code, '1')
    assert.equal(workerDocsOut.test_worker_unit, '1')
    assert.equal(workerDocsOut.test_api, '')
    assert.equal(workerDocsOut.affected_worker_components, '["unit-tools"]')
    assert.equal(workerDocsOut.turbo_scope, '--filter=...@nessie/worker')

    // Admin E2E path triggers admin_e2e without running API tests or upgrade.
    git('switch', '-q', 'main'); git('switch', '-qc', 'admin-e2e')
    mkdirSync(join(root, 'admin', 'e2e', 'navigation'), { recursive: true })
    writeFileSync(join(root, 'admin', 'e2e', 'navigation', 'run.mjs'), 'console.log(1)')
    git('add', 'admin'); git('commit', '-qm', 'admin e2e change')
    writeFileSync(outputs, '')
    execFileSync(process.execPath, [script], { cwd: root, env, stdio: 'pipe' })
    const e2eOut = Object.fromEntries(readFileSync(outputs, 'utf8').trim().split('\n')
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    assert.equal(e2eOut.admin_e2e, '1')
    assert.equal(e2eOut.test_api, '')
    assert.equal(e2eOut.test_admin_unit, '')
    assert.equal(e2eOut.affected_api_components, '[]')
    assert.equal(e2eOut.affected_admin_components, '[]')
    assert.equal(e2eOut.upgrade, '')

    // workflow_dispatch runs full scope (including all 10 API, 8 worker, 6 admin components & upgrade) with admin_e2e on request.
    writeFileSync(outputs, '')
    execFileSync(process.execPath, [script], {
      cwd: root, env: { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch' }, stdio: 'pipe',
    })
    const dispatchDefault = Object.fromEntries(readFileSync(outputs, 'utf8').trim().split('\n')
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    assert.equal(dispatchDefault.full, '1')
    assert.equal(dispatchDefault.upgrade, '1')
    assert.equal(JSON.parse(dispatchDefault.affected_api_components).length, 10)
    assert.deepEqual(JSON.parse(dispatchDefault.affected_worker_components), WORKER_COMPONENT_IDS)
    assert.deepEqual(JSON.parse(dispatchDefault.affected_admin_components), ADMIN_COMPONENT_IDS)
    assert.equal(dispatchDefault.admin_e2e, '')

    writeFileSync(outputs, '')
    execFileSync(process.execPath, [script], {
      cwd: root, env: { ...env, GITHUB_EVENT_NAME: 'workflow_dispatch', CI_RUN_ADMIN_E2E: 'true' }, stdio: 'pipe',
    })
    const dispatchE2e = Object.fromEntries(readFileSync(outputs, 'utf8').trim().split('\n')
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    assert.equal(dispatchE2e.admin_e2e, '1')
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('main CLI carries unverified changes and the verified SHA through path gates and Turbo',
  { skip: process.platform === 'win32' }, () => {
    const root = mkdtempSync(join(tmpdir(), 'nessie-main-scope-'))
    const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
    try {
      git('init', '-q')
      git('config', 'user.email', 'ci-scope@example.invalid')
      git('config', 'user.name', 'CI scope fixture')
      writeFileSync(join(root, 'README.md'), 'baseline')
      git('add', '.'); git('commit', '-qm', 'verified baseline')
      const base = git('rev-parse', 'HEAD')
      mkdirSync(join(root, 'admin'))
      writeFileSync(join(root, 'admin', 'changed.ts'), 'export const changed = true')
      git('add', '.'); git('commit', '-qm', 'pending admin change')
      writeFileSync(join(root, 'README.md'), 'docs after pending change')
      git('add', '.'); git('commit', '-qm', 'docs change')
      const bin = join(root, 'bin')
      mkdirSync(bin)
      writeFileSync(join(bin, 'gh'), '#!/bin/sh\ncat "$CI_SCOPE_FIXTURE"\n', { mode: 0o755 })
      const fixture = join(root, 'runs.json')
      const run = { id: 123, conclusion: 'success', event: 'push', head_branch: 'main',
        path: '.github/workflows/ci.yml', head_repository: { full_name: 'UnlikeOtherAI/Nessie' },
        head_sha: base, created_at: '2026-10-09T00:00:00Z' }
      writeFileSync(fixture, JSON.stringify({ workflow_runs: [run] }))
      const outputs = join(root, 'outputs')
      const environment = join(root, 'environment')
      const env = { ...process.env, PATH: `${bin}:${process.env.PATH}`, GH_TOKEN: 'fixture',
        GITHUB_SERVER_URL: 'https://github.com', GITHUB_API_URL: 'https://api.github.com',
        GITHUB_REPOSITORY: 'UnlikeOtherAI/Nessie', GITHUB_REF: 'refs/heads/main',
        GITHUB_EVENT_NAME: 'push', CI_SCOPE_WORKFLOW: 'ci.yml', CI_TEST_GROUP: 'other',
        CI_SCOPE_FIXTURE: fixture, GITHUB_OUTPUT: outputs, GITHUB_ENV: environment }
      const script = fileURLToPath(new URL('./ci-scope.mjs', import.meta.url))
      execFileSync(process.execPath, [script], { cwd: root, env, stdio: 'pipe' })
      const values = Object.fromEntries(readFileSync(outputs, 'utf8').trim().split('\n')
        .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
      assert.equal(values.full, '')
      assert.equal(values.test_other, '1')
      assert.equal(values.test_api, '')
      assert.equal(values.desktop, '')
      assert.equal(values.windows_native, '')
      assert.equal(values.image_admin, '1')
      assert.equal(values.image_app, '')
      assert.equal(values.turbo_scope, '--affected')
      assert.equal(values.base_run_id, '123')
      assert.equal(readFileSync(environment, 'utf8'), `TURBO_SCM_BASE=${base}\n`)
      writeFileSync(fixture, JSON.stringify({ workflow_runs: [] }))
      writeFileSync(outputs, '')
      execFileSync(process.execPath, [script], { cwd: root, env, stdio: 'pipe' })
      assert.match(readFileSync(outputs, 'utf8'), /full=1\n/)
      assert.match(readFileSync(outputs, 'utf8'), /windows_native=1\n/)
      writeFileSync(outputs, '')
      execFileSync(process.execPath, [script], {
        cwd: root, env: { ...env, GITHUB_EVENT_NAME: 'schedule' }, stdio: 'pipe',
      })
      assert.match(readFileSync(outputs, 'utf8'), /full=1\n/)
    } finally { rmSync(root, { recursive: true, force: true }) }
  })

test('a merge queue candidate checks its own changes, or everything on an unverified main', () => {
  const root = mkdtempSync(join(tmpdir(), 'nessie-queue-scope-'))
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  try {
    git('init', '-q', '-b', 'main')
    git('config', 'user.email', 'ci-scope@example.invalid')
    git('config', 'user.name', 'CI scope fixture')
    mkdirSync(join(root, 'api'))
    writeFileSync(join(root, 'api', 'server.ts'), 'export const main = true')
    git('add', '.'); git('commit', '-qm', 'main')
    git('update-ref', 'refs/remotes/origin/main', 'HEAD')
    git('switch', '-qc', 'queue/main')
    mkdirSync(join(root, 'web'))
    writeFileSync(join(root, 'web', 'page.ts'), 'export const page = true')
    git('add', '.'); git('commit', '-qm', 'the pull requests being verified')
    const outputs = join(root, 'outputs')
    const script = fileURLToPath(new URL('./ci-scope.mjs', import.meta.url))
    const scope = (ref) => {
      writeFileSync(outputs, '')
      execFileSync(process.execPath, [script], { cwd: root, stdio: 'pipe', env: { ...process.env,
        GITHUB_REF: ref, GITHUB_EVENT_NAME: 'push', GITHUB_BASE_REF: '', CI_SCOPE_BASE: '',
        GITHUB_OUTPUT: outputs, GITHUB_ENV: join(root, 'environment') } })
      return Object.fromEntries(readFileSync(outputs, 'utf8').trim().split('\n')
        .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    }
    const scoped = scope('refs/heads/queue/main')
    assert.ok(scoped.pr_diff)
    assert.equal(scope('refs/heads/queue/lane-2').pr_diff, scoped.pr_diff)
    assert.deepEqual([scoped.full, scoped.image_web, scoped.image_app, scoped.test_api], ['', '1', '', ''])
    assert.equal(scoped.base, git('rev-parse', 'main'))
    const full = scope('refs/heads/queue/full')
    assert.equal(full.pr_diff, '')
    assert.deepEqual([full.full, full.image_web, full.image_app, full.test_api, full.test_worker_unit,
      full.test_admin_unit, full.base], ['1', '1', '1', '1', '1', '1', ''])
  } finally { rmSync(root, { recursive: true, force: true }) }
})

test('Forgejo main CLI resolves publish-images ancestor via /api/v1/repos/.../actions/runs and falls back when absent', async () => {
  const root = mkdtempSync(join(tmpdir(), 'nessie-forgejo-main-scope-'))
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  let responseRuns = []
  let statusCode = 200
  const requestedUrls = []
  const server = createServer((req, res) => {
    requestedUrls.push({ url: req.url, auth: req.headers.authorization })
    if (req.url?.startsWith('/api/v1/repos/UnlikeOtherAI/Nessie/actions/runs?')) {
      res.writeHead(statusCode, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ total_count: responseRuns.length, workflow_runs: responseRuns }))
      return
    }
    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ message: 'Not Found' }))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  try {
    git('init', '-q', '-b', 'main')
    git('config', 'user.email', 'ci-scope@example.invalid')
    git('config', 'user.name', 'CI scope fixture')
    writeFileSync(join(root, 'README.md'), 'baseline')
    git('add', '.'); git('commit', '-qm', 'verified baseline run 2990')
    const base = git('rev-parse', 'HEAD')
    mkdirSync(join(root, 'admin', 'src'), { recursive: true })
    writeFileSync(join(root, 'admin', 'src', 'only-admin.ts'), 'export const onlyAdmin = true')
    git('add', '.'); git('commit', '-qm', 'admin-only merge run 3000')

    responseRuns = [{
      id: 2990,
      index_in_repo: 2990,
      status: 'success',
      event: 'push',
      trigger_event: 'push',
      prettyref: 'main',
      workflow_id: 'publish-images.yml',
      repository: { full_name: 'UnlikeOtherAI/Nessie' },
      is_fork_pull_request: false,
      need_approval: false,
      commit_sha: base,
      created: '2026-12-15T10:00:00Z',
      stopped: '2026-12-15T10:15:00Z',
    }]

    const outputs = join(root, 'outputs')
    const environment = join(root, 'environment')
    const script = fileURLToPath(new URL('./ci-scope.mjs', import.meta.url))
    const env = {
      ...process.env,
      GH_TOKEN: 'forgejo-task-token',
      GITHUB_SERVER_URL: `http://127.0.0.1:${port}`,
      GITHUB_API_URL: `http://127.0.0.1:${port}/api/v1`,
      GITHUB_REPOSITORY: 'UnlikeOtherAI/Nessie',
      GITHUB_REF: 'refs/heads/main',
      GITHUB_EVENT_NAME: 'push',
      CI_SCOPE_WORKFLOW: 'publish-images.yml',
      GITHUB_OUTPUT: outputs,
      GITHUB_ENV: environment,
    }

    await execFileAsync(process.execPath, [script], { cwd: root, env })
    const values = Object.fromEntries(readFileSync(outputs, 'utf8').trim().split('\n')
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    assert.equal(values.full, '')
    assert.equal(values.base, base)
    assert.equal(values.base_run_id, '2990')
    assert.equal(values.image_admin, '1')
    assert.equal(values.image_app, '')
    assert.equal(values.image_web, '')
    assert.equal(requestedUrls.length, 1)
    assert.equal(requestedUrls[0].auth, 'token forgejo-task-token')

    // Missing trusted ancestor falls back safely to full rebuilds for all three images.
    responseRuns = []
    writeFileSync(outputs, '')
    await execFileAsync(process.execPath, [script], { cwd: root, env })
    const fallback = Object.fromEntries(readFileSync(outputs, 'utf8').trim().split('\n')
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    assert.equal(fallback.full, '1')
    assert.equal(fallback.base, '')
    assert.equal(fallback.base_run_id, '')
    assert.equal(fallback.image_app, '1')
    assert.equal(fallback.image_admin, '1')
    assert.equal(fallback.image_web, '1')

    // Forgejo API outage also falls back safely to full rebuilds.
    statusCode = 503
    writeFileSync(outputs, '')
    await execFileAsync(process.execPath, [script], { cwd: root, env })
    const outage = Object.fromEntries(readFileSync(outputs, 'utf8').trim().split('\n')
      .map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]))
    assert.equal(outage.full, '1')
    assert.equal(outage.base_run_id, '')
  } finally {
    await new Promise((resolve) => server.close(resolve))
    rmSync(root, { recursive: true, force: true })
  }
})
