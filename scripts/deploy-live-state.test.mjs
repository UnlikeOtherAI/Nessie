import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { decideDeployGate } from './deploy-gate.mjs'
import { parseLiveDeployment } from './deploy-live-state.mjs'

const a = 'a'.repeat(40), b = 'b'.repeat(40), c = 'c'.repeat(40), branch = 'd'.repeat(40)
const repository = 'UnlikeOtherAI/Nessie'
const run = sha => ({ id: 1, name: 'CI', event: 'push', conclusion: 'success', head_branch: 'main', head_sha: sha,
  repository: { full_name: repository }, head_repository: { full_name: repository } })
const input = { eventName: 'push', repository, ref: 'refs/heads/main', mainSha: c,
  mainCommits: [c, b, a], workflowRuns: [run(a)] }

test('missing live state cannot turn loss of tree-verification artifacts into rollback', () => {
  for (const liveSha of [undefined, '', 'unknown', 'wrong', branch]) {
    const result = decideDeployGate({ ...input, liveSha })
    assert.equal(result.eligible, false)
    assert.equal(result.stalled, true)
    assert.equal(result.sha, undefined)
  }
  assert.equal(decideDeployGate({ ...input, liveSha: b }).eligible, false)
  assert.equal(decideDeployGate({ ...input, liveSha: b, workflowRuns: [run(c)] }).sha, c)
})

test('manual recovery still requires trusted CI and main ancestry', () => {
  assert.equal(decideDeployGate({ ...input, eventName: 'workflow_dispatch' }).sha, a)
  assert.equal(decideDeployGate({ ...input, eventName: 'workflow_dispatch', workflowRuns: [run(branch)] }).eligible, false)
  assert.equal(decideDeployGate({ ...input, eventName: 'workflow_dispatch', ref: 'refs/heads/other' }).eligible, false)
})

test('the durable record keeps promotion identity separate from the tree-built source', () => {
  assert.deepEqual(parseLiveDeployment(`v1 ${b} ${branch}\n`), { sha: b, sourceSha: branch })
  for (const record of ['', 'unknown\n', `v1 ${b}`, `v1 ${b} ${branch}\nextra`, `v2 ${b} ${branch}`, `v1 ${b} unknown`]) {
    assert.throws(() => parseLiveDeployment(record), /automatic promotion is blocked/)
  }
})

async function cliFixture(t, { record = `v1 ${b} ${branch}\n`, verified = a, eventName = 'push' } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'nessie-deploy-gate-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  await writeFile(join(directory, 'event.json'), '{}')
  await writeFile(join(directory, 'live'), record)
  const requests = []
  const server = createServer((request, response) => {
    requests.push(request.url)
    let value
    if (request.url.endsWith('/branches/main')) value = { commit: { sha: c } }
    else if (request.url.includes('/commits?')) value = [c, b, a].map((sha, index, shas) => ({
      sha, parents: shas[index + 1] ? [{ sha: shas[index + 1] }] : [], commit: { tree: { sha } },
    }))
    else if (request.url.includes('branch=main')) value = { workflow_runs: [run(verified)] }
    else if (request.url.includes('/ci.yml/runs')) value = { workflow_runs: [] }
    else if (request.url.includes('/artifacts?')) value = { artifacts: [] }
    else { response.writeHead(500); response.end('Unexpected metadata request'); return }
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify(value))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => new Promise(resolve => server.close(resolve)))
  const child = spawn(process.execPath, [resolve('scripts/deploy-gate.mjs')], { env: {
    ...process.env, DEPLOY_EVENT_NAME: eventName, DEPLOY_REPOSITORY: repository, DEPLOY_REF: 'refs/heads/main',
    DEPLOY_LIVE_STATE_FILE: join(directory, 'live'), GITHUB_EVENT_PATH: join(directory, 'event.json'),
    GITHUB_TOKEN: 'synthetic-fixture-only', GITHUB_API_URL: `http://127.0.0.1:${server.address().port}`,
  }, windowsHide: true })
  let stdout = '', stderr = ''
  child.stdout.on('data', chunk => { stdout += chunk })
  child.stderr.on('data', chunk => { stderr += chunk })
  const status = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve) })
  return { status, stdout, stderr, requests }
}

test('real gate CLI blocks unknown host state before publication outputs or GitHub lookups', async t => {
  const result = await cliFixture(t, { record: 'unknown\n' })
  assert.equal(result.status, 1)
  assert.equal(result.stdout, '')
  assert.deepEqual(result.requests, [])
  assert.match(result.stderr, /automatic promotion is blocked/)
})

test('more than ten successful no-ops cannot displace the durable live revision', async t => {
  // No Deploy-run history endpoint is read at all; any such request fails the fixture.
  for (let noops = 0; noops < 12; noops += 1) {
    const result = decideDeployGate({ ...input, liveSha: parseLiveDeployment(`v1 ${b} ${branch}`).sha })
    assert.equal(result.eligible, false)
  }
  const result = await cliFixture(t)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /^eligible=false$/m)
  assert.ok(!result.requests.some(path => path.includes('deploy.yml') || path.includes('/jobs')))
})

test('a subsequent real CLI invocation recovers when host state and newer verification are available', async t => {
  const result = await cliFixture(t, { verified: c })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /^eligible=true$/m)
  assert.match(result.stdout, new RegExp(`^sha=${c}$`, 'm'))
})

test('explicit manual bootstrap accepts unknown state while keeping the CI-selected SHA', async t => {
  const result = await cliFixture(t, { record: 'unknown\n', eventName: 'workflow_dispatch' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, new RegExp(`^sha=${a}$`, 'm'))
})
