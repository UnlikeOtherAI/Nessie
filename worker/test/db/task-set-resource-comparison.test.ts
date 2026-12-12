import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { claimRunExecution, readRunAuthorityOrigin } from '@nessie/db'
import { assertTaskSetDisclosure, TaskSetError } from '@nessie/team-admin'
import { registerTaskSetRoutes } from '../../../api/src/routes/task-sets.js'
import { triggerResourceApi } from '../../../api/test/fixtures/trigger-resource-api.js'
import { assertNestedEvidenceDatabase, freezeNestedRead } from '../../test-harness/nested-resource-plan.js'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import type { ExecutionDependencies } from '../../src/run/execute/types.js'
import { claimTaskSetItem } from '../../src/task-sets/admission.js'
import { processTaskSetItem } from '../../src/task-sets/processor.js'
import { seedTaskSetRecoveryFixture } from '../../src/task-sets/recovery-fixture.js'

test('task-set processor rechecks assigned item input on journal recovery', {
  skip: !process.env.NESSIE_NESTED_RESOURCE_EVIDENCE,
}, async t => {
  assertNestedEvidenceDatabase()
  const f = await seedTaskSetRecoveryFixture(t)
  const { prisma } = f
  const scope = { organizationId: f.organization.id, projectId: f.project.id, teamId: f.team.id,
    userId: f.user.id, channelId: f.channel.id, agentId: f.agent.id }
  await prisma.teamMember.create({ data: { teamId: scope.teamId, userId: scope.userId } })
  await prisma.projectMember.create({ data: { projectId: scope.projectId, userId: scope.userId, role: 'member' } })
  const room = await prisma.channel.create({ data: { organizationId: scope.organizationId, projectId: scope.projectId,
    teamId: scope.teamId, slug: randomUUID(), label: 'Source', visibility: 'private', members: { create: { userId: scope.userId } } } })
  const set = await f.createAdmitted()
  const item = await prisma.taskSetItem.findFirstOrThrow({ where: { taskSetId: set.id, sequence: 1 } })
  const marker = 'Restricted assigned item ' + randomUUID()
  const disclosure = { classified: true, basisScopes: [{ scopeType: 'channel', scopeId: room.id }], disclosureSources: [] }
  await prisma.taskSetItem.update({ where: { id: item.id }, data: { input: { marker }, disclosure } })
  const observation = await freezeNestedRead('15.01', 'read-assigned-item', {
    team: scope.teamId, taskScope: set.id, actor: scope.userId, requester: scope.userId,
    allowTarget: item.id, denyTarget: item.id })
  const api = await triggerResourceApi(t, scope, f.user.id, { register: registerTaskSetRoutes })
  const claim = await claimTaskSetItem(prisma, set.id)
  assert.ok(claim && !('blocked' in claim))
  const fence = randomUUID()
  assert.equal((await claimRunExecution(prisma, claim.attempt.runId, fence)).claimed, true)
  await prisma.taskSetAttempt.update({ where: { id: claim.attempt.id }, data: { steps: [{
    id: randomUUID(), sequence: 0, inputHash: randomUUID(), createdAt: new Date().toISOString(),
    completedAt: new Date().toISOString(), result: { outputText: 'Journaled result', finishReason: 'stop',
      toolCalls: [], invocations: [] },
  }] } })
  const deps = { prisma, humanAuthorityAdmission: localFixtureAdmission(prisma) } as ExecutionDependencies
  for (const arm of ['allow', 'deny'] as const) {
    if (arm === 'deny') await prisma.channelMember.deleteMany({ where: { channelId: room.id, userId: scope.userId } })
    const attempts = observation.plan[arm].attempts
    const http = await api.withEvidenceAttempt(attempts.api, () => api.observeItem(set.id, item.id))
    assert.equal(http.principal, scope.userId)
    assert.equal(http.team, scope.teamId)
    await observation.save(arm + '-api.json', { attempts, principal: scope.userId, target: item.id, ...http })
    assert.equal(http.status, arm === 'allow' ? 200 : 403, http.body)
    assert.equal(http.body.includes(marker), arm === 'allow')
    const source = await assertTaskSetDisclosure(prisma, f.actor, claim.item.disclosure)
      .then(() => 'allowed', (error: unknown) => { if (error instanceof TaskSetError) return error.code; throw error })
    const reads: unknown[] = []
    const watched = { ...claim.item, get input() { reads.push(claim.item.input); return claim.item.input } }
    const result = await processTaskSetItem(deps, { ...claim, item: watched }, fence, 'pending')
      .then(value => value.result, (error: unknown) => {
        if (error instanceof TaskSetError) return error.code
        throw error
      })
    const runId = claim.attempt.runId
    const actor = await readRunAuthorityOrigin(prisma, { runId, organizationId: scope.organizationId })
    assert.equal(actor?.actor.actorType, 'user')
    assert.equal(actor.actor.actorId, http.principal)
    assert.equal(actor.tenant.teamId, http.team)
    const receipt = await prisma.independentRunAdmissionReceipt.findUniqueOrThrow({ where: { runId } })
    const run = await prisma.run.findUniqueOrThrow({ where: { id: runId }, select: { id: true, startedAt: true } })
    await observation.save(arm + '-worker.json', { attempts, principal: scope.userId, target: item.id, source, reads,
      result, run, actor: { userId: actor.actor.actorId, teamId: actor.tenant.teamId },
      boundary: 'task-set-journal-recovery', lineage: receipt.nestedLineage })
    assert.equal(source, arm === 'allow' ? 'allowed' : 'TASK_SET_SOURCE_ACCESS')
    assert.equal(result, arm === 'allow' ? 'Journaled result' : 'TASK_SET_SOURCE_ACCESS')
    assert.equal(reads.some(value => JSON.stringify(value).includes(marker)), arm === 'allow')
  }
  await observation.finish()
})
