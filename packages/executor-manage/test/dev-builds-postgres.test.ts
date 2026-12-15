import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { BellaConnections, BellaFleet, BellaJob } from '@nessie/schemas'
import { expiredBuildSamples, readBuildSamples, storeBuildSamples } from '../src/build-samples.js'
import { readDevBuilds } from '../src/dev-builds.js'
import { createRun, leaseTestPrisma, postMessage, seedLeaseWorld, type LeaseWorld } from './lease-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const id = (prefix: string) => prefix + '_' + randomBytes(16).toString('hex')

dbTest('the migrated sample table preserves large counters, de-duplicates by bucket and expires old contacts', async () => {
  const db = leaseTestPrisma()
  const stream = randomBytes(32).toString('hex')
  const now = Math.floor(Date.now() / 4000) * 4000
  const point = { stream, at: now, cpuMs: 2 ** 36 + 1, memory: 2 ** 34 + 3 }
  try {
    await storeBuildSamples(db, [point, { ...point, at: now - 120_000 }, { ...point, at: now - 124_000 }])
    await storeBuildSamples(db, [{ ...point, at: now + 1, cpuMs: 0 }])
    const stored = await db.devBuildSample.findUniqueOrThrow({
      where: { stream_bucket: { stream, bucket: now / 4000 } },
    })
    assert.equal(stored.at, BigInt(now))
    assert.equal(stored.cpuMs, BigInt(point.cpuMs))
    assert.equal(stored.memory, BigInt(point.memory))
    assert.deepEqual((await readBuildSamples(db, [stream], now + 1)).get(stream),
      [{ at: now, cpuMs: point.cpuMs, memory: point.memory }])
    const removed = await db.devBuildSample.deleteMany({ where: { stream, ...expiredBuildSamples(now) } })
    assert.equal(removed.count, 1)
    assert.equal(await db.devBuildSample.count({ where: { stream } }), 2)
  } finally {
    await db.devBuildSample.deleteMany({ where: { stream } })
    await db.$disconnect()
  }
})

const readerFor = (world: LeaseWorld) => {
  const { projectId, executorId: computerId, holderId: userId, agentId } = world
  const teamId = world.holderContext.tenant.teamId!
  const principalId = id('prn'), workerId = id('mch'), builderellaId = id('prj'), fleetId = id('flt')
  const connections = BellaConnections.parse([{ teamId, computerId, fleetId, certificate: 'fixture', reader: 'reader',
    workers: [{ computerId, workerId }], projects: [{ projectId, builderellaId }],
    grants: [{ userId, principalIds: [principalId], control: { credentials: 'unused', principalId } }],
    agentGrants: [{ agentId, principalIds: [principalId], projectIds: [projectId] }] }])
  const now = Date.now(), vector = { cpu_milli: 1000, memory_bytes: 1024 }
  const job = BellaJob.parse({ id: id('job'), project_id: builderellaId, principal_id: principalId, snapshot_id: 'fixture',
    recipe: 'test', phase: 'queued', cleanup: 'not_started', created_at: now, cancel_requested: false,
    envelope: { initial: vector }, attempts: [] })
  const fleet = BellaFleet.parse({ fleet_id: fleetId, controller_epoch: 1, server_time: now, reconciling: false,
    machines: [{ id: workerId, connected: true, lifecycle: 'ready', last_seen_at: now, flags: [],
      local_control: { paused: false, draining: false }, managed_ceiling: vector,
      reserved: { cpu_milli: 0, memory_bytes: 0 },
      enforcement: { cpu: 'hard', memory: 'hard' } }] })
  const jobs = [job]
  const reader = { connections: async () => connections, connect: async () => ({
    jobs: async () => jobs, job: async () => job, fleet: async () => fleet, findings: async () => ({ findings: [] }),
  }) }
  return { reader, job, jobs, connections, teamId, vector, fleet }
}

dbTest('Dev reads public content without edit rights and rechecks project, Dev, team and computer grants', async () => {
  const db = leaseTestPrisma()
  const world = await seedLeaseWorld(db, { scope: 'private' })
  try {
    const { holderId: userId, projectId, executorId, holderContext: actor } = world
    const { reader, job, jobs, teamId, connections, vector, fleet } = readerFor(world)
    const read = (unattended = false) => readDevBuilds({ db, actor, encryption: 'fixture', unattended }, job.id, true, reader)
    await db.teamMember.create({ data: { teamId, userId, role: 'member' } })
    await db.project.update({ where: { id: projectId }, data: { visibility: 'public' } })
    const publicRead = await read()
    assert.equal(publicRead.status, 'live')
    assert.equal(publicRead.jobs[0]?.id, job.id)
    assert.equal(publicRead.jobs[0]?.stop, null)
    const list = () => readDevBuilds({ db, actor, encryption: 'fixture' }, undefined, false, reader)
    const missing = { ...job, id: id('job'), phase: 'executing' as const,
      attempts: [{ id: id('att'), machine_id: id('mch'), generation: 1, reserved: vector, steps: [], uncertain: false }] }
    jobs.push({ ...missing, project_id: id('prj') }, { ...missing, id: id('job'), principal_id: id('prn') })
    assert.equal((await list()).status, 'live')
    jobs.push({ ...missing, id: id('job') })
    assert.equal((await list()).status, 'partial')
    assert.equal((await list()).jobs.length, 1)
    assert.equal((await read()).status, 'live')
    connections[0]!.workers.push({ workerId: missing.attempts[0]!.machine_id, computerId: world.memberId })
    fleet.machines.push({ ...fleet.machines[0]!, id: missing.attempts[0]!.machine_id })
    assert.equal((await list()).status, 'partial')
    assert.equal((await read()).status, 'live')
    await db.project.update({ where: { id: projectId }, data: { visibility: 'protected' } })
    assert.equal((await read()).status, 'restricted')
    await db.projectMember.create({ data: { projectId, userId, role: 'member' } })
    assert.ok((await read()).jobs[0]?.stop)
    assert.equal((await read(true)).jobs[0]?.stop, null)
    await db.projectMember.delete({ where: { projectId_userId: { projectId, userId } } })
    assert.equal((await read()).status, 'restricted')
    await db.project.update({ where: { id: projectId }, data: { visibility: 'public' } })
    await db.teamSectionRule.create({ data: { teamId, subject: userId, section: 'dev', allowed: false } })
    assert.equal((await read()).status, 'restricted')
    await db.teamSectionRule.deleteMany({ where: { teamId } })
    await db.teamMember.delete({ where: { teamId_userId: { teamId, userId } } })
    assert.equal((await read()).status, 'restricted')
    await db.teamMember.create({ data: { teamId, userId, role: 'member' } })
    assert.equal((await read()).jobs[0]?.id, job.id)
    await db.executorPrivateAssignment.updateMany({
      where: { executorId, userId }, data: { invalidatedAt: new Date() },
    })
    assert.equal((await read()).status, 'restricted')
  } finally { await world.cleanup(); await db.$disconnect() }
})

dbTest('an agent assignment alone cannot publish private computer evidence and a cancelled run loses its read', async () => {
  const db = leaseTestPrisma()
  const world = await seedLeaseWorld(db, { scope: 'private' })
  try {
    const { projectId, agentId, executorId, channelId } = world
    const { reader, job, teamId } = readerFor(world)
    await db.project.update({ where: { id: projectId }, data: { visibility: 'public' } })
    await db.agent.update({ where: { id: agentId }, data: { teamId } })
    const message = await postMessage(world, { authorship: false, role: 'system', userId: null })
    const run = await createRun(world, { triggerMessageId: message.id })
    const actor = { ...world.holderContext, actor: { actorType: 'agent' as const, actorId: agentId } }
    const read = () => readDevBuilds({ db, actor, encryption: 'fixture', unattended: true,
      agentRun: { agentId, runId: run.id, channelId } }, job.id, false, reader)
    assert.equal((await read()).status, 'restricted')
    await db.executor.update({ where: { id: executorId }, data: { scopeKind: 'organization' } })
    assert.equal((await read()).jobs[0]?.id, job.id)
    await db.teamSectionRule.create({ data: { teamId, subject: '', section: 'dev', allowed: false } })
    assert.equal((await read()).status, 'restricted')
    await db.teamSectionRule.deleteMany({ where: { teamId } })
    await db.run.update({ where: { id: run.id }, data: { cancelRequestedAt: new Date() } })
    assert.equal((await read()).status, 'restricted')
  } finally { await world.cleanup(); await db.$disconnect() }
})
