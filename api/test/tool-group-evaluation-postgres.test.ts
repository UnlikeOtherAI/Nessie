import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { selectToolGroupTrials } from '@nessie/worker/tool-groups'
import { claimToolGroupEvaluation, readToolGroupEvaluation,
  writeToolGroupEvaluation } from '../src/services/tool-group-evaluation-store.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('two independent database clients claim a fixed team trial once and retain an unsettled fence', async t => {
  const first = new PrismaClient(), second = new PrismaClient()
  const organization = await first.organization.create({ data: { name: 'Tool evaluation fixture' } })
  t.after(async () => {
    await first.organization.delete({ where: { id: organization.id } })
    await first.$disconnect()
    await second.$disconnect()
  })
  const project = await first.project.create({ data: { organizationId: organization.id, name: 'Evaluation fixture' } })
  const team = await first.team.create({ data: { projectId: project.id, name: 'Evaluation fixture' } })
  const scope = { organizationId: organization.id, teamId: team.id, createdByUserId: randomUUID() }
  const selector = selectToolGroupTrials({ modelPreset: 'qwen3.8-27b' })[0]!
  const [left, right] = await Promise.all([
    claimToolGroupEvaluation(first, scope, selector, null),
    claimToolGroupEvaluation(second, scope, selector, null),
  ])
  assert.equal(Number(left.claimed) + Number(right.claimed), 1)
  assert.equal(left.row.id, right.row.id)
  assert.equal((await claimToolGroupEvaluation(second, scope, selector, null)).claimed, false)
  assert.equal((await readToolGroupEvaluation(second, scope, selector.trialId)).state, 'started')
  await assert.rejects(readToolGroupEvaluation(second, { ...scope, createdByUserId: randomUUID() }, selector.trialId),
    { code: 'EVALUATION_NOT_FOUND' })
  await assert.rejects(claimToolGroupEvaluation(second, scope, { ...selector, modelPreset: 'deepseek-flash' }, null),
    { code: 'EVALUATION_SELECTOR_CONFLICT' })
  await writeToolGroupEvaluation(first, left.row, { state: 'unknown', failureCode: 'FIXTURE_LOST_RESPONSE' })
  assert.equal((await claimToolGroupEvaluation(second, scope, selector, null)).row.state, 'unknown')
  await assert.rejects(writeToolGroupEvaluation(second, right.row, { state: 'completed' }), { code: 'EVALUATION_CLAIM_LOST' })
})
