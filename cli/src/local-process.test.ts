import assert from 'node:assert/strict'
import test from 'node:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { paths, repoRoot } from './local-config.js'
import { pnpmInvocation, resolveLocalBin, spawnDetachedService, waitForLogMatch } from './local-process.js'

test('the installed pnpm starts from a directory containing spaces and shell punctuation', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'nessie launcher & space '))
  t.after(() => rmSync(directory, { recursive: true, force: true }))
  const invocation = pnpmInvocation('version')
  const result = spawnSync(invocation.command, invocation.args, {
    cwd: directory, stdio: 'pipe', windowsHide: true,
  })
  assert.equal(result.error, undefined)
  assert.equal(result.status, 0)
  assert.match(result.stdout.toString().trim(), /^\d+\.\d+\.\d+/)
})

test('Vite and tsx run through their actual Node entry points', () => {
  for (const [root, name] of [[paths.adminRoot, 'vite'], [repoRoot, 'tsx']] as const) {
    const result = spawnSync(process.execPath, [resolveLocalBin(root, name), '--version'], {
      cwd: root, stdio: 'pipe', windowsHide: true,
    })
    assert.equal(result.error, undefined)
    assert.equal(result.status, 0)
    assert.match(result.stdout.toString(), name === 'vite' ? /vite\// : /tsx v/)
  }
})

test('detached Node services retain literal paths and arguments without a shell', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'nessie service & space '))
  const previous = paths.logsDir
  paths.logsDir = directory
  t.after(() => { paths.logsDir = previous; rmSync(directory, { recursive: true, force: true }) })
  const entry = join(directory, 'service & fixture.cjs')
  const value = 'literal "quoted" & %PATH% !value!'
  writeFileSync(entry, 'console.log(JSON.stringify(process.argv.slice(2)))')
  const service = spawnDetachedService('api', directory, process.execPath, [entry, value], process.env)
  assert.ok(service.pid > 0)
  assert.ok(await waitForLogMatch(service.logFile, /literal/, 10_000))
  assert.deepEqual(JSON.parse(readFileSync(service.logFile, 'utf8').trim()), [value])
})
