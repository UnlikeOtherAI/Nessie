import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { selectToolGroupTrials } from '@nessie/worker/tool-groups'
import { claimToolGroupEvaluation, readToolGroupEvaluation,
  writeToolGroupEvaluation } from '../src/services/tool-group-evaluation-store.js'

import { claimEvaluationAttempt, readEvaluationAttempt, writeEvaluationAttempt, listEvaluationCampaigns }
  from '../src/services/tool-group-evaluation-campaign-store.js'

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

dbTest('campaign logical trial claims fence two replicas without altering the legacy unique claim', async t => {
  const first = new PrismaClient(), second = new PrismaClient()
  const organization = await first.organization.create({ data: { name: 'Campaign claim fixture' } })
  t.after(async () => {
    await first.organization.delete({ where: { id: organization.id } })
    await first.$disconnect()
    await second.$disconnect()
  })
  const project = await first.project.create({ data: { organizationId: organization.id, name: 'Campaign fixture' } })
  const team = await first.team.create({ data: { projectId: project.id, name: 'Campaign fixture' } })
  const scope = { organizationId: organization.id, teamId: team.id, createdByUserId: randomUUID() }
  const selector = selectToolGroupTrials({ modelPreset: 'qwen3.8-27b' })[0]!
  const campaign = await first.toolGroupEvaluationCampaign.create({ data: { ...scope,
    suiteId: 'core-v1', bankHash: selector.bankHash, lineage: { kind: 'initial' }, manifest: {},
    plannedSelectors: [selector], sourceRevision: 'trusted-fixture-revision',
  } })
  await first.toolGroupEvaluationCampaign.create({ data: { ...scope, createdByUserId: randomUUID(),
    suiteId: 'core-v1', bankHash: selector.bankHash, lineage: { kind: 'initial' }, manifest: {},
    plannedSelectors: [selector], sourceRevision: 'trusted-fixture-revision',
  } })
  const owned = await listEvaluationCampaigns(second, scope, { limit: 1 })
  assert.equal(owned.meta.total, 1)
  assert.equal(owned.data[0]!.campaignId, campaign.id)
  const legacy = await claimToolGroupEvaluation(first, scope, selector, null)
  const before = await first.toolGroupEvaluationTrial.findUniqueOrThrow({ where: { id: legacy.row.id } })
  const [left, right] = await Promise.all([
    claimEvaluationAttempt(first, scope, campaign, selector, 'trusted-fixture-revision'),
    claimEvaluationAttempt(second, scope, campaign, selector, 'trusted-fixture-revision'),
  ])
  assert.equal(Number(left.claimed) + Number(right.claimed), 1)
  assert.equal(left.row.id, right.row.id)
  assert.notEqual(left.row.id, legacy.row.id)
  assert.notEqual(left.row.id, selector.trialId)
  await assert.rejects(readEvaluationAttempt(second, { ...scope, createdByUserId: randomUUID() },
    campaign.id, selector.trialId),
    { code: 'EVALUATION_NOT_FOUND' })
  await writeEvaluationAttempt(first, left.row, { state: 'unknown', failureCode: 'FIXTURE_AMBIGUOUS_DISPATCH' })
  const held = await claimEvaluationAttempt(second, scope, campaign, selector, 'trusted-fixture-revision')
  assert.equal(held.claimed, false)
  assert.equal(held.row.state, 'unknown')
  await assert.rejects(writeEvaluationAttempt(second, right.row, { state: 'completed' }), { code: 'EVALUATION_CLAIM_LOST' })
  assert.deepEqual(await first.toolGroupEvaluationTrial.findUniqueOrThrow({ where: { id: legacy.row.id } }), before)
})
