import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { enqueueWorkflowContinuationForAdmittedTarget } from '../src/mechanical-child-effects.js'
import { createQueueTeamFixture } from './helpers/queue-team-fixture.js'

test('actual restricted PostgreSQL expiry handoffs retain the original workflow authorizer', async (t) => {
  const f = await createQueueTeamFixture()
  const runner = await f.offlineFixture.executionRunner.create({ data: {
    provider: 'docker', label: `handoff-${randomUUID()}`,
  } })
  const owned = { where: { organizationId: f.organization.id } }
  try {
    const instances = []
    for (const index of [0, 1] as const) {
      instances.push(await f.runTeam(index, async () => {
        const owner = { organizationId: f.organization.id, teamId: f.teams[index]!.id }
        const actor = { ...owner, createdByActorType: 'user', createdByActorId: f.human.id }
        const template = await f.db.workflowTemplate.create({ data: { ...actor, name: 'Expiry handoff' } })
        const installation = await f.db.workflowInstallation.create({ data: { ...actor,
          workflowTemplateId: template.id, workflowTemplateVersion: 1 } })
        const workflow = await f.db.workflowRun.create({ data: { ...owner, installationId: installation.id,
          startedByActorType: 'user', startedByActorId: f.human.id, status: 'running' } })
        const step = await f.db.workflowStepRun.create({ data: { ...owner, workflowRunId: workflow.id,
          stepKey: 'environment', stepType: 'environment_launch', title: 'Environment', sequence: 0, status: 'running' } })
        const environment = await f.db.executionEnvironmentTemplate.create({ data: {
          ...actor, name: 'Expiry handoff', provider: 'docker', mode: 'container',
        } })
        const instance = await f.db.executionEnvironmentInstance.create({ data: { ...owner,
          templateId: environment.id, workflowRunId: workflow.id, workflowStepRunId: step.id,
          launchedByActorType: 'user', launchedByActorId: f.human.id, status: 'provisioning' } })
        const lease = await f.db.executionLease.create({ data: { ...owner, instanceId: instance.id,
          runnerId: runner.id, leaseToken: randomUUID(), status: 'acknowledged',
          expiresAt: new Date(Date.now() - 60_000) } })
        const liveLease = await f.db.executionLease.create({ data: { ...owner, instanceId: instance.id,
          runnerId: runner.id, leaseToken: randomUUID(), status: 'acknowledged',
          expiresAt: new Date(Date.now() + 300_000) } })
        assert.ok(workflow.sourceAuthorityRef && workflow.sourceAuthorityFence)
        assert.equal(instance.sourceAuthorityRef, workflow.sourceAuthorityRef)
        return { instance, lease, liveLease, workflow }
      }))
    }
    const ready = await f.runTeam(0, async () => {
      const original = instances[0]!.instance
      const step = await f.db.workflowStepRun.create({ data: {
        organizationId: f.organization.id, teamId: f.teams[0]!.id,
        workflowRunId: instances[0]!.workflow.id, stepKey: 'ready-environment',
        stepType: 'environment_launch', title: 'Ready environment', sequence: 1, status: 'running',
      } })
      const instance = await f.db.executionEnvironmentInstance.create({ data: {
        organizationId: f.organization.id, teamId: f.teams[0]!.id,
        templateId: original.templateId, workflowRunId: original.workflowRunId,
        workflowStepRunId: step.id,
        launchedByActorType: 'user', launchedByActorId: f.human.id, status: 'ready',
      } })
      const lease = await f.db.executionLease.create({ data: {
        organizationId: f.organization.id, teamId: f.teams[0]!.id, instanceId: instance.id,
        runnerId: runner.id, leaseToken: randomUUID(), status: 'acknowledged',
        expiresAt: new Date(Date.now() - 60_000),
      } })
      return { instance, lease }
    })
    await t.test('a human session cannot mint a mechanical handoff', () => f.run(async () => {
      await assert.rejects(f.db.$transaction((tx) =>
        enqueueWorkflowContinuationForAdmittedTarget(tx, { instanceId: instances[0]!.instance.id })))
    }))
    const dispatch = await f.createDispatch()
    const completed = new Set<string>()
    let readyLeaseExpired = false
    await t.test('only the winning terminal transaction creates the fixed child', async () => {
      await dispatch.runTeamSweep('execution_lease_expire', async (target, authority) => {
        if (target.organizationId !== f.organization.id) return
        if (target.id === ready.lease.id) {
          await authority.runWithFreshClaimAuthority(async () => {
            await f.db.$transaction((tx) => tx.executionLease.update({
              where: { id: ready.lease.id }, data: { status: 'expired', completedAt: new Date() },
            }))
            await assert.rejects(f.db.$transaction((tx) => tx.executionEnvironmentInstance.update({
              where: { id: ready.instance.id }, data: {
                status: 'failed', errorMessage: 'EXECUTION_LEASE_EXPIRED', lastHeartbeatAt: new Date(),
              },
            })))
            await assert.rejects(f.db.$transaction((tx) =>
              enqueueWorkflowContinuationForAdmittedTarget(tx, { instanceId: ready.instance.id })))
          })
          readyLeaseExpired = true
          return
        }
        const index = f.teams.findIndex((team) => team.id === target.teamId)
        assert.ok(index === 0 || index === 1)
        const current = instances[index]!
        assert.equal(target.id, current.lease.id)
        await authority.runWithFreshClaimAuthority(async () => {
          assert.equal(await f.db.executionLease.findUnique({ where: { id: current.liveLease.id } }), null)
          assert.equal(await f.db.executionEnvironmentInstance.findUnique({
            where: { id: instances[1 - index]!.instance.id },
          }), null)
          await assert.rejects(f.db.$transaction((tx) =>
            enqueueWorkflowContinuationForAdmittedTarget(tx, { instanceId: current.instance.id })))
          await assert.rejects(f.db.$transaction((tx) => enqueueWorkflowContinuationForAdmittedTarget(tx, {
            instanceId: instances[1 - index]!.instance.id,
          })))
          await assert.rejects(f.db.$transaction((tx) => tx.executionLease.update({
            where: { id: current.lease.id }, data: { status: 'completed', completedAt: new Date() },
          })))
        })
        let phase = 'lease transition'
        await authority.runWithFreshClaimAuthority(() => f.db.$transaction(async (tx) => {
          await tx.executionLease.update({ where: { id: current.lease.id }, data: {
            status: 'expired', completedAt: new Date(),
          } })
          phase = 'instance transition'
          await tx.executionEnvironmentInstance.update({ where: { id: current.instance.id }, data: {
            status: 'failed', errorMessage: 'EXECUTION_LEASE_EXPIRED', lastHeartbeatAt: new Date(),
          } })
          phase = 'fixed child insertion'
          assert.equal(await enqueueWorkflowContinuationForAdmittedTarget(tx, {
            instanceId: current.instance.id,
          }), true)
          phase = 'repeat child insertion'
          assert.equal(await enqueueWorkflowContinuationForAdmittedTarget(tx, {
            instanceId: current.instance.id,
          }), false)
        })).catch((error: Error) => { error.message = `${phase}: ${error.message}`; throw error })
        await assert.rejects(authority.runWithFreshClaimAuthority(() => f.db.$transaction((tx) =>
          enqueueWorkflowContinuationForAdmittedTarget(tx, { instanceId: current.instance.id }))))
        completed.add(target.teamId)
      })
      assert.equal(completed.size, 2)
      assert.equal(readyLeaseExpired, true)
    })
    await t.test('an expired lease leaves a ready environment running and creates no child', () => f.runTeam(0, async () => {
      const retained = await f.db.executionEnvironmentInstance.findUniqueOrThrow({ where: { id: ready.instance.id } })
      assert.equal(retained.status, 'ready')
      assert.equal(retained.errorMessage, null)
      assert.equal(await f.db.queueJob.count({ where: {
        topic: 'workflow.environment.finish', payload: { path: ['instanceId'], equals: ready.instance.id },
      } }), 0)
    }))
    await t.test('each child carries its own original human snapshot and no caller payload', async () => {
      for (const index of [0, 1] as const) await f.runTeam(index, async () => {
        const child = await f.db.queueJob.findFirstOrThrow({ where: { topic: 'workflow.environment.finish' } })
        assert.deepEqual(child.payload, { instanceId: instances[index]!.instance.id })
        assert.equal(child.authorizerUserId, f.human.id)
        assert.equal(child.sourceAuthorityRef, instances[index]!.workflow.sourceAuthorityRef)
        assert.equal(child.sourceAuthorityFence, instances[index]!.workflow.sourceAuthorityFence)
        assert.equal(child.attempt, 0)
        assert.equal(child.maxAttempts, 3)
        assert.equal(child.status, 'pending')
      })
    })
  } finally {
    await f.offlineFixture.executionLease.deleteMany(owned)
    await f.offlineFixture.executionEnvironmentInstance.deleteMany(owned)
    await f.offlineFixture.executionEnvironmentTemplate.deleteMany(owned)
    await f.offlineFixture.workflowRun.deleteMany(owned)
    await f.offlineFixture.workflowInstallation.deleteMany(owned)
    await f.offlineFixture.workflowTemplate.deleteMany(owned)
    await f.offlineFixture.executionRunner.delete({ where: { id: runner.id } })
    await f.close()
  }
})
