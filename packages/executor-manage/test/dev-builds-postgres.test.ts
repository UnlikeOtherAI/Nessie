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
    assert.equal(first?.revision?.status, undefined)
    assert.equal(first?.revision?.head, head)
    assert.deepEqual((await read(randomUUID())).jobs, [])
    fleet.controller_epoch++
    assert.deepEqual((await read(task.id)).jobs[0]?.attempt, first?.attempt)
    await db.devTicketWriter.update({ where: { id: writer.id }, data: { prHead: 'd'.repeat(40) } })
    assert.equal((await read(task.id)).jobs[0]?.revision?.status, undefined)
    await db.task.update({ where: { id: task.id }, data: { archivedAt: new Date() } })
    const before = controllerReads
    assert.deepEqual((await read(task.id)).jobs, [])
    assert.equal(controllerReads, before)
    await db.teamMember.delete({ where: { teamId_userId: { teamId, userId } } })
    assert.deepEqual((await read(task.id)).jobs, [])
    await db.task.delete({ where: { id: task.id } })
  } finally { await world.cleanup(); await db.$disconnect() }
})

dbTest('two persisted ticket consumers keep separate evidence and detachment keys for the same job', async t => {
  const { randomUUID } = await import('node:crypto')
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const { readBuilderellaConnections } = await import('@nessie/runtime')
  const { dispatchStop } = await import('../src/build-control.js')
  const { buildListPage } = await import('@nessie/schemas')
  const db = leaseTestPrisma()
  const world = await seedLeaseWorld(db, { scope: 'organization', pairingOwner: 'holder' })
  const dir = await mkdtemp(join(tmpdir(), 'nessie-builderella-consumers-'))
  const oldConfig = process.env.NESSIE_BUILDERELLA_CONFIG
  t.after(async () => {
    if (oldConfig === undefined) delete process.env.NESSIE_BUILDERELLA_CONFIG
    else process.env.NESSIE_BUILDERELLA_CONFIG = oldConfig
    await rm(dir, { recursive: true, force: true })
    await world.cleanup()
    await db.$disconnect()
  })
  const { reader, job, teamId, fleet, connections, vector } = readerFor(world)
  const { holderId: userId, holderContext: actor, projectId, organizationId, agentId } = world
  await db.teamMember.create({ data: { teamId, userId, role: 'member' } })
  await db.projectMember.create({ data: { projectId, userId, role: 'member' } })
  const head = 'a'.repeat(40), snapshotId = 'b'.repeat(64), repo = { provider: 'github', host: 'github.com',
    repository: 'demo/app', repositoryId: '12', base: 'main' }
  const bindings = await Promise.all(['c', 'd'].map(async character => {
    const task = await db.task.create({ data: { projectId, organizationId, title: 'Shared build' } })
    const writer = await db.devTicketWriter.create({ data: {
      id: randomUUID(), taskId: task.id, projectId, organizationId, teamId, agentId, branch: 'work', prNumber: 1,
      workId: randomUUID(), requestKey: randomUUID(), source: 't3', generation: task.startGeneration,
      assignmentRevision: task.assignmentRevision, intent: { repository: repo }, prHead: head,
    } })
    return { jobId: job.id, buildKey: character.repeat(64), snapshotId, project: job.project_id,
      principalId: job.principal_id, repositoryId: '12', head, role: 'implementer' as const,
      taskId: task.id, writerId: writer.id, workId: writer.workId, generation: writer.generation,
      assignmentRevision: writer.assignmentRevision }
  }))
  connections[0]!.revisions = bindings
  const first = bindings[0]!, second = bindings[1]!
  const control = connections[0]!.grants[0]!.control!
  control.subscriptions = [{ jobId: job.id, buildKey: first.buildKey }]
  process.env.NESSIE_BUILDERELLA_CONFIG = join(dir, 'connections.json')
  await writeFile(process.env.NESSIE_BUILDERELLA_CONFIG, JSON.stringify(connections))
  const [config] = await readBuilderellaConnections()
  assert.equal(config?.revisions?.length, 2)
  const shared = { ...job, snapshot_id: snapshotId, phase: 'executing' as const, attempts: [{
    id: id('att'), machine_id: fleet.machines[0]!.id, generation: 1, reserved: vector, uncertain: false, steps: [],
    started_at: fleet.server_time - 18_000_000,
  }] }
  let lost = false, tip = head
  const subscribed = new Set(bindings.map(b => b.buildKey))
  const source = { connections: readBuilderellaConnections, readHead: async () => tip, connect: async () => ({
    ...await reader.connect(), jobs: async () => [shared], job: async () => {
      if (lost) throw new Error('Unavailable after reconnect')
      return shared
    },
  }) }
  const access = { db, actor, encryption: 'fixture' }
  const read = (taskId: string) => readDevBuilds({ ...access, taskId }, undefined, false, source)
  assert.equal((await read(first.taskId)).jobs[0]?.revision?.taskId, first.taskId)
  assert.equal((await read(second.taskId)).jobs[0]?.revision?.taskId, second.taskId)
  assert.equal((await readDevBuilds(access, job.id, true, source)).jobs[0]?.revisions?.length, 2)
  const details = await readDevBuilds(access, job.id, true, source)
  const proof = details.jobs[0]!.stop!
  assert.ok(proof)
  const result = await dispatchStop({
    config: config!, grant: config!.grants[0]!, encryption: 'fixture',
    projects: new Map([[job.project_id, 'Project']]), controlProjects: new Set([job.project_id]),
    computers: new Map([[world.executorId, { label: 'Fixture', canManage: true }]]),
  }, {
    identity: { fleet_id: fleet.fleet_id, principal_id: job.principal_id, role: 'developer' },
    fleet: async () => fleet, job: async () => shared,
    cancel: async (jobId, key) => {
      assert.equal(jobId, job.id)
      assert.equal(key, first.buildKey)
      assert.ok(subscribed.delete(key!))
      return shared
    },
  }, job.id, { ...proof, confirmed: true })
  assert.equal(result, 'detached')
  assert.deepEqual([...subscribed], [second.buildKey])
  assert.equal((await read(second.taskId)).jobs[0]?.attempt?.id, shared.attempts[0]!.id)

  const updated = await readBuilderellaConnections()
  updated[0]!.readerPrincipalId = id('prn')
  updated[0]!.grants[0]!.control = undefined
  updated[0]!.trustedChecks = [{ id: 'verify', project: job.project_id, principalId: job.principal_id,
    workerIds: [fleet.machines[0]!.id], specDigest: 'e'.repeat(64),
    repository: { id: '12', host: 'github.com', name: 'demo/app', provider: 'github', readerTokenFile: '/unused' } }]
  await writeFile(process.env.NESSIE_BUILDERELLA_CONFIG!, JSON.stringify(updated))
  tip = 'f'.repeat(40)
  const report = await read(second.taskId)
  assert.equal(report.jobs[0]?.revision?.status, undefined)
  assert.deepEqual(buildListPage(report, { taskId: second.taskId, buildEvidence: true }).coverage,
    { taskId: second.taskId, head: tip, status: 'missing' })
  lost = true
  const failed = await read(second.taskId)
  assert.deepEqual(failed.jobs, [])
  assert.equal(failed.status, 'partial')
  assert.equal(failed.coverage?.head, tip)
  assert.equal(failed.coverage?.status, 'missing')
  updated[0]!.revisions = []
  await writeFile(process.env.NESSIE_BUILDERELLA_CONFIG!, JSON.stringify(updated))
  const unbuilt = await read(second.taskId)
  assert.deepEqual(unbuilt.jobs, [])
  assert.deepEqual(unbuilt.coverage, { taskId: second.taskId, head: tip, status: 'missing' })
})

dbTest('ticket coverage reads only granted checks and fences every verdict to the response-time writer', async () => {
  const { randomUUID } = await import('node:crypto')
  const { builderellaSpecDigest } = await import('../src/build-revisions.js')
  const db = leaseTestPrisma()
  const world = await seedLeaseWorld(db, { scope: 'organization' })
  try {
    const { reader, job, teamId, fleet, connections, vector } = readerFor(world)
    const { holderId: userId, holderContext: actor, projectId, organizationId, agentId } = world
    await db.teamMember.create({ data: { teamId, userId, role: 'member' } })
    await db.project.update({ where: { id: projectId }, data: { visibility: 'public' } })
    const head = 'a'.repeat(40), snapshotId = 'b'.repeat(64)
    const repo = { provider: 'github' as const, host: 'github.com', name: 'demo/app', id: '12', readerTokenFile: '/unused' }
    const intent = { repository: { provider: repo.provider, host: repo.host, repository: repo.name,
      repositoryId: repo.id, base: 'main' } }
    const task = await db.task.create({ data: { projectId, organizationId, title: 'Verifier reassignment' } })
    const createWriter = () => db.devTicketWriter.create({ data: {
      id: randomUUID(), taskId: task.id, projectId, organizationId, teamId, agentId, branch: 'work', prNumber: 1,
      workId: randomUUID(), requestKey: randomUUID(), source: 't3', generation: task.startGeneration,
      assignmentRevision: task.assignmentRevision, intent, prHead: head,
    } })
    const writer = await createWriter()
    const config = connections[0]!
    const submitting = id('prn')
    const spec = { cloud: 'existing_only', source_lan_only: true }
    config.trustedChecks = [{ id: 'verify', project: job.project_id, principalId: submitting,
      workerIds: [fleet.machines[0]!.id], specDigest: builderellaSpecDigest(spec), repository: repo }]
    const first = BellaJob.parse({ ...job, principal_id: submitting, snapshot_id: snapshotId, spec,
      phase: 'finished', cleanup: 'released', outcome: { type: 'succeeded' },
      attempts: [{ id: id('att'), generation: 1, machine_id: fleet.machines[0]!.id, uncertain: false, reserved: vector,
        started_at: fleet.server_time - 5000, released_at: fleet.server_time }],
    })
    const earlier = { ...first, id: id('job'), outcome: { type: 'infra_interrupted' } }
    const receipt = {
      jobId: job.id, buildKey: 'c'.repeat(64), snapshotId, project: job.project_id,
      principalId: submitting, repositoryId: repo.id, head, role: 'verifier' as const, checkId: 'verify',
      taskId: task.id, writerId: writer.id, workId: writer.workId, generation: writer.generation,
      assignmentRevision: writer.assignmentRevision,
    }
    config.revisions = [{ ...receipt, jobId: first.id }]
    let forgeReads = 0
    const retained = [first]
    const source = { ...reader, readHead: async () => { forgeReads++; return head },
      connect: async () => ({ ...await reader.connect(), jobs: async () => retained,
        job: async (jobId: string) => {
          const found = retained.find(value => value.id === jobId)
          if (!found) throw new Error('controller read failed')
          return found
        } }),
    }
    const read = (client = db, taskId: string | undefined = task.id) =>
      readDevBuilds({ db: client, actor, encryption: 'fixture', taskId }, undefined, false, source)
    assert.equal((await read()).coverage, undefined)
    assert.equal(forgeReads, 0, 'a grant for a different principal must not trigger even a forge lookup')
    config.grants[0]!.principalIds.push(submitting)
    assert.equal((await read()).coverage?.status, 'verified')
    const list = await readDevBuilds({ db, actor, encryption: 'fixture' }, undefined, false, source)
    assert.equal(list.jobs[0]?.revision?.status, undefined)

    config.revisions.push({ ...receipt, jobId: earlier.id, buildKey: 'd'.repeat(64) })
    const unreadable = await read()
    assert.equal(unreadable.coverage?.status, 'missing', 'an unreadable bound job blocks a rerun from verifying')
    assert.equal(unreadable.status, 'partial')
    retained.push(earlier)
    assert.equal((await read()).coverage?.status, 'verified', 'a successful rerun clears an infrastructure gap')
    earlier.outcome.type = 'failed'
    assert.equal((await read()).coverage?.status, 'failed', 'a successful rerun does not hide a failure')
    config.revisions.pop()
    retained.pop()

    const racedRead = async (replace: () => Promise<unknown>) => {
      let raceObserved = false
      const racingClient = db.$extends({ query: { devTicketWriter: { async findFirst({ args, query }) {
        const observed = await query(args)
        if (args.orderBy && !raceObserved) {
          raceObserved = true
          await replace()
        }
        return observed
      } } } }) as unknown as typeof db
      const response = await read(racingClient)
      assert.ok(raceObserved, 'the change was made after the per-job writer lookup')
      return response
    }
    const reassigned = await racedRead(() => db.task.update({
      where: { id: task.id }, data: { assignmentRevision: { increment: 1 } },
    }))
    assert.equal(reassigned.coverage, undefined)
    assert.equal(reassigned.jobs[0]?.revision?.status, 'historical')
    await db.task.update({ where: { id: task.id }, data: { assignmentRevision: task.assignmentRevision } })

    const replaced = await racedRead(async () => {
      await db.devTicketWriter.update({ where: { id: writer.id }, data: { releasedAt: new Date() } })
      return createWriter()
    })
    assert.equal(replaced.coverage?.head, head)
    assert.equal(replaced.coverage?.status, 'missing')
    assert.equal(replaced.jobs[0]?.revision?.status, 'historical', 'matching head and check do not transfer a verdict')
    await db.task.delete({ where: { id: task.id } })
  } finally { await world.cleanup(); await db.$disconnect() }
})
