import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { Pool } from 'pg'
import { getDispatchControl } from '@nessie/db'

import { dispatchQueue } from '../src/worker-dispatch-state.js'
import { assertGenuineControlRuntime, createWorkerControlServices,
  runFixedWorkerControlPurpose, runOriginalControlTickAction } from '../src/worker-control-purpose.js'
import { freshTeamAuthority } from '../src/team-authority-context.js'
import { withQueueTeamFixture } from './helpers/queue-team-fixture.js'

test('runner registry uses original boots and capacity uses original execution claims in restricted PostgreSQL', async (t) => {
  await withQueueTeamFixture(async (f) => {
    const first = await f.createDispatch(), second = await f.createDispatch()
    const a = dispatchQueue(first), b = dispatchQueue(second)
    const offline = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, max: 1 })
    const control = new Pool({ connectionString: process.env.DISPATCH_CONTROL_DATABASE_URL, max: 1 })
    const instances: string[] = [], templates: string[] = []
    const privateAgents: string[] = [], privateHumans: string[] = []
    let secondBoot = ''
    let originalBootInput: { workerBootId: string; workerBootToken: string } | undefined
    try {
      await t.test('each boot proves startup in the same bucket; copied runtime and wrong tick remain refused', async () => {
        const left = await a.claimTick('deepsignal_key_separation'), right = await b.claimTick('deepsignal_key_separation')
        assert.ok(left && right)
        assert.notEqual(left.workerBootId, right.workerBootId)
        assert.equal(await a.claimTick('deepsignal_key_separation'), null)
        assert.throws(() => assertGenuineControlRuntime({ ...first }))
        assert.throws(() => createWorkerControlServices({ ...first }))
        const fixed = createWorkerControlServices(first)
        assert.deepEqual(Object.keys(fixed).sort(), ['membershipDomainRevalidate', 'membershipReconciliationResume',
          'deepSignalKeySeparation', 'coreCodeDescriptorSeed', 'registrySync'].sort())
        await assert.rejects(() => fixed.membershipDomainRevalidate())
        await assert.rejects(() => runFixedWorkerControlPurpose(first, 'caller_selected_purpose' as never))
        await a.runTick(left, async () => {
          await assert.rejects(() => runOriginalControlTickAction(second, 'deepsignal_key_separation',
            async () => assert.fail('Another runtime cannot consume the original tick.')))
          await assert.rejects(() => first.heartbeatOwnRunner())
          await assert.rejects(() => fixed.membershipReconciliationResume())
          let reached = false
          await runOriginalControlTickAction(first, 'deepsignal_key_separation', async () => { reached = true })
          assert.equal(reached, true)
        })
        assert.equal(await a.settleTick(left), true)
        assert.equal(await b.settleTick(right), true)
        await assert.rejects(() => runOriginalControlTickAction(first, 'deepsignal_key_separation', async () => undefined))
        await assert.rejects(() => fixed.deepSignalKeySeparation())
      })
      await t.test('both boots register their own coarse providers and cannot smuggle labels or use expired ticks', async () => {
        const left = await a.claimTick('runner_registration'), right = await b.claimTick('runner_registration')
        assert.ok(left && right)
        secondBoot = right.workerBootId
        await a.runTick(left, async () => {
          await runOriginalControlTickAction(first, 'runner_registration', async (_cap, proof) => {
            originalBootInput = { workerBootId: proof.workerBootId, workerBootToken: proof.workerBootToken }
          })
          await first.registerOwnRunner({ provider: 'docker', available: true, modes: ['container'] })
          await first.registerOwnRunner({ provider: 'docker', available: false, modes: ['container'] })
          await first.registerOwnRunner({ provider: 'docker', available: true, modes: ['container'] })
          await first.heartbeatOwnRunner()
          await assert.rejects(() => first.registerOwnRunner({ provider: 'gcloud', available: true,
            modes: ['tenant-private-hostname'] }))
          await assert.rejects(() => first.registerOwnRunner({ provider: 'gcloud', available: true,
            modes: ['vm'], label: 'private human label' } as never))
        })
        await b.runTick(right, async () => {
          await second.registerOwnRunner({ provider: 'docker', available: true, modes: ['container'] })
          await second.heartbeatOwnRunner()
          await assert.rejects(() => first.heartbeatOwnRunner())
        })
        assert.equal(await a.settleTick(left), true)
        await f.expireOwnedControlTick(right)
        await assert.rejects(() => b.runTick(right, () => second.heartbeatOwnRunner()))
        await assert.rejects(() => first.registerOwnRunner({ provider: 'docker', available: true, modes: ['container'] }))
        const own = await offline.query<{ capabilities: unknown; metadata: unknown; organization_id: string | null }>(
          `SELECT e.capabilities,e.metadata,e.organization_id FROM execution_runners e
           JOIN security.execution_runner_boots r ON r.runner_id=e.id WHERE r.worker_boot_id=ANY($1::uuid[])`,
          [[left.workerBootId, right.workerBootId]])
        assert.equal(own.rows.length, 2)
        for (const row of own.rows) assert.deepEqual(row, { capabilities: {}, metadata: {}, organization_id: null })
      })
      await t.test('serving logins have no runner table or boot registry enumeration, and unsigned RPCs fail', async () => {
        await assert.rejects(control.query('SELECT * FROM security.execution_runner_boots'), { code: '42501' })
        await assert.rejects(control.query('SELECT label,metadata FROM execution_runners'), { code: '42501' })
        await assert.rejects(control.query("SELECT security.dispatch_register_own_runner('{}'::jsonb)"), { code: '42501' })
        await f.run(async () => {
          await assert.rejects(f.db.executionRunner.findMany())
          await assert.rejects(f.db.$queryRaw`SELECT * FROM security.execution_runner_boots`)
        })
      })
      await t.test('only the current execution claim receives fixed capacity, with sibling and replacement boot refused', async () => {
        for (const index of [0, 1] as const) await f.runTeam(index, async () => {
          const template = await f.db.executionEnvironmentTemplate.create({ data: {
            organizationId: f.organization.id, provider: 'docker', mode: 'container', name: `Owned ${index}`,
            createdByActorType: 'user', createdByActorId: f.human.id,
          } })
          templates.push(template.id)
          const instance = await f.db.executionEnvironmentInstance.create({ data: {
            organizationId: f.organization.id, templateId: template.id,
            launchedByActorType: 'user', launchedByActorId: f.human.id,
          } })
          instances.push(instance.id)
        })
        const topic = `runner.capacity.${randomUUID()}`
        const colleague = await f.offlineFixture.user.create({ data: {
          email: `${randomUUID()}@runner-private.invalid`, displayName: 'Owned local privacy fixture',
        } })
        privateHumans.push(colleague.id)
        const privateAgent = await f.offlineFixture.agent.create({ data: {
          organizationId: f.organization.id, teamId: f.teams[0]!.id, isolationState: 'active',
          visibility: 'private', ownerUserId: colleague.id, name: 'Private colleague fixture',
        } })
        privateAgents.push(privateAgent.id)
        const privateInstance = await f.offlineFixture.executionEnvironmentInstance.create({ data: {
          organizationId: f.organization.id, teamId: f.teams[0]!.id, isolationState: 'active',
          templateId: templates[0]!, agentId: privateAgent.id, launchedByActorType: 'user', launchedByActorId: colleague.id,
        } })
        instances.push(privateInstance.id)
        await f.seedPendingJob(topic)
        const claim = await a.claim(topic, 60, f.scopedPool)
        assert.ok(claim)
        assert.deepEqual(Object.keys(claim.authority), ['runWithFreshClaimAuthority'])
        await claim.authority.runWithFreshClaimAuthority(async () => {
          const result = await first.listCapacityForAdmittedExecution({ provider: 'docker', instanceId: instances[0]! })
          assert.equal(result.filter((row) => row.local && row.workerBootId === claim.job.workerBootId).length, 1)
          assert.ok(result.some((row) => row.workerBootId === secondBoot && !row.local))
          for (const row of result) assert.deepEqual(Object.keys(row).sort(),
            ['available', 'id', 'local', 'modes', 'provider', 'workerBootId'])
          await assert.rejects(() => first.listCapacityForAdmittedExecution({ provider: 'docker', instanceId: instances[1]! }))
          await assert.rejects(() => first.listCapacityForAdmittedExecution({ provider: 'gcloud', instanceId: instances[0]! }))
          await assert.rejects(() => second.listCapacityForAdmittedExecution({ provider: 'docker', instanceId: instances[0]! }))
          await assert.rejects(() => first.listCapacityForAdmittedExecution({ provider: 'docker', instanceId: privateInstance.id }))
          const original = await freshTeamAuthority()
          const purpose = await f.db.$queryRaw<{ purpose: string }[]>`
            SELECT security.issue_execution_capacity_purpose(${JSON.stringify({ provider: 'docker',
              instanceId: instances[0]! })}::jsonb) AS purpose
          `
          assert.ok(originalBootInput && purpose[0]?.purpose)
          const input = { ...originalBootInput, provider: 'docker', instanceId: instances[0]!, purposeId: purpose[0].purpose }
          const broker = getDispatchControl()
          await broker.listCapacityForAdmittedExecution(original.control, input)
          await assert.rejects(() => broker.listCapacityForAdmittedExecution(original.control, input))
          await assert.rejects(() => broker.listCapacityForAdmittedExecution(original.control,
            { ...input, purposeId: randomUUID() }))
        })
        assert.equal(await a.settle(claim.job, 'done'), true)
        await assert.rejects(() => claim.authority.runWithFreshClaimAuthority(() =>
          first.listCapacityForAdmittedExecution({ provider: 'docker', instanceId: instances[0]! })))
        await assert.rejects(() => first.listCapacityForAdmittedExecution({ provider: 'docker', instanceId: instances[0]! }))
      })
      await t.test('lease renewal discovery stays on its original deployment runner', async () => {
        const owned = await offline.query<{ runner_id: string; worker_boot_id: string }>(
          'SELECT runner_id,worker_boot_id FROM security.execution_runner_boots WHERE worker_boot_id=ANY($1::uuid[])',
          [[originalBootInput!.workerBootId, secondBoot]])
        const leaseIds: string[] = []
        for (const [index, bootId] of [originalBootInput!.workerBootId, secondBoot].entries()) {
          const runner = owned.rows.find((row) => row.worker_boot_id === bootId)
          assert.ok(runner)
          const lease = await f.offlineFixture.executionLease.create({ data: {
            organizationId: f.organization.id, teamId: f.teams[index]!.id, isolationState: 'active',
            instanceId: instances[index]!, runnerId: runner.runner_id, status: 'acknowledged',
            leaseToken: randomUUID(), expiresAt: new Date(Date.now() + 60_000), acknowledgedAt: new Date(),
          } })
          leaseIds.push(lease.id)
        }
        for (const [index, runtime] of [first, second].entries()) {
          const seen: string[] = []
          await runtime.runTeamSweep('execution_lease_renew', async (target) => {
            assert.equal(target.organizationId, f.organization.id)
            assert.equal(target.teamId, f.teams[index]!.id)
            assert.equal(target.id, leaseIds[index])
            seen.push(target.id)
          })
          assert.deepEqual(seen, [leaseIds[index]])
        }
      })
      await t.test('stale reaping changes registry state without reading or retiring Team execution leases', async () => {
        const before = await offline.query<{ status: string }>(`SELECT e.status FROM execution_runners e
          JOIN security.execution_runner_boots r ON r.runner_id=e.id WHERE r.worker_boot_id=$1::uuid`, [secondBoot])
        assert.equal(before.rows[0]?.status, 'active')
        await second.close()
        const tick = await a.claimTick('stale_runner_reap')
        assert.ok(tick)
        await a.runTick(tick, () => first.expireStaleRunner())
        assert.equal(await a.settleTick(tick), true)
        const after = await offline.query<{ status: string }>(`SELECT e.status FROM execution_runners e
          JOIN security.execution_runner_boots r ON r.runner_id=e.id WHERE r.worker_boot_id=$1::uuid`, [secondBoot])
        assert.equal(after.rows[0]?.status, 'offline')
        await assert.rejects(() => first.expireStaleRunner())
      })
    } finally {
      await f.offlineFixture.executionEnvironmentInstance.deleteMany({ where: { id: { in: instances } } })
      await f.offlineFixture.executionEnvironmentTemplate.deleteMany({ where: { id: { in: templates } } })
      await f.offlineFixture.agent.deleteMany({ where: { id: { in: privateAgents } } })
      await f.offlineFixture.user.deleteMany({ where: { id: { in: privateHumans } } })
      await control.end()
      await offline.end()
    }
  })
})
