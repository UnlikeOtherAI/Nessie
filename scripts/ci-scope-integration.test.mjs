import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

test('branch CLI checks the task diff rather than unrelated main changes', () => {
  const root = mkdtempSync(join(tmpdir(), 'nessie-task-scope-'))
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
  try {
    git('init', '-q', '-b', 'main')
    git('config', 'user.email', 'ci-scope@example.invalid')
    git('config', 'user.name', 'CI scope fixture')
    writeFileSync(join(root, 'README.md'), 'baseline')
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
      .map((line) => line.split('=')))
    assert.equal(values.full, '1')
    assert.equal(values.test_leg, '1')
    assert.equal(values.turbo_scope, '')
    assert.equal(values.desktop, '')
    assert.equal(values.windows_native, '')
    assert.ok(values.base)
    assert.equal(readFileSync(environment, 'utf8'), `TURBO_SCM_BASE=${values.base}\n`)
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
        GITHUB_REPOSITORY: 'UnlikeOtherAI/Nessie', GITHUB_REF: 'refs/heads/main',
        GITHUB_EVENT_NAME: 'push', CI_SCOPE_WORKFLOW: 'ci.yml', CI_TEST_GROUP: 'other',
        CI_SCOPE_FIXTURE: fixture, GITHUB_OUTPUT: outputs, GITHUB_ENV: environment }
      const script = fileURLToPath(new URL('./ci-scope.mjs', import.meta.url))
      execFileSync(process.execPath, [script], { cwd: root, env, stdio: 'pipe' })
      const values = Object.fromEntries(readFileSync(outputs, 'utf8').trim().split('\n')
        .map((line) => line.split('=')))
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
