import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import { learningRunManifestSchema } from '@deep/agent'

import { armSpec } from '../test-harness/learning/arms.js'
import { fixtureById } from '../test-harness/learning/fixtures/index.js'
import { buildManifest } from '../test-harness/learning/manifest.js'
import { assertPreparedAgents, learningAssignments, readPreparedPlan, resolveLearningReader, resolveLearningWriterCap,
  type PreparedPlan }
  from '../test-harness/learning/plan.js'

const fixture = fixtureById('NF-01')
const arms = [armSpec('B0'), armSpec('B5')]
const assignments = learningAssignments([fixture], arms, 2)
const rows = assignments.map(({ fixture, arm, repeat, taskId }) => {
  const key = { fixtureId: fixture.id, armId: arm.id, repeat }
  const scope = { agentId: randomUUID(), channelId: randomUUID(), organizationId: randomUUID(),
    projectId: randomUUID(), teamId: randomUUID(), userId: randomUUID() }
  return { ...key, taskId, org: { ...key, scope, connector: null, goldSkill: null }, episodeRuns: [] }
})
const plan: PreparedPlan = { version: 1, mode: 'live', reader: { model: 'strata-reader', effort: 'low' }, prepared: rows }

test('prepared plans must contain each assigned fixture, task, arm and repeat exactly once', () => {
  const [row, ...rest] = rows
  assert.ok(row)
  assert.deepEqual(readPreparedPlan({ ...plan, prepared: [...rows].reverse() }, assignments).prepared, rows)
  assert.throws(() => readPreparedPlan(rest, assignments), /Missing assignment/)
  assert.throws(() => readPreparedPlan([...rows, row], assignments), /Duplicate assignment/)
  for (const change of [{ fixtureId: 'NF-02' }, { taskId: 'other-task' }, { armId: 'B3' }, { repeat: 3 }]) {
    assert.throws(() => readPreparedPlan([{ ...row, ...change }, ...rest], assignments), /Unexpected assignment/)
  }
  assert.throws(() => readPreparedPlan([{ ...row, org: { ...row.org, armId: 'B3' } }, ...rest], assignments),
    /Organisation does not match/)
  assert.throws(() => learningAssignments([fixture, fixture], arms, 2), /Duplicate learning assignment/)
})

test('a resumed plan uses its frozen model and effort and checks all prepared agents', () => {
  const { plan: frozen, prepared } = readPreparedPlan(plan, assignments)
  const reader = resolveLearningReader({ mode: 'live' }, frozen)
  assert.deepEqual(reader, { model: 'strata-reader', effort: 'low' })
  assert.deepEqual(resolveLearningReader({ mode: 'live', model: reader.model, effort: 'low' }, undefined), reader)
  assert.throws(() => resolveLearningReader({ mode: 'live', model: 'other' }, frozen), /--model does not match/)
  assert.throws(() => resolveLearningReader({ mode: 'live', effort: 'high' }, frozen), /--effort does not match/)
  assert.throws(() => resolveLearningReader({ mode: 'live', effort: 'fast' }, undefined), /Invalid enum value/)
  assert.throws(() => resolveLearningReader({ mode: 'live', variant: 431 }, frozen), /fixture variant must match/)

  const route = { provider: 'openai', model: reader.model }
  const agents = prepared.map(({ org: { scope } }) => ({ id: scope.agentId, organizationId: scope.organizationId,
    ...route, effort: 'low' as const }))
  assert.doesNotThrow(() => assertPreparedAgents(prepared, agents, route, reader.effort))
  const last = agents.at(-1)!
  assert.throws(() => assertPreparedAgents(prepared, agents.slice(0, -1), route, reader.effort), /agent is missing/)
  assert.throws(() => assertPreparedAgents(prepared, [...agents.slice(0, -1), { ...last, model: 'other' }],
    route, reader.effort), /agent model differs/)
  assert.throws(() => assertPreparedAgents(prepared, [...agents.slice(0, -1), { ...last, effort: 'medium' }],
    route, reader.effort), /agent effort differs/)
})

test('legacy plans accept the original model selection without an explicit effort', () => {
  const legacy = readPreparedPlan(rows, assignments)
  assert.equal(legacy.plan, null)
  assert.deepEqual(resolveLearningReader({ mode: 'live', model: plan.reader.model }, legacy.plan),
    { model: plan.reader.model, effort: undefined })
  assert.throws(() => resolveLearningReader({ mode: 'live', effort: 'low' }, legacy.plan), /Prepare a new plan/)
})

test('only a new prospective plan can freeze the registered writer override', () => {
  const feedbackWriterRevision = 'a'.repeat(40)
  const frozen = readPreparedPlan({ ...plan, writerMaxCompletionTokens: 3_200, feedbackWriterRevision }, assignments).plan
  assert.equal(resolveLearningWriterCap(true, undefined), 3_200)
  assert.equal(resolveLearningWriterCap(undefined, frozen), 3_200)
  assert.equal(resolveLearningWriterCap(undefined, plan), undefined)
  assert.equal(resolveLearningWriterCap(undefined, null), undefined)
  assert.throws(() => resolveLearningWriterCap(true, plan), /Prepare a new plan/)
  assert.throws(() => resolveLearningWriterCap(true, null), /Prepare a new plan/)
  assert.equal(frozen?.feedbackWriterRevision, feedbackWriterRevision)
  assert.throws(() => readPreparedPlan({ ...plan, writerMaxCompletionTokens: 3_200 }, assignments))
  assert.throws(() => readPreparedPlan({ ...plan, writerMaxCompletionTokens: 6_400, feedbackWriterRevision }, assignments))
})

test('the manifest reports the selected reader effort', (t) => {
  const owner = process.env['NESSIE_LEARNING_OWNER']
  process.env['NESSIE_LEARNING_OWNER'] = 'learning-plan-control'
  t.after(() => {
    if (owner === undefined) delete process.env['NESSIE_LEARNING_OWNER']
    else process.env['NESSIE_LEARNING_OWNER'] = owner
  })
  const repoRoot = fileURLToPath(new URL('../../', import.meta.url))
  const reader = resolveLearningReader({ mode: 'live' }, plan)
  const manifest = learningRunManifestSchema.parse(buildManifest({ repoRoot, mode: 'live', ...reader,
    sourceRevision: 'a'.repeat(40), experimentId: 'learning-plan-test', fixtures: [fixture], arms, repeats: 2 }))
  assert.equal(manifest.worker.modelSnapshot, plan.reader.model)
  assert.equal(manifest.worker.reasoningMode, 'low')
})

test('evaluate refuses an incomplete plan before creating output or connecting to the database', () => {
  const directory = mkdtempSync(join(tmpdir(), 'nessie-learning-plan-'))
  try {
    const output = join(directory, 'output')
    const planPath = join(directory, 'plan.json')
    writeFileSync(planPath, JSON.stringify(rows.slice(0, -1)))
    const worker = fileURLToPath(new URL('..', import.meta.url))
    const result = spawnSync(process.execPath, ['--import', 'tsx', 'test-harness/learning/run.ts', '--phase=evaluate',
      '--fixture=NF-01', '--arm=B0,B5', '--repeats=2', `--plan=${planPath}`, `--output=${output}`], {
      // A cold source checkout can spend more than 15 seconds loading the schemas on Windows.
      cwd: worker, encoding: 'utf8', timeout: 60_000,
      env: { ...process.env, DATABASE_URL: 'postgresql://localhost:1/learning-plan-control' },
    })
    assert.ifError(result.error)
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /Missing assignment in prepared plan/)
    assert.equal(existsSync(output), false)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
