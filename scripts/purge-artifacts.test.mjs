import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { parseDocument } from 'yaml'
import { decidePurge, promotableBranchRunIds, summarise, WINDOWS } from './purge-artifacts.mjs'

const now = Date.parse('2026-10-06T12:00:00Z')
const hoursAgo = (hours) => new Date(now - hours * 3_600_000).toISOString()

let nextId = 1
const artifact = (name, { branch = 'main', hours = 100, run = 1, size = 1_000 } = {}) => ({
  created_at: hoursAgo(hours),
  expired: false,
  id: nextId++,
  name,
  size_in_bytes: size,
  workflow_run: { head_branch: branch, id: run },
})

const decide = (artifacts, overrides = {}) => decidePurge({
  artifacts,
  now,
  protectedMainRunIds: [10, 11],
  ...overrides,
})
const names = (entries) => entries.map(({ artifact: { name, workflow_run: run } }) => `${name}@${run.id}`)

test('keeps every production image of a protected main run however old it is', () => {
  const { kept, deleted } = decide([
    artifact('production-image-app', { run: 10 }),
    artifact('production-image-admin', { run: 10 }),
    artifact('production-image-web', { run: 11 }),
    artifact('production-image-app', { run: 9 }),
  ])
  assert.deepEqual(names(kept), ['production-image-app@10', 'production-image-admin@10', 'production-image-web@11'])
  assert.deepEqual(names(deleted), ['production-image-app@9'])
})

test('keeps a main image inside its grace period, whose run may still succeed', () => {
  const { kept, deleted } = decide([
    artifact('production-image-app', { hours: WINDOWS.mainImageGraceHours - 1, run: 20 }),
    artifact('production-image-app', { hours: WINDOWS.mainImageGraceHours + 1, run: 21 }),
  ])
  assert.deepEqual(names(kept), ['production-image-app@20'])
  assert.deepEqual(names(deleted), ['production-image-app@21'])
})

test('a branch image goes after its window unless the gate could still promote its run', () => {
  const { kept, deleted } = decide([
    artifact('production-image-app', { branch: 'claude/a', hours: 1, run: 30 }),
    artifact('production-image-app', { branch: 'claude/b', hours: 10, run: 31 }),
    artifact('production-image-app', { branch: 'claude/c', hours: 10, run: 32 }),
  ], { protectedBranchRunIds: [32] })
  assert.deepEqual(names(kept), ['production-image-app@30', 'production-image-app@32'])
  assert.deepEqual(names(deleted), ['production-image-app@31'])
})

test('a protected main run id never protects a branch artifact, nor the reverse', () => {
  const { deleted } = decide([
    artifact('production-image-app', { branch: 'claude/a', run: 10 }),
    artifact('production-image-app', { run: 32 }),
  ], { protectedBranchRunIds: [32] })
  assert.equal(deleted.length, 2)
})

test('other artifacts go after their own windows, on any branch', () => {
  const { kept, deleted } = decide([
    artifact('nessie~Nessie~ABC123.dockerbuild', { hours: 1 }),
    artifact('nessie~Nessie~DEF456.dockerbuild', { hours: 4 }),
    artifact('desktop-windows-abc', { hours: 47 }),
    artifact('desktop-windows-def', { hours: 49 }),
    artifact('release-linux', { branch: 'v1.2.3', hours: 20 }),
  ])
  assert.deepEqual(names(kept).map((name) => name.split('@')[0]), [
    'nessie~Nessie~ABC123.dockerbuild', 'desktop-windows-abc', 'release-linux',
  ])
  assert.deepEqual(names(deleted).map((name) => name.split('@')[0]), [
    'nessie~Nessie~DEF456.dockerbuild', 'desktop-windows-def',
  ])
})

test("main's admin size measurement stays for its retention; a branch's goes with other artifacts", () => {
  const { kept, deleted } = decide([
    artifact('admin-bundle-size', { hours: 29 * 24, run: 21 }),
    artifact('admin-bundle-size', { hours: 31 * 24, run: 22 }),
    artifact('admin-bundle-size', { branch: 't3/feature', hours: 49, run: 23 }),
  ])
  assert.deepEqual(names(kept), ['admin-bundle-size@21'])
  assert.deepEqual(names(deleted).sort(), ['admin-bundle-size@22', 'admin-bundle-size@23'])
})

test('skips expired artifacts and deletes the largest first', () => {
  const { kept, deleted } = decide([
    { ...artifact('production-image-web', { run: 1 }), expired: true },
    artifact('production-image-web', { run: 2, size: 5 }),
    artifact('production-image-app', { run: 3, size: 500 }),
  ])
  assert.equal(kept.length, 0)
  assert.deepEqual(names(deleted), ['production-image-app@3', 'production-image-web@2'])
})

test('branch runs are promotable only for main commits above the newest verified one', () => {
  const ids = promotableBranchRunIds({
    branchRuns: [
      { head_branch: 'claude/a', head_commit: { tree_id: 'tree-tip' }, id: 1 },
      { head_branch: 'claude/b', head_commit: { tree_id: 'tree-old' }, id: 2 },
      { head_branch: 'main', head_commit: { tree_id: 'tree-tip' }, id: 3 },
      { head_branch: 'claude/c', head_commit: { tree_id: 'tree-none' }, id: 4 },
    ],
    mainCommits: [
      { sha: 'tip', tree: 'tree-tip' },
      { sha: 'verified', tree: 'tree-verified' },
      { sha: 'old', tree: 'tree-old' },
    ],
    verifiedMainShas: ['verified'],
  })
  assert.deepEqual(ids, [1])
})

test('the summary counts kept and deleted bytes per group', () => {
  const rows = summarise(decide([
    artifact('production-image-app', { run: 10, size: 700 }),
    artifact('production-image-app', { run: 9, size: 600 }),
    artifact('production-image-app', { branch: 'claude/a', run: 31, size: 900 }),
  ]))
  assert.deepEqual(rows, [
    { deleted: 1, deletedBytes: 900, group: 'branch production images', kept: 0, keptBytes: 0 },
    { deleted: 1, deletedBytes: 600, group: 'main production images', kept: 1, keptBytes: 700 },
  ])
})

const workflow = async (name) => parseDocument(await readFile(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8')).toJS()

test('the purge workflow runs from main on a schedule with only the permission to delete artifacts', async () => {
  const purge = await workflow('purge-artifacts.yml')
  assert.ok(purge.on.schedule?.[0]?.cron)
  assert.equal(purge.on.workflow_dispatch.inputs.dry_run.default, true)
  assert.deepEqual(purge.permissions, { actions: 'write', contents: 'read' })
  const [checkout] = purge.jobs.purge.steps
  assert.equal(checkout.with.ref, 'main')
  assert.equal(checkout.with['persist-credentials'], false)
})

test('every uploaded artifact states its retention', async () => {
  const files = ['ci.yml', 'desktop-ci.yml', 'desktop-linux.yml', 'desktop-windows.yml',
    '../../executor/.github/workflows/executor-cli.yml', 'publish-apple-testflight.yml', 'release.yml']
  for (const file of files) {
    for (const [jobName, job] of Object.entries((await workflow(file)).jobs)) {
      for (const step of job.steps ?? []) {
        if (!String(step.uses ?? '').startsWith('actions/upload-artifact@')) continue
        assert.ok(step.with?.['retention-days'], `${file} › ${jobName} › ${step.name ?? step.uses} sets no retention-days`)
      }
    }
  }
})
