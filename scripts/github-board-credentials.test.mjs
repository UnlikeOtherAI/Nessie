import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile, readdir, stat, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import { copyDeploymentModules, linuxDeploymentTools } from './deployment-test-fixture.mjs'

const runtimeTest = (name, run) => test(name, { skip: !linuxDeploymentTools }, run)
const clientId = 'test-client-id-123456'
const secret = 'test-client-secret-12345678901234567890'

const fixture = async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-github-credentials-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const installer = join(directory, 'set-github-board-credentials.mjs')
  copyDeploymentModules(directory, join(directory, 'deployment.lock'), join(directory, 'state'))
  const files = (await readdir(directory)).sort()
  return { directory, env: join(directory, '.env'), run: input =>
    spawnSync(process.execPath, [installer], { input, encoding: 'utf8' }), files }
}

runtimeTest('installs both credentials atomically, replacing duplicates and preserving unrelated settings', async t => {
  const f = await fixture(t)
  await writeFile(f.env, 'OTHER=keep\nNESSIE_BOARD_GITHUB_CLIENT_ID=old\nNESSIE_BOARD_GITHUB_CLIENT_ID=duplicate\nLAST=keep')
  const result = f.run(`${clientId}\n${secret}\n`)
  assert.equal(result.status, 0, result.stderr)
  assert.equal(await readFile(f.env, 'utf8'),
    `OTHER=keep\nLAST=keep\nNESSIE_BOARD_GITHUB_CLIENT_ID=${clientId}\nNESSIE_BOARD_GITHUB_CLIENT_SECRET=${secret}\n`)
  assert.ok(!`${result.stdout}${result.stderr}`.includes(secret))
  assert.deepEqual((await readdir(f.directory)).sort(), ['.env', 'deployment.lock', ...f.files].sort())
  if (process.platform !== 'win32') assert.equal((await stat(f.env)).mode & 0o777, 0o600)
})

runtimeTest('absent Actions secrets remove the managed pair without changing unrelated settings', async t => {
  const f = await fixture(t)
  await writeFile(f.env, `OTHER=keep\nNESSIE_BOARD_GITHUB_CLIENT_ID=${clientId}\nNESSIE_BOARD_GITHUB_CLIENT_SECRET=${secret}\n`)
  assert.equal(f.run('\n\n').status, 0)
  assert.equal(await readFile(f.env, 'utf8'), 'OTHER=keep\n')
})

runtimeTest('partial, multiline and dotenv-injection inputs preserve the previous file and disclose no input', async t => {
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

runtimeTest('disabled provider does not create an absent environment file', async t => {
  const f = await fixture(t)
  assert.equal(f.run('\n\n').status, 0)
  assert.deepEqual((await readdir(f.directory)).sort(), ['deployment.lock', ...f.files].sort())
})

test('deployment supplies Actions secrets through the single locked SSH transaction', async () => {
  const workflow = await readFile(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8')
  const start = workflow.indexOf('- name: Activate source, credentials and prebuilt images under one host lock')
  assert.ok(start > 0)
  const step = workflow.slice(start)
  for (const name of ['NESSIE_BOARD_GITHUB_CLIENT_ID', 'NESSIE_BOARD_GITHUB_CLIENT_SECRET']) {
    assert.ok(step.includes(`secrets.${name}`))
  }
  assert.ok(step.includes('deployment-credentials.mjs encode |'))
  assert.ok(step.includes('ssh -F "$RUNNER_TEMP/deploy-ssh/config"'))
  assert.ok(step.includes('activate-deployment.sh'))
  const credentials = await readFile(new URL('../infrastructure/compose/deployment-credentials.mjs', import.meta.url), 'utf8')
  assert.ok(credentials.includes("['set-github-board-credentials.mjs', ['NESSIE_BOARD_GITHUB_CLIENT_ID', 'NESSIE_BOARD_GITHUB_CLIENT_SECRET']]"))
})
