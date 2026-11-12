import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { parseDocument } from 'yaml'
import { CI_WORKFLOW_NAME, decideDeployGate } from './deploy-gate.mjs'
import './deploy-gate-request.test.mjs'
import './deploy-live-state.test.mjs'
import './deployment-secret-conversions.test.mjs'

const repository = 'UnlikeOtherAI/Nessie'
const olderSha = '1'.repeat(40)
const mainSha = '2'.repeat(40)
const middleSha = '3'.repeat(40)
const foreignSha = '4'.repeat(40)
const initialSha = '0'.repeat(40)

// main, newest first: the tip, one commit under it, then the oldest.
const mainCommits = [mainSha, middleSha, olderSha, initialSha]

const successfulRun = (sha = mainSha, overrides = {}) => ({
  id: 123,
  run_attempt: 1,
  conclusion: 'success',
  event: 'push',
  head_branch: 'main',
  head_repository: { full_name: repository },
  head_sha: sha,
  name: CI_WORKFLOW_NAME,
  repository: { full_name: repository },
  ...overrides,
})

const decide = (overrides = {}) => decideDeployGate({
  eventName: 'workflow_run',
  mainCommits,
  liveSha: initialSha,
  mainSha,
  ref: 'refs/heads/main',
  repository,
  workflowRun: successfulRun(),
  workflowRuns: [successfulRun()],
  ...overrides,
})

const workflow = parseDocument(await readFile(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8'))
const concurrencyExpression = workflow.get('concurrency').get('group').toString().trim()
const expressionMatch = /^\$\{\{([\s\S]*)\}\}$/.exec(concurrencyExpression)
if (!expressionMatch) throw new Error('deploy concurrency group must be a GitHub expression')

// The workflow uses only GitHub's boolean, equality and format operators. Run
// that exact expression rather than a mirrored policy helper, so a precedence
// change in the deployed YAML cannot silently change serialization semantics.
const concurrencyGroup = (github) => Function(
  'github',
  'format',
  `return (${expressionMatch[1]})`,
)(github, (template, value) => template.replace('{0}', String(value)))

const githubEvent = ({ eventName, ref = 'refs/heads/main', runId, workflowRun }) => ({
  event: { workflow_run: workflowRun },
  event_name: eventName,
  ref,
  repository,
  run_id: runId,
})

test('accepts the exact current main SHA after its trusted CI push succeeds', () => {
  assert.deepEqual(decide(), {
    behind: 0,
    ciRunId: 123,
    eligible: true,
    reason: 'current main tip passed trusted CI',
    sha: mainSha,
    sourceSha: mainSha,
    verifiedBy: 'own',
  })
})

test('does not deploy failed or cancelled CI completions', () => {
  for (const conclusion of ['failure', 'cancelled']) {
    assert.equal(decide({ workflowRun: successfulRun(mainSha, { conclusion }) }).eligible, false)
  }
})

test('manual dispatch obeys the same current-main CI gate', () => {
  assert.equal(decide({ eventName: 'workflow_dispatch', workflowRun: undefined }).sha, mainSha)
  assert.equal(decide({ eventName: 'workflow_dispatch', ref: 'refs/heads/release', workflowRun: undefined }).eligible, false)
})

test('rejects a CI payload from another repository', () => {
  const result = decide({
    workflowRun: successfulRun(mainSha, { head_repository: { full_name: 'attacker/Nessie' } }),
  })
  assert.equal(result.eligible, false)
})

test('rejects CI from a non-main branch', () => {
  const result = decide({ workflowRun: successfulRun(mainSha, { head_branch: 'feature' }) })
  assert.equal(result.eligible, false)
})

test('a delayed older successful event resolves the newer verified main tip', () => {
  const result = decide({
    workflowRun: successfulRun(olderSha),
    workflowRuns: [successfulRun(olderSha, { id: 100 }), successfulRun(mainSha, { id: 200 })],
  })
  assert.equal(result.sha, mainSha)
  assert.equal(result.ciRunId, 200)
})

// This is the behaviour change. It used to assert `eligible: false` — the tip
// or nothing — and that is exactly what froze production on 2026-09-18: the
// tip's CI was still running, so every deploy declined and shipped nothing for
// hours while reporting success. Falling back to the newest verified ancestor
// is the fix, and it gives up no safety: that commit is on main and has its
// own green trusted CI push run.
test('promotes the newest verified ancestor while the tip CI is still running', () => {
  const result = decide({
    workflowRun: successfulRun(middleSha),
    workflowRuns: [successfulRun(middleSha)],
  })
  assert.deepEqual(result, {
    behind: 1,
    ciRunId: 123,
    eligible: true,
    reason: 'main tip has no successful trusted CI push run yet — promoting the newest verified ancestor, 1 commit(s) behind the tip',
    sha: middleSha,
    sourceSha: middleSha,
    verifiedBy: 'own',
  })
})

test('a failed tip does not block the last good commit from shipping', () => {
  const result = decide({
    workflowRun: successfulRun(olderSha),
    workflowRuns: [successfulRun(olderSha), successfulRun(mainSha, { conclusion: 'failure' })],
  })
  assert.equal(result.sha, olderSha)
  assert.equal(result.behind, 2)
})

test('promotes the NEWEST verified ancestor, not merely a verified one', () => {
  const result = decide({
    workflowRun: successfulRun(olderSha),
    workflowRuns: [successfulRun(olderSha), successfulRun(middleSha)],
  })
  assert.equal(result.sha, middleSha)
})

test('never promotes a verified commit that is not on main', () => {
  const result = decide({
    workflowRun: successfulRun(foreignSha),
    workflowRuns: [successfulRun(foreignSha)],
  })
  assert.deepEqual(result, {
    eligible: false,
    reason: 'no commit on main has a successful trusted CI push run',
    stalled: true,
  })
})

test('an unreadable commit list cannot prove automatic progress over the live revision', () => {
  for (const commits of [[], undefined]) {
    assert.equal(decide({ mainCommits: commits }).eligible, false)
    assert.equal(
      decide({
        mainCommits: commits,
        workflowRun: successfulRun(middleSha),
        workflowRuns: [successfulRun(middleSha)],
      }).eligible,
      false,
    )
  }
})

// The two ways a run promotes nothing must not read alike: an ineligible
// wake-up is ordinary, a stall is the alarm the workflow fails the run on.
test('only a stall is flagged, never an ordinary ineligible wake-up', () => {
  // A push carries no CI run of its own, so an empty listing leaves nothing verified.
  const stall = decide({ eventName: 'push', workflowRun: undefined, workflowRuns: [] })
  assert.equal(stall.stalled, true)

  for (const ineligible of [
    decide({ workflowRun: successfulRun(mainSha, { conclusion: 'failure' }) }),
    decide({ workflowRun: successfulRun(mainSha, { head_branch: 'feature' }) }),
    decide({ eventName: 'workflow_dispatch', ref: 'refs/heads/release', workflowRun: undefined }),
  ]) {
    assert.equal(ineligible.eligible, false)
    assert.equal(ineligible.stalled, undefined)
  }
})

// The failure of 2026-09-29: three wake-ups in an hour, one of them for the
// tip's own green CI, declared "no commit on main has a successful trusted CI
// push run" because the run listing came back without any verified commit.
// The wake-up itself was that proof, and the gate threw it away.
test('the wake-up’s own successful main CI verifies its commit when the run listing shows nothing', () => {
  assert.deepEqual(decide({ workflowRuns: [] }), {
    behind: 0,
    ciRunId: 123,
    eligible: true,
    reason: 'current main tip passed trusted CI',
    sha: mainSha,
    sourceSha: mainSha,
    verifiedBy: 'own',
  })
})

test('the run listing keeps precedence when it names the same commit’s run', () => {
  const result = decide({
    workflowRun: successfulRun(mainSha, { id: 123 }),
    workflowRuns: [successfulRun(mainSha, { id: 456 })],
  })
  assert.equal(result.ciRunId, 456)
})

test('a wake-up proves only its own commit, and only main’s own history can be promoted', () => {
  // Not on main: proves nothing about any candidate.
  const foreign = decide({ workflowRun: successfulRun(foreignSha), workflowRuns: [] })
  assert.equal(foreign.eligible, false)
  assert.equal(foreign.stalled, true)

  // An older completion arriving late, with the listing empty: the gate walks
  // back from the tip to the one commit it can prove, and never past what is live.
  const older = decide({ workflowRun: successfulRun(olderSha, { id: 100 }), workflowRuns: [] })
  assert.equal(older.sha, olderSha)
  assert.equal(older.behind, 2)
  const live = decide({ liveSha: middleSha, workflowRun: successfulRun(olderSha, { id: 100 }), workflowRuns: [] })
  assert.equal(live.eligible, false)
  assert.equal(live.stalled, undefined)
})

test('a push or a manual dispatch carries no CI run, so an empty listing is still a stall', () => {
  for (const eventName of ['push', 'workflow_dispatch']) {
    const result = decide({ eventName, workflowRun: successfulRun(), workflowRuns: [] })
    assert.equal(result.eligible, false)
    assert.equal(result.stalled, true)
  }
})

test('concurrency supersession still promotes the newer verified main tip', () => {
  const result = decide({
    workflowRun: successfulRun(olderSha),
    workflowRuns: [successfulRun(mainSha), successfulRun(olderSha)],
  })
  assert.equal(result.sha, mainSha)
})

// A policy that reports a stall is worth nothing if the YAML does not act on
// it: the whole defect was a Deploy run that promoted nothing and still went
// green, so the wiring is asserted against the deployed workflow itself.
test('the workflow fails the run on a stall and publishes the decision', () => {
  const gate = workflow.get('jobs').get('gate')
  const outputs = gate.get('outputs')
  for (const key of ['behind', 'ci_run_id', 'eligible', 'live_sha', 'reason', 'sha', 'stalled']) {
    assert.ok(outputs.get(key), `the gate job must expose the '${key}' output`)
  }

  const steps = gate.get('steps').toJSON()
  const failing = steps.find((step) => String(step.if ?? '').includes("steps.resolve.outputs.stalled == 'true'"))
  assert.ok(failing, 'a step must be conditioned on the gate reporting a stall')
  assert.match(failing.run, /exit 1/, 'a stall must fail the run, not report success')

  const summary = steps.find((step) => String(step.run ?? '').includes('GITHUB_STEP_SUMMARY'))
  assert.ok(summary, 'the gate must write its decision to the run summary')
})

test('the workflow reads pinned host state before publication and passes the baseline to locked activation', () => {
  const jobs = workflow.get('jobs').toJSON()
  const gateSteps = jobs.gate.steps
  const liveRead = gateSteps.findIndex(step => step.name === 'Read verified live state over pinned SSH')
  const resolve = gateSteps.findIndex(step => step.id === 'resolve')
  assert.ok(liveRead >= 0 && liveRead < resolve)
  assert.match(gateSteps[liveRead].env.DEPLOY_SSH_KNOWN_HOSTS, /secrets\.DEPLOY_SSH_KNOWN_HOSTS/)
  assert.match(gateSteps[resolve].env.DEPLOY_LIVE_STATE_FILE, /live-state/)
  assert.equal(jobs.build.needs, 'gate')
  assert.match(jobs.build.if, /needs\.gate\.outputs\.eligible == 'true'/)
  const activation = jobs.deploy.steps.find(step => step.name.startsWith('Activate source,'))
  assert.match(activation.env.LIVE_SHA, /needs\.gate\.outputs\.live_sha/)
  assert.match(activation.run, /ssh -F "\$RUNNER_TEMP\/deploy-ssh\/config"/)
  assert.match(activation.run, /activate-deployment\.sh/)
  for (const step of [...gateSteps, ...jobs.deploy.steps]) assert.doesNotMatch(step.run ?? '', /ssh-keyscan/)
})

test('the actual workflow concurrency expression keeps eligible runs together and ignores others', () => {
  const manual = concurrencyGroup(githubEvent({ eventName: 'workflow_dispatch', runId: 1 }))
  const automatic = concurrencyGroup(githubEvent({ eventName: 'workflow_run', runId: 2, workflowRun: successfulRun() }))
  const pushed = concurrencyGroup(githubEvent({ eventName: 'push', runId: 6 }))
  const ignored = [
    githubEvent({ eventName: 'workflow_run', runId: 3, workflowRun: successfulRun(olderSha, { conclusion: 'failure' }) }),
    githubEvent({ eventName: 'workflow_run', runId: 4, workflowRun: successfulRun(olderSha, { conclusion: 'cancelled' }) }),
    githubEvent({ eventName: 'workflow_dispatch', ref: 'refs/heads/release', runId: 5 }),
    githubEvent({ eventName: 'push', ref: 'refs/heads/feature', runId: 7 }),
  ].map(concurrencyGroup)

  assert.equal(manual, 'deploy-production')
  assert.equal(automatic, 'deploy-production')
  // A push to main is an eligible wake-up too: waiting behind a running
  // deploy, it may replace a pending one, so it must resolve the newest
  // verified commit exactly as that one would have.
  assert.equal(pushed, 'deploy-production')
  assert.deepEqual(ignored, [
    'deploy-production-ignored-3',
    'deploy-production-ignored-4',
    'deploy-production-ignored-5',
    'deploy-production-ignored-7',
  ])
})

// ——— Tree-verified promotion ———
// main, newest first, with its first parents and trees: the tip merged a
// branch whose head (branchSha) has the tip's exact tree; the branch head's
// own history is a second parent and never main's state.
const tree = 'f'.repeat(40)
const branchSha = '5'.repeat(40)
const lineage = [
  { sha: mainSha, tree, parents: [middleSha, branchSha] },
  { sha: branchSha, tree, parents: [olderSha] },
  { sha: middleSha, tree: 'e'.repeat(40), parents: [olderSha] },
  { sha: olderSha, tree: 'd'.repeat(40), parents: [initialSha] },
  { sha: initialSha, tree: 'c'.repeat(40), parents: [] },
]
const branchRun = (overrides = {}) => ({
  ...successfulRun(branchSha, { head_branch: 'feat/x', id: 900 }),
  head_commit: { tree_id: tree },
  ...overrides,
})
const decideTree = (overrides = {}) => decide({
  branchRuns: [branchRun()],
  eventName: 'push',
  imageRunIds: [900],
  mainCommits: lineage,
  workflowRun: undefined,
  workflowRuns: [successfulRun(middleSha, { id: 200 })],
  ...overrides,
})

test('a push whose exact tree passed branch CI promotes that run’s images at once', () => {
  assert.deepEqual(decideTree(), {
    behind: 0,
    ciRunId: 900,
    eligible: true,
    reason: 'current main tip passed trusted CI on an identical tree (its tree passed CI on feat/x at 5555555555555555555555555555555555555555; that run\'s images are promoted)',
    sha: mainSha,
    sourceSha: branchSha,
    verifiedBy: 'tree',
  })
})

test('a tree match without the branch run’s saved images waits for main CI', () => {
  const result = decideTree({ imageRunIds: [] })
  assert.equal(result.sha, middleSha)
  assert.equal(result.verifiedBy, 'own')
})

// Branch CI tests only what differs from main, so the parent carries the rest.
test('a tree match needs its first parent verified too', () => {
  const result = decideTree({ workflowRuns: [successfulRun(olderSha, { id: 100 })] })
  assert.equal(result.sha, olderSha)
  assert.equal(result.behind, 2)
  assert.equal(result.verifiedBy, 'own')
})

test('a verified parent can itself be tree-verified', () => {
  const middleTree = 'e'.repeat(40)
  const result = decideTree({
    branchRuns: [branchRun(), branchRun({ head_sha: '6'.repeat(40), id: 901, head_commit: { tree_id: middleTree } })],
    imageRunIds: [900, 901],
    workflowRuns: [successfulRun(olderSha, { id: 100 })],
  })
  assert.equal(result.sha, mainSha)
  assert.equal(result.ciRunId, 900)
})

test('a commit whose own main CI failed is never verified through a branch', () => {
  const result = decideTree({
    workflowRuns: [successfulRun(middleSha, { id: 200 }), successfulRun(mainSha, { conclusion: 'failure', id: 201 })],
  })
  assert.equal(result.sha, middleSha)
})

test('only a trusted successful branch push run of CI can vouch for a tree', () => {
  for (const overrides of [
    { conclusion: 'failure' },
    { event: 'pull_request' },
    { name: 'Desktop CI' },
    { head_branch: 'main' },
    { head_repository: { full_name: 'attacker/Nessie' } },
    { head_commit: { tree_id: 'a'.repeat(40) } },
  ]) {
    assert.equal(decideTree({ branchRuns: [branchRun(overrides)] }).sha, middleSha, JSON.stringify(overrides))
  }
})

test('a branch commit reachable only through a merge is never a candidate', () => {
  // The branch head has its own identical-tree run and a verified parent, but
  // it was never main's state: only the first-parent chain is promotable.
  const result = decideTree({
    branchRuns: [branchRun()],
    imageRunIds: [900],
    mainCommits: lineage,
    workflowRuns: [successfulRun(olderSha, { id: 100 })],
  })
  assert.equal(result.sha, olderSha)
  assert.equal(result.verifiedBy, 'own')
})

test('a push is only a wake-up for main', () => {
  assert.deepEqual(decideTree({ ref: 'refs/heads/feature' }), { eligible: false, reason: 'push is not to main' })
})

// ——— What is already live ———
test('an automatic wake-up does not ship what production already runs', () => {
  assert.deepEqual(decide({ liveSha: mainSha }), { eligible: false, reason: `${mainSha} is already live` })
  assert.deepEqual(decideTree({ liveSha: mainSha }), { eligible: false, reason: `${mainSha} is already live` })
})

test('an automatic wake-up never rolls production back', () => {
  const result = decide({
    liveSha: mainSha,
    workflowRun: successfulRun(olderSha),
    workflowRuns: [successfulRun(olderSha)],
  })
  assert.deepEqual(result, {
    eligible: false,
    reason: `production already runs ${mainSha}, newer than the newest verified commit ${olderSha}`,
  })
})

test('a newer verified commit ships over the live one, and a manual dispatch always ships', () => {
  assert.equal(decide({ liveSha: middleSha }).sha, mainSha)
  assert.equal(decide({ eventName: 'workflow_dispatch', liveSha: mainSha, workflowRun: undefined }).sha, mainSha)
  // Unorderable live state cannot grant automatic rollback authority.
  assert.equal(decide({ liveSha: foreignSha }).eligible, false)
})
