import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'

import { BASELINE_TOLERANCE, BUDGETS } from '../admin/scripts/check-bundle-budget.mjs'
import { ARTIFACT, MEASUREMENT_FILE, fetchBaseline, pickBaseline } from './admin-size-baseline.mjs'
import { ISSUE_TITLE, closingComment, issueBody, syncSizeIssue } from './admin-size-issue.mjs'

const repository = 'UnlikeOtherAI/Nessie'
const sha = (letter) => letter.repeat(40)
let nextId = 1
const saved = (commit, { branch = 'main', hours = 1, run = nextId, fork = false, expired = false, name = ARTIFACT } = {}) => ({
  id: nextId++, name, expired, created_at: new Date(Date.UTC(2026, 10, 23, 12) - hours * 3_600_000).toISOString(),
  workflow_run: { id: run, head_branch: branch, head_sha: commit, repository_id: 7, head_repository_id: fork ? 8 : 7 },
})
const size = (raw) => ({ raw, gzip: Math.round(raw * 0.3), brotli: Math.round(raw * 0.25) })
const measurement = (entryRaw, over = []) => ({
  schema: 1, commit: sha('f'), entry: 'admin-assets/index-a.js', preloads: [],
  sizes: { entry: size(entryRaw), initial: size(entryRaw + 600_000), landing: size(entryRaw + 600_000) },
  budgets: BUDGETS, tolerance: BASELINE_TOLERANCE, over,
})
const overEntry = { name: 'entry', kind: 'raw', measured: 4_325_445, budget: 4_310_000, over: 15_445 }

test('a branch is compared with the newest main measurement at or before its merge-base', () => {
  // main: a ← b ← c (merge-base) ← d. c's run built no admin, d is newer than the branch.
  const history = { [sha('a')]: true, [sha('b')]: true, [sha('d')]: false }
  const isAtOrBefore = (commit) => history[commit] === true
  const artifacts = [saved(sha('a'), { hours: 30 }), saved(sha('d'), { hours: 1 }), saved(sha('b'), { hours: 20 })]
  assert.equal(pickBaseline(artifacts, { isAtOrBefore }).workflow_run.head_sha, sha('b'))
  assert.equal(pickBaseline([saved(sha('d'))], { isAtOrBefore }), undefined)
})

test('only an unexpired measurement saved by this repository\'s main is a baseline', () => {
  const isAtOrBefore = () => true
  for (const artifact of [saved(sha('a'), { branch: 'feature' }), saved(sha('a'), { fork: true }),
    saved(sha('a'), { expired: true }), saved(sha('a'), { name: 'production-image-admin' }), saved('main')]) {
    assert.equal(pickBaseline([artifact], { isAtOrBefore }), undefined)
  }
})

test('fetching writes main\'s measurement under the commit its run names', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nessie-admin-size-test-'))
  const out = join(root, 'main', 'baseline.json')
  const commands = []
  const gh = (args) => {
    commands.push(args)
    if (args[0] === 'api') return JSON.stringify({ artifacts: [saved(sha('d'), { run: 90 }), saved(sha('b'), { run: 80, hours: 5 })] })
    // `gh run download` has unpacked the artifact when it returns.
    writeFileSync(join(args[args.indexOf('--dir') + 1], MEASUREMENT_FILE), JSON.stringify(measurement(4_200_000)))
    return ''
  }
  try {
    const result = await fetchBaseline({ repository, mergeBase: sha('c'), out },
      { gh, isAtOrBefore: (commit) => commit === sha('b') })
    assert.deepEqual({ found: result.found, commit: result.commit, runId: result.runId }, { found: true, commit: sha('b'), runId: 80 })
    assert.deepEqual(commands[0], ['api', `repos/${repository}/actions/artifacts?name=${ARTIFACT}&per_page=100`])
    assert.deepEqual(commands[1].slice(0, 7), ['run', 'download', '80', '--repo', repository, '--name', ARTIFACT])
    const written = JSON.parse(await readFile(out, 'utf8'))
    assert.equal(written.commit, sha('b'), 'not the commit the file claims')
    assert.equal(written.sizes.entry.raw, 4_200_000)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

test('with nothing to fetch the reason is stated and nothing is written', async () => {
  const none = { gh: () => JSON.stringify({ artifacts: [] }), isAtOrBefore: () => true }
  assert.match((await fetchBaseline({ repository, mergeBase: sha('c'), out: 'unused.json' }, none)).reason,
    /no main commit at or before cccccccccc has a saved measurement/)
  const unreachable = { gh: () => assert.fail('must not ask GitHub'), isAtOrBefore: () => true }
  assert.match((await fetchBaseline({ repository, mergeBase: '', out: 'unused.json' }, unreachable)).reason, /no merge-base/)
  assert.match((await fetchBaseline({ repository: '', mergeBase: sha('c'), out: 'unused.json' }, unreachable)).reason,
    /no repository/)
})

const run = { repository, sha: sha('e'), runId: '500' }
const issueCalls = ({ artifacts = [], issues = [] }) => {
  const calls = []
  const gh = (args) => {
    calls.push(args)
    if (args[0] === 'issue') return JSON.stringify(issues)
    if (String(args[1]).includes('/actions/artifacts')) return JSON.stringify({ artifacts })
    return JSON.stringify({ number: 77 })
  }
  return { calls, gh }
}
const writes = (calls) => calls.filter((args) => args[0] === 'api' && args[1] === '-X').map((args) => args.slice(1, 4).join(' '))

test('a main run over its budget opens the issue, and rewrites the one already open', () => {
  const fresh = issueCalls({})
  assert.deepEqual(syncSizeIssue({ ...run, record: measurement(4_325_445, [overEntry]) }, fresh),
    { action: 'opened', issue: 77 })
  assert.deepEqual(writes(fresh.calls), [`-X POST repos/${repository}/issues`])
  const created = fresh.calls.at(-1)
  assert.ok(created.includes(`title=${ISSUE_TITLE}`))
  const body = created.find((argument) => argument.startsWith('body=')).slice('body='.length)
  assert.match(body, /^The admin's first download is over its size budget on `main` at e{40}\./)
  assert.match(body, /\| entry, raw \| 4,325,445 \| 4,310,000 \| 15,445 \|/)
  assert.match(body, /more than 1,024 raw bytes or 512 gzip bytes/)
  assert.match(body, /does not fail `main` and does not hold a deploy/)
  assert.match(body, /https:\/\/github\.com\/UnlikeOtherAI\/Nessie\/actions\/runs\/500\.$/)

  const existing = issueCalls({ issues: [{ number: 12, title: 'Another issue' }, { number: 31, title: ISSUE_TITLE }] })
  assert.deepEqual(syncSizeIssue({ ...run, record: measurement(4_325_445, [overEntry]) }, existing),
    { action: 'updated', issue: 31 })
  assert.deepEqual(writes(existing.calls), [`-X PATCH repos/${repository}/issues/31`])
})

test('the main run that is back under closes the issue, and leaves a clean repository alone', () => {
  const open = issueCalls({ issues: [{ number: 31, title: ISSUE_TITLE }] })
  assert.deepEqual(syncSizeIssue({ ...run, record: measurement(4_100_000) }, open), { action: 'closed', issue: 31 })
  assert.deepEqual(writes(open.calls), [`-X POST repos/${repository}/issues/31/comments`,
    `-X PATCH repos/${repository}/issues/31`])
  assert.ok(open.calls.at(-1).includes('state=closed'))
  assert.match(open.calls.at(-2).find((argument) => argument.startsWith('body=')),
    /`main` is back under its size budgets at e{40}: entry 4,100,000 raw/)
  const clean = issueCalls({})
  assert.deepEqual(syncSizeIssue({ ...run, record: measurement(4_100_000) }, clean), { action: 'nothing' })
  assert.deepEqual(writes(clean.calls), [])
})

test('a run does nothing once a newer main run has measured', () => {
  for (const record of [measurement(4_325_445, [overEntry]), measurement(4_100_000)]) {
    const stale = issueCalls({ artifacts: [saved(sha('f'), { run: 501 })], issues: [{ number: 31, title: ISSUE_TITLE }] })
    assert.equal(syncSizeIssue({ ...run, record }, stale).action, 'skipped')
    assert.equal(stale.calls.length, 1, 'only the artifact listing')
  }
  // An older main run, a branch's run and a fork's do not count as newer.
  const current = issueCalls({ artifacts: [saved(sha('a'), { run: 499 }), saved(sha('f'), { run: 900, branch: 'feature' }),
    saved(sha('f'), { run: 901, fork: true })] })
  assert.equal(syncSizeIssue({ ...run, record: measurement(4_100_000) }, current).action, 'nothing')
})

test('an unidentified run reaches nothing', () => {
  for (const change of [{ repository: 'nope' }, { sha: 'main' }, { runId: '' }]) {
    assert.throws(() => syncSizeIssue({ ...run, ...change, record: measurement(1) },
      { gh: () => assert.fail('must not reach GitHub') }), /not identified/)
  }
})

test('the issue text names every size and the closing note the commit', () => {
  const record = measurement(4_325_445, [overEntry, { name: 'initial', kind: 'gzip', measured: 1_530_000, budget: 1_522_000, over: 8_000 }])
  const body = issueBody({ record, sha: sha('e'), repositoryUrl: 'https://github.com/o/r', runUrl: 'https://github.com/o/r/actions/runs/1' })
  assert.match(body, /\| initial, gzip \| 1,530,000 \| 1,522,000 \| 8,000 \|/)
  assert.match(body, /Every size at this commit: entry 4,325,445 raw \/ 1,297,634 gzip \/ 1,081,361 br; initial .*; landing /)
  assert.match(body, /\(https:\/\/github\.com\/o\/r\/blob\/main\/docs\/standards\/admin\/first-load\.md\)/)
  assert.match(closingComment({ record, sha: sha('e'), runUrl: 'https://example.test/run' }),
    /^`main` is back under its size budgets at e{40}: .* Measured by https:\/\/example\.test\/run\.$/)
})

// The workflow, the image and the package scripts carry the three promises the
// scripts cannot make alone: the Build check measures the image's files, a
// size cannot stop a deploy, and the report job holds no more than it needs.
const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('the Build check builds the admin with the address the image bakes in', async () => {
  const ci = parse(await read('.github/workflows/ci.yml'))
  const image = ci.jobs.images.strategy.matrix.include.find((entry) => entry.name === 'admin')
  const build = ci.jobs.build.steps.find((step) => step.name === 'Build all packages')
  const deploy = parse(await read('.github/workflows/deploy.yml'))
  const release = deploy.jobs.build.strategy.matrix.include.find((entry) => entry.name === 'admin')
  for (const admin of [image, release]) {
    const apiBase = admin['build-args'].split(/\r?\n/).filter((arg) => arg.startsWith('VITE_API_BASE_URL='))
    assert.deepEqual(apiBase, [`VITE_API_BASE_URL=${build.env.VITE_API_BASE_URL}`])
  }
})

test('a branch decides against main, main only reports, and the image never decides', async () => {
  const ci = parse(await read('.github/workflows/ci.yml'))
  const steps = ci.jobs.build.steps
  const check = steps.find((step) => step.id === 'admin-size')
  const [onCandidate, onFirstCandidate, onMain, onBranch] = check.run.split(/\n\s*(?:elif|else)\b/)
  // A merge queue candidate decides against the measurement its base's run
  // saved under that commit, and only reports when there is none.
  assert.match(onCandidate, /"\$QUEUE" = true/)
  assert.match(onCandidate, /--enforce\s+\\?\s*--baseline "\$RUNNER_TEMP\/admin-size\/main\.json"/)
  assert.match(onFirstCandidate, /check-bundle-budget\.mjs admin\/dist --report/)
  assert.doesNotMatch(onFirstCandidate, /--enforce/)
  const restored = steps.find((step) => step.name === "Restore the base's admin size")
  const saved = steps.find((step) => step.name === "Save this commit's admin size")
  assert.equal(restored.with.key, 'admin-size-${{ needs.scope.outputs.base }}')
  assert.equal(saved.with.key, 'admin-size-${{ github.sha }}')
  assert.equal(restored.with.path, saved.with.path)
  assert.ok(steps.indexOf(restored) < steps.indexOf(check) && steps.indexOf(check) < steps.indexOf(saved))
  assert.match(onMain, /refs\/heads\/main/)
  assert.match(onMain, /check-bundle-budget\.mjs admin\/dist --report/)
  assert.doesNotMatch(onMain, /--enforce/)
  assert.match(onBranch, /--enforce\s+\\?\s*--baseline "\$RUNNER_TEMP\/admin-size\/main\.json"/)
  const baseline = steps.find((step) => step.name === "Fetch main's admin size")
  assert.match(baseline.run, /admin-size-baseline\.mjs "\$RUNNER_TEMP\/admin-size\/main\.json"/)
  assert.ok(steps.indexOf(baseline) < steps.indexOf(check))
  const upload = steps.find((step) => step.id === 'admin-size-saved')
  assert.equal(upload.with.name, ARTIFACT)
  assert.ok(upload.with.path.endsWith(`/${MEASUREMENT_FILE}`))
  assert.match(upload.if, /github\.ref == 'refs\/heads\/main'/)

  const scripts = JSON.parse(await read('admin/package.json')).scripts
  assert.match(scripts['build:image'], /check-bundle-budget\.mjs --report$/)
  assert.match(scripts.build, /check-bundle-budget\.mjs$/)
  const dockerfile = await read('infrastructure/docker/Dockerfile.admin')
  assert.match(dockerfile, /pnpm --filter @nessie\/admin run build:image/)
  const turboBuilds = dockerfile.split('\n').filter((line) => line.includes('turbo run build'))
  assert.equal(turboBuilds.length, 1)
  assert.match(turboBuilds[0], /--filter=@nessie\/admin\.\.\. --filter=!@nessie\/admin /,
    'Turbo builds the dependencies; the deciding `build` script never runs in the image')
})

test('the report job cannot fail the run and holds only what it needs', async () => {
  const ci = parse(await read('.github/workflows/ci.yml'))
  const report = ci.jobs['admin-size-report']
  assert.equal(report['continue-on-error'], true)
  assert.deepEqual(report.permissions, { contents: 'read', actions: 'read', issues: 'write' })
  assert.equal(report.needs, 'build')
  assert.match(report.if, /github\.ref == 'refs\/heads\/main'/)
  assert.deepEqual(ci.permissions, { contents: 'read', actions: 'read' }, 'no other job can write issues')
  for (const [name, job] of Object.entries(ci.jobs)) {
    if (name !== 'admin-size-report') assert.equal(job.permissions, undefined, `${name} keeps the workflow's read-only token`)
  }
  assert.equal(report.steps.find((step) => String(step.uses).startsWith('actions/download-artifact@')).with.name, ARTIFACT)
})
