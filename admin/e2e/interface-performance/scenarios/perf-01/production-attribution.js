// Read-only attribution for the admitted, sequential normal-production controls.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const { values } = parseArgs({ options: Object.fromEntries(['a', 'b', 'c', 'evidence']
  .map(name => [name, { type: 'string' }])) })
for (const name of ['a', 'b', 'c', 'evidence']) {
  assert.ok(values[name] && isAbsolute(values[name]), `${name} needs an absolute evidence directory`)
  assert.ok(!values[name].replaceAll('\\', '/').includes('/.worktrees/'), 'Evidence stays outside worktrees')
}
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', windowsHide: true }).trim()
const read = async path => JSON.parse(await readFile(path, 'utf8'))
const states = {}
for (const name of ['a', 'b', 'c']) {
  const directory = values[name]
  const proof = await read(resolve(directory, 'served-build-proof.json'))
  const bundle = await read(resolve(directory, 'bundle.json'))
  const cold = await read(resolve(directory, 'cold-structural/result.json'))
  assert.equal(proof.dirty, false)
  assert.equal(proof.productRevision, bundle.productRevision)
  assert.equal(cold.productRevision, bundle.productRevision)
  assert.equal(proof.assets.length, bundle.assets.length)
  for (const asset of bundle.assets) {
    assert.equal(proof.assets.find(row => row.path === asset.path)?.sha256, asset.sha256)
  }
  const startup = {}
  for (const viewport of ['desktop', 'phone']) {
    const runs = cold.runs.filter(run => run.viewport === viewport && !run.warmup && run.target === 'candidate')
    assert.equal(runs.length, 1, 'This report records one structural sample, not latency adoption')
    const run = runs[0]
    assert.equal(run.status, 'passed')
    const scripts = run.startupJavaScript
    assert.equal(scripts.count, scripts.paths.length)
    assert.ok(scripts.responses.every(row => Number.isFinite(row.responseBodyBytes)))
    startup[viewport] = { ...scripts,
      responseBodyBytes: scripts.responses.reduce((sum, row) => sum + row.responseBodyBytes, 0) }
  }
  states[name] = { revision: proof.productRevision, tree: proof.tree,
    inputs: { lockSha256: proof.lockSha256, environment: proof.environment, node: proof.node,
      pnpm: proof.pnpm, build: proof.build }, startup,
    receipts: await Promise.all(['bundle.json', 'served-build-proof.json', 'startup-modules.json',
      'gate-manifest.json', 'archive-sha256.json', 'cold-structural/result.json'].map(async path => ({
      path: resolve(directory, path), sha256: hash(await readFile(resolve(directory, path))) }))) }
}
assert.deepEqual(states.a.inputs, states.b.inputs, 'Metadata controls use identical build inputs')
assert.deepEqual(states.b.inputs, states.c.inputs, 'Canvas controls use identical build inputs')
const diff = (before, after) => git('diff', '--name-only', before.revision, after.revision).split('\n').sort()
assert.deepEqual(diff(states.a, states.b), ['packages/schemas/package.json'])
const canvasFiles = ['DashboardWorkspacePanel.tsx', 'LazyDashboardCanvas.tsx', 'ScaledDashboard.tsx']
  .map(name => `admin/src/components/features/dashboards/${name}`).sort()
assert.deepEqual(diff(states.b, states.c), canvasFiles)
for (const name of ['a', 'b', 'c']) {
  const pkg = JSON.parse(git('show', `${states[name].revision}:packages/schemas/package.json`))
  assert.equal(pkg.sideEffects, name === 'a' ? undefined : false)
}
const changes = (before, after) => Object.fromEntries(['desktop', 'phone'].map(viewport => [viewport,
  Object.fromEntries(['decodedBytes', 'gzip9Bytes', 'responseBodyBytes'].map(key => {
    const initial = before.startup[viewport][key]
    const final = after.startup[viewport][key]
    return [key, { before: initial, after: final, removed: initial - final,
      reductionPercent: (initial - final) / initial * 100 }]
  }))]))
const report = { createdUTC: new Date().toISOString(), evaluatorRevision: git('rev-parse', 'HEAD'),
  evaluatorDirty: Boolean(git('status', '--porcelain')),
  method: 'Matched sequential normal-production controls; exact one-file metadata and three-file Canvas differences.',
  limitations: ['One cold structural sample per viewport/state. No latency or CPU improvement is established.',
    'Gzip9 is normalized compression. Response-body bytes use actual response sizes and recorded content encoding.',
    'This comparison attributes no upstream VirtualTranscript, async JOSE or frozen-to-combined outcome to either change.'],
  states, metadata: changes(states.a, states.b), canvas: changes(states.b, states.c) }
await mkdir(values.evidence, { recursive: true })
await writeFile(resolve(values.evidence, 'production-attribution.json'), `${JSON.stringify(report, null, 2)}\n`)
console.log(JSON.stringify({ metadata: report.metadata, canvas: report.canvas }, null, 2))
