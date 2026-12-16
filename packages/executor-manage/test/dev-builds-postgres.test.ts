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

dbTest('five-hour busy and quiet jobs agree across scoped pages, while a disconnected worker stays unknown', async () => {
  const db = leaseTestPrisma()
  const world = await seedLeaseWorld(db, { scope: 'organization' })
  const { buildDetail, buildListPage } = await import('@nessie/schemas')
  const { samplePoint } = await import('../src/build-samples.js')
  try {
    const { reader, jobs, job, teamId, vector, fleet, connections } = readerFor(world)
    const { holderId: userId, holderContext: actor, projectId } = world
    await db.teamMember.create({ data: { teamId, userId, role: 'member' } })
    await db.project.update({ where: { id: projectId }, data: { visibility: 'public' } })
    const liveWorker = fleet.machines[0]!
    const disconnected = { ...liveWorker, id: id('mch'), connected: false }
    fleet.machines.push(disconnected)
    connections[0]!.workers.push({ workerId: disconnected.id, label: 'Another Nessie Computer' })
    const now = fleet.server_time
    const executing = (key: string, machine_id: string, cpuMs: number) => ({ ...job, id: key,
      phase: 'executing' as const, created_at: now - 18_000_000,
      attempts: [{ id: id('att'), generation: 1, machine_id, uncertain: false, reserved: vector,
        steps: [], started_at: now - 18_000_000,
        usage: { cpu_time_ms: cpuMs, memory_current_bytes: 900, processes: 2 } }],
    })
    const busy = executing(id('job'), liveWorker.id, 100_000)
    const quiet = executing(id('job'), liveWorker.id, 100)
    const lost = executing(id('job'), disconnected.id, 100)
    jobs.splice(0, jobs.length, busy, quiet, lost)
    const findings = { findings: [{ job_id: quiet.id, attempt_id: quiet.attempts[0]!.id,
      kind: 'quiet_attempt', quietSeconds: 1600 }] }
    const connected = await reader.connect()
    const source = { ...reader, connect: async () => ({ ...connected, findings: async () => findings,
      job: async (key: string) => jobs.find(item => item.id === key)! }) }
    for (const item of [busy, quiet]) {
      const point = samplePoint(teamId, fleet, item, findings)!
      const rate = item === busy ? 5000 : 1
      await storeBuildSamples(db, Array.from({ length: 13 }, (_, index) => ({ ...point,
        at: now - (13 - index) * 5000, cpuMs: point.cpuMs - (13 - index) * rate,
      })))
    }
    const access = { db, actor, encryption: 'fixture' }
    const report = await readDevBuilds(access, undefined, false, source)
    const page = buildListPage(report, { projectId })
    const signs = new Map(page.jobs.map(item => [item.id, item.sign]))
    assert.equal(signs.get(busy.id), 'running')
    assert.equal(signs.get(quiet.id), 'idle')
    assert.equal(signs.get(lost.id), 'silent')
    const detail = await readDevBuilds(access, lost.id, true, source)
    assert.ok(detail.jobs[0])
    assert.equal(buildDetail(detail, detail.jobs[0], null).job.sign, signs.get(lost.id))
    assert.equal(detail.jobs[0].cpu, null)
    assert.equal(detail.jobs[0].stop, null)
    assert.ok(jobs.every(item => !item.cancel_requested))
  } finally { await world.cleanup(); await db.$disconnect() }
})

dbTest('a retained build opens the original attempt and stays inside its selected-team ticket', async () => {
  const db = leaseTestPrisma()
  const world = await seedLeaseWorld(db, { scope: 'organization' })
  try {
    const { reader, job, teamId, fleet, connections, vector } = readerFor(world)
    const { holderId: userId, holderContext: actor, projectId, organizationId, agentId } = world
    await db.teamMember.create({ data: { teamId, userId, role: 'member' } })
    await db.project.update({ where: { id: projectId }, data: { visibility: 'public' } })
    const task = await db.task.create({ data: { projectId, organizationId, title: 'Build revision' } })
    const { randomUUID } = await import('node:crypto')
    const head = 'a'.repeat(40), snapshotId = 'b'.repeat(64)
    const writer = await db.devTicketWriter.create({ data: {
      id: randomUUID(), taskId: task.id, projectId, organizationId, teamId, agentId,
      workId: randomUUID(), requestKey: randomUUID(), source: 't3', generation: task.startGeneration,
      assignmentRevision: task.assignmentRevision, intent: { repository: { repositoryId: '12' } }, prHead: head,
    } })
    const retained = BellaJob.parse({ ...job, snapshot_id: snapshotId, phase: 'finished', cleanup: 'released',
      outcome: { type: 'succeeded' }, attempts: [{ id: id('att'), generation: 1,
        machine_id: fleet.machines[0]!.id, uncertain: false, reserved: vector, released_at: fleet.server_time }],
    })
    connections[0]!.revisions = [{ jobId: job.id, buildKey: 'c'.repeat(64), snapshotId,
      project: job.project_id, principalId: job.principal_id, repositoryId: '12', head, role: 'implementer',
      taskId: task.id, writerId: writer.id, workId: writer.workId, generation: writer.generation,
      assignmentRevision: writer.assignmentRevision }]
    let controllerReads = 0
    const source = { ...reader, connect: async () => ({
      ...await reader.connect(), jobs: async () => [], job: async () => {
        controllerReads++
        return retained
      },
    }) }
    const read = (taskId: string) =>
      readDevBuilds({ db, actor, encryption: 'fixture', taskId }, undefined, false, source)
    const first = (await read(task.id)).jobs[0]
    assert.equal(first?.revision?.status, 'missing')
    assert.equal(first?.revision?.head, head)
    assert.deepEqual((await read(randomUUID())).jobs, [])
    fleet.controller_epoch++
    assert.deepEqual((await read(task.id)).jobs[0]?.attempt, first?.attempt)
    await db.devTicketWriter.update({ where: { id: writer.id }, data: { prHead: 'd'.repeat(40) } })
    assert.equal((await read(task.id)).jobs[0]?.revision?.status, 'historical')
    await db.task.update({ where: { id: task.id }, data: { archivedAt: new Date() } })
    const before = controllerReads
    assert.deepEqual((await read(task.id)).jobs, [])
    assert.equal(controllerReads, before)
    await db.teamMember.delete({ where: { teamId_userId: { teamId, userId } } })
    assert.deepEqual((await read(task.id)).jobs, [])
    await db.task.delete({ where: { id: task.id } })
  } finally { await world.cleanup(); await db.$disconnect() }
})
