import assert from 'node:assert/strict'
import test from 'node:test'

import { createSecurityProject } from '../src/services/deeptest-projects.js'
import { getReviewProjectDetail } from '../src/services/deeptest-review-detail.js'
import { mapReviewState, reviewWillRun } from '../src/services/deeptest-mapper.js'
import { actorFor, ALICE_ID, createDeepTestWorld } from './support/deeptest-world.js'

const alice = actorFor(ALICE_ID, 'uoa-alice')
const PROJECT = {
  name: 'Payments API',
  host: 'git' as const,
  repository: 'https://git.northwind.test/payments.git',
  branch: 'main',
  userIds: [],
}

const refuses = async () => {
  throw new Error('investigation is preparing; cannot move to running')
}

const signedWorld = () => {
  const world = createDeepTestWorld()
  world.kycBySub['uoa-alice'] = { state: 'verified', verified_at: '2026-12-20T10:30:00.000Z', verified_name: 'Alice' }
  world.signContract()
  return world
}

test('a project whose first review exists but cannot run by itself says so, and offers Review again', async () => {
  const { deps, deepTestClient } = signedWorld()
  deepTestClient.createInvestigation = async () => ({ id: 'inv-1', status: 'blocked' })
  deepTestClient.startInvestigation = refuses
  deepTestClient.getInvestigation = async () => ({ id: 'inv-1', status: 'blocked' })
  deepTestClient.listInvestigations = async () => []

  const created = await createSecurityProject(deps, alice, 'req-1', PROJECT)
  assert.deepEqual([created.investigationId, created.reviewStarted], ['inv-1', false])

  const detail = await getReviewProjectDetail(deps, alice, 'req-2', created.projectId)
  assert.equal(detail.project.review?.state, 'stuck')
})

test('a start refused while DeepTest is still preparing is a review that starts by itself', async () => {
  const { deps, deepTestClient } = signedWorld()
  deepTestClient.createInvestigation = async () => ({ id: 'inv-1', status: 'preparing' })
  deepTestClient.startInvestigation = refuses

  const created = await createSecurityProject(deps, alice, 'req-1', PROJECT)
  assert.deepEqual([created.investigationId, created.reviewStarted], ['inv-1', true])
})

test('a project whose review could not be created has no review and did not start one', async () => {
  const { deps, deepTestClient } = signedWorld()
  deepTestClient.createInvestigation = async () => {
    throw new Error('DeepTest is unavailable')
  }

  const created = await createSecurityProject(deps, alice, 'req-1', PROJECT)
  assert.deepEqual([created.investigationId, created.reviewStarted], [null, false])
})

test('a review counts as started only when it runs without anybody doing anything more', () => {
  for (const status of ['created', 'preparing', 'queued', 'running', 'completed']) {
    assert.equal(reviewWillRun(status), true, status)
  }
  for (const status of ['paused', 'blocked', 'failed', 'cancelled']) {
    assert.equal(reviewWillRun(status), false, status)
  }
  assert.equal(mapReviewState('blocked'), 'stuck')
})
