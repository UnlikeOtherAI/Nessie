import assert from 'node:assert/strict'
import { mkdtemp, copyFile, readFile, writeFile, readdir, stat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'

const source = new URL('../infrastructure/compose/set-github-board-credentials.mjs', import.meta.url)
const clientId = 'test-client-id-123456'
const secret = 'test-client-secret-12345678901234567890'

const fixture = async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-github-credentials-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const installer = join(directory, 'install.mjs')
  await copyFile(source, installer)
  return { directory, env: join(directory, '.env'), run: input =>
    spawnSync(process.execPath, [installer], { input, encoding: 'utf8' }) }
}

test('installs both credentials atomically, replacing duplicates and preserving unrelated settings', async t => {
  const f = await fixture(t)
  await writeFile(f.env, 'OTHER=keep\nNESSIE_BOARD_GITHUB_CLIENT_ID=old\nNESSIE_BOARD_GITHUB_CLIENT_ID=duplicate\nLAST=keep')
  const result = f.run(`${clientId}\n${secret}\n`)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(await readFile(f.env, 'utf8'),
    `OTHER=keep\nLAST=keep\nNESSIE_BOARD_GITHUB_CLIENT_ID=${clientId}\nNESSIE_BOARD_GITHUB_CLIENT_SECRET=${secret}\n`)
  assert.ok(!`${result.stdout}${result.stderr}`.includes(secret))
  assert.deepEqual((await readdir(f.directory)).sort(), ['.env', 'install.mjs'])
  if (process.platform !== 'win32') assert.equal((await stat(f.env)).mode & 0o777, 0o600)
})

test('absent Actions secrets remove the managed pair without changing unrelated settings', async t => {
  const f = await fixture(t)
  await writeFile(f.env, `OTHER=keep\nNESSIE_BOARD_GITHUB_CLIENT_ID=${clientId}\nNESSIE_BOARD_GITHUB_CLIENT_SECRET=${secret}\n`)
  assert.equal(f.run('\n\n').status, 0)
  assert.equal(await readFile(f.env, 'utf8'), 'OTHER=keep\n')
})

test('partial, multiline and dotenv-injection inputs preserve the previous file and disclose no input', async t => {
  const f = await fixture(t)
  const original = 'OTHER=keep\n'
  for (const input of [`${clientId}\n\n`, `\n${secret}\n`, `${clientId}\n${secret}\nEXTRA=bad\n`,
    `${clientId}\n${secret}\r\n`, `${clientId}\n${secret}#bad\n`]) {
    await writeFile(f.env, original)
    const result = f.run(input)
    assert.notEqual(result.status, 0)
    assert.equal(await readFile(f.env, 'utf8'), original)
    assert.ok(!`${result.stdout}${result.stderr}`.includes(secret))
  }
})

test('disabled provider does not create an absent environment file', async t => {
  const f = await fixture(t)
  assert.equal(f.run('\n\n').status, 0)
  assert.deepEqual(await readdir(f.directory), ['install.mjs'])
})

test('deployment supplies Actions secrets through retry-safe SSH stdin before image promotion', async () => {
  const workflow = await readFile(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8')
  const start = workflow.indexOf('- name: Configure GitHub board-source credentials')
  const end = workflow.indexOf('- name: Configure Companies House API key', start)
  const step = workflow.slice(start, end)
  for (const name of ['NESSIE_BOARD_GITHUB_CLIENT_ID', 'NESSIE_BOARD_GITHUB_CLIENT_SECRET']) {
    assert.ok(step.includes(`secrets.${name}`))
  }
  assert.ok(step.includes('--stdin-var GITHUB_BOARD_CREDENTIALS'))
  assert.ok(step.includes('node infrastructure/compose/set-github-board-credentials.mjs'))
  assert.ok(step.includes('if [ ! -f infrastructure/compose/set-github-board-credentials.mjs ]'))
  assert.ok(start < workflow.indexOf('- name: Deploy prebuilt images'))
})
