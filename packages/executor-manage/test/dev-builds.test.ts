import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { BellaConnections, BellaFindings, BellaFleet, BellaJob, DevBuildSchema, DevBuildStopInput } from '@nessie/schemas'
import { measureBuild, signs } from '../src/build-observations.js'
import { projectJob, projectWorkers, stopProof, type BuildScope } from '../src/build-projection.js'
import { buildDetail, buildListPage, BuildListInput, BuildDetailInput } from '@nessie/schemas'
import { samplePoint } from '../src/build-samples.js'
import { reconcileWorkers } from '../src/dev-builds.js'
import { dispatchStop, stopReceipt } from '../src/build-control.js'

const id = (prefix: string) => prefix + '_' + randomUUID().replaceAll('-', '')
const computerId = randomUUID(), workerId = id('mch'), principalId = id('prn'), project = id('prj')
const config = {
  teamId: randomUUID(), computerId, fleetId: id('flt'), certificate: 'test', reader: 'test',
  workers: [{ computerId, workerId }], projects: [{ projectId: randomUUID(), builderellaId: project }],
  grants: [{ userId: randomUUID(), principalIds: [principalId], control: { principalId, credentials: 'test' } }],
}
const parsed = BellaConnections.parse([config])[0]!
const scope: BuildScope = { config: parsed, grant: parsed.grants[0]!, encryption: 'test-key',
  controlProjects: new Set([project]),
  computers: new Map([[computerId, { label: 'Same name', canManage: true }]]), projects: new Map([[project, 'Example']]) }
const now = Date.now()
const vector = { cpu_milli: 2000, memory_bytes: 1024 ** 3 }
const fleet = BellaFleet.parse({ fleet_id: config.fleetId, controller_epoch: 1, server_time: now, reconciling: false,
  machines: [{ id: workerId, connected: true, lifecycle: 'ready', last_seen_at: now, flags: [],
    local_control: { draining: false, paused: false }, reserved: vector,
    managed_ceiling: { ...vector, cpu_milli: 8000 },
    effective_budget: { ...vector, cpu_milli: 5000 }, enforcement: { cpu: 'hard', memory: 'hard' } }] })
const job = BellaJob.parse({
  id: id('job'), project_id: project, principal_id: principalId, snapshot_id: 'snapshot', recipe: 'test',
  created_at: now - 18_001_000, phase: 'executing', cleanup: 'not_started', cancel_requested: false,
  spec: { command: 'private command' }, envelope: { initial: vector },
  attempts: [{ id: id('att'), generation: 1, machine_id: workerId, uncertain: false, reserved: vector,
    started_at: now - 18_000_000, steps: [{ name: '/home/private', state: 'running' }] }],
})
const workers = projectWorkers(scope, fleet)
const visible = (target = job) => projectJob(scope, fleet, { findings: [] }, workers, target, true)

test('five hours alone makes no diagnosis, and inaccessible jobs and private controller data stay out', () => {
  assert.equal(workers[0]?.free?.cpu, 3)
  const result = DevBuildSchema.parse(visible())
  assert.equal(result.sign, 'unknown')
  assert.doesNotMatch(JSON.stringify(result), /private|principal|snapshot|command/)
  assert.equal(visible({ ...job, project_id: id('prj') }), null)
  assert.equal(visible({ ...job, principal_id: id('prn') }), null)
  assert.equal(visible({ ...job, attempts: [{ ...job.attempts[0]!, machine_id: id('mch') }] }), null)
  assert.deepEqual(projectWorkers({ ...scope, computers: new Map() }, fleet), [])
  assert.equal(BellaConnections.safeParse([{ ...config, workers: [...config.workers, { workerId, label: 'Same name' }] }]).success, false)
  assert.equal(BellaConnections.safeParse([config, { ...config, teamId: randomUUID() }]).success, false)
})

test('only a matching attempt and an exact duration can contribute evidence about quiet output', () => {
  const report = { job_id: job.id, attempt_id: job.attempts[0]!.id, kind: 'quiet_attempt',
    message: 'No new child output or step transition observed for 1560s.' }
  const read = (item: typeof report) =>
    projectJob(scope, fleet, BellaFindings.parse({ findings: [item] }), workers, job, false)!
  assert.equal(read(report).quietSeconds, 1560)
  assert.equal(read({ ...report, attempt_id: id('att') }).quiet, false)
  const unknown = read({ ...report, message: report.message + ' private data' })
  assert.equal(unknown.quietSeconds, null)
  assert.equal(unknown.sign, 'quiet')
  assert.doesNotMatch(JSON.stringify(unknown), /private data/)
})

test('only independent fresh counter samples in the same attempt support an idle diagnosis', () => {
  const facts = { ...visible()!, quiet: true, quietSeconds: 300, cpu: 0 }
  const sample = (n: number, cpuMs = n, memory = 100) => ({ at: now + n * 5000, cpuMs, memory })
  const points = Array.from({ length: 13 }, (_, i) => sample(i))
  const history = measureBuild(points, sample(13))
  const sign = (overrides: Partial<typeof facts>) => signs({ ...facts, history, ...overrides }, false, false)
  assert.equal(sign({}), 'idle')
  assert.equal(sign({ quiet: false }), 'running')
  assert.equal(sign({ quietSeconds: null }), 'quiet')
  assert.equal(sign({ history: measureBuild(points, sample(12)) }), 'quiet')
  assert.equal(sign({ history: measureBuild(points, sample(13, 13, 101)) }), 'quiet')
  assert.equal(sign({ history: measureBuild(points, sample(13, 262)) }), 'quiet')
  assert.deepEqual(measureBuild([...points, sample(13)], sample(14, 13)), [])
  assert.deepEqual(measureBuild(points, sample(20)), [])
  assert.deepEqual(measureBuild([...points, sample(13, 50)], sample(14, 0)), [])
  assert.equal(sign({ uncertain: true }), 'silent')
})

test('cold replicas use the same counter stream, scoped to generation, epoch and step', () => {
  const attempt = { ...job.attempts[0]!, usage: { cpu_time_ms: 12000, memory_current_bytes: 500, processes: 2 } }
  const source = { ...job, attempts: [attempt] }
  const point = samplePoint(config.teamId, fleet, source, { findings: [] })!
  const previous = new Map([[point.stream, [{ ...point, at: now - 5000, cpuMs: 4500 }]]])
  const read = (target = source, current = fleet) =>
    projectJob(scope, current, { findings: [] }, workers, target, false, previous, true)!
  assert.equal(read().cpu, 1.5)
  const reports = BellaFindings.parse({ findings: [{ job_id: job.id, attempt_id: attempt.id, kind: 'high_cpu',
    message: 'Measured 7500 milli-CPUs against 2000 reserved.' }] })
  assert.equal(projectJob(scope, fleet, reports, workers, source, true)?.cpu, 7.5)
  assert.equal(projectJob(scope, fleet, reports, workers, source, true, previous)?.cpu, 1.5)
  const stopping = read({ ...source, cancel_requested: true })
  assert.equal(stopping.sign, 'stopping')
  assert.equal(stopping.cpu, 1.5)
  assert.equal(stopping.memory, 500)
  assert.equal(stopping.stop, null)
  assert.equal(read({ ...source, attempts: [{ ...attempt, generation: 2 }] }).cpu, null)
  assert.equal(read({ ...source, attempts: [{ ...attempt, steps: [] }] }).cpu, null)
  assert.equal(read(source, { ...fleet, controller_epoch: 2 }).cpu, null)
  assert.equal(read(source, { ...fleet, server_time: now + 31000 }).cpu, null)
  assert.equal(samplePoint(config.teamId, fleet, source, null), null)
  assert.equal(samplePoint(config.teamId, fleet, source, { findings: [
    { job_id: job.id, kind: 'telemetry_unavailable', attempt_id: attempt.id, quietSeconds: null },
  ] }), null)
})

test('paging and detail use bounded JSON even with long labels and never disclose control or commands', () => {
  const base = visible()!
  const jobs = Array.from({ length: 50 }, (_, n) => ({ ...base, id: 'job_' + n.toString(16).padStart(32, '0'),
    name: '你'.repeat(80), project: 'あ'.repeat(120), createdAt: now - n, subscription: true }))
  const report = { status: 'live' as const, observedAt: now, jobs: [...jobs].reverse(), workers }
  const page = buildListPage(report, { limit: 5, projectId: base.projectId, workerId, status: 'executing' })
  assert.equal(page.matchingJobs, 50)
  assert.equal(page.jobs[0]?.id, jobs[0]?.id)
  assert.equal(page.workers[0]?.executorId, computerId)
  assert.equal(page.jobs[0]?.executorId, computerId)
  const byComputer = buildListPage(report, { workerId: computerId, limit: 5 })
  assert.deepEqual(byComputer, page)
  assert.equal(buildListPage(report, { workerId: randomUUID() }).matchingJobs, 0)
  assert.throws(() => buildListPage(report, { workerId: workers[0]!.label }))
  const inserted = { ...jobs[0]!, id: id('job'), createdAt: now + 1 }
  const changed = { ...report, jobs: [inserted, ...jobs.filter(j => j.id !== jobs[4]!.id)] }
  assert.equal(buildListPage(changed, { limit: 5, cursor: page.nextCursor }).jobs[0]?.id, jobs[5]?.id)
  assert.equal(buildListPage(report, { limit: 5, cursor: page.nextCursor }).jobs[0]?.id, jobs[5]?.id)
  assert.equal(buildListPage(report, { status: 'blocked' }).jobs.length, 0)
  assert.doesNotMatch(JSON.stringify(page), /proof|stop|history|subscription|steps":/)
  assert.equal(BuildListInput.safeParse({ limit: 100 }).success, false)
  assert.equal(BuildListInput.safeParse({ cursor: 'bad' }).success, false)
  assert.equal(BuildDetailInput.safeParse({ buildId: base.id, confirmed: true }).success, false)
  const big = { ...base, steps: Array.from({ length: 300 }, () => ({ ...base.steps[0]!, name: '你'.repeat(80) })) }
  const detail = buildDetail(report, big, 'https://app.example')
  assert.equal(detail.reviewPath, 'https://app.example/dev/builds/' + big.id)
  assert.equal(buildDetail(report, { ...big, reviewable: false }, 'https://app.example').reviewPath, undefined)
  assert.ok(detail.job.steps.length <= 32)
  assert.equal(detail.job.stepOffset + detail.job.steps.length, 300)
  for (const value of [buildListPage(report, { limit: 16 }), detail]) {
    assert.ok(Buffer.byteLength(JSON.stringify(value)) <= 28000)
    assert.doesNotMatch(JSON.stringify(value), /proof|subscription|command|credentials/)
  }
})

test('another observation at the same heartbeat neither extends nor erases the measured window', () => {
  const attempt = { ...job.attempts[0]!, usage: { cpu_time_ms: 100, memory_current_bytes: 500, processes: 2 } }
  const source = { ...job, attempts: [attempt] }
  const reports = BellaFindings.parse({ findings: [{ job_id: job.id, attempt_id: attempt.id, kind: 'quiet_attempt',
    message: 'No new child output or step transition observed for 120s.' }] })
  const point = samplePoint(config.teamId, fleet, source, reports)!
  const points = Array.from({ length: 14 }, (_, i) => ({
    ...point, at: now - (13 - i) * 5000, cpuMs: point.cpuMs - (13 - i),
  }))
  const samples = new Map([[point.stream, points]])
  const project = () => projectJob(scope, fleet, reports, workers, source, true, samples)!
  const replay = points.map(p => ({ ...p, cpuMs: point.cpuMs }))
  const stale = projectJob(scope, fleet, reports, workers, source, true, new Map([[point.stream, replay]]))!
  assert.equal(stale.sign, 'quiet')
  assert.equal(stale.cpu, null)
  assert.deepEqual(stale.history, [])
  const first = project()
  assert.equal(first.sign, 'idle')
  attempt.usage.cpu_time_ms += 2000
  const conflict = project()
  assert.equal(conflict.sign, 'quiet')
  assert.equal(conflict.cpuMs, first.cpuMs)
  assert.deepEqual(conflict.history, first.history)
  attempt.usage.cpu_time_ms = 100
  attempt.usage.processes = 0
  assert.equal(project().sign, 'quiet')
})

test('the step window ends at running or failed work even with a long ready or skipped tail', () => {
  for (const state of ['running', 'failed', 'timed_out', 'stopped'] as const) {
    const steps = Array.from({ length: 100 }, (_, i) => ({
      state: i === 41 ? state : i < 41 ? 'succeeded' as const : i % 2 ? 'ready' as const : 'skipped' as const,
      name: i === 40 ? '   ' : 'x'.repeat(150),
    }))
    const projected = visible({ ...job, attempts: [{ ...job.attempts[0]!, steps }] })!
    assert.equal(projected.stepCount, 100)
    assert.equal(projected.stepOffset, 10)
    assert.equal(projected.currentStep, state === 'running' ? 42 : null)
    assert.equal(projected.steps.at(-1)?.status, state)
    assert.equal(projected.steps.at(-1)?.name.length, 80)
    assert.equal(projected.steps.at(-2)?.name, '')
  }
})

test('a released attempt stays readable after the worker leaves, but never supplies retry state', () => {
  const gone = { ...fleet, machines: [] }
  const previous = { ...job.attempts[0]!, released_at: now, exited_at: now - 10 }
  const finished = { ...job, phase: 'finished' as const, cleanup: 'released' as const, attempts: [previous] }
  const item = projectJob(scope, gone, null, projectWorkers(scope, gone), finished, true)
  assert.equal(item?.released, true)
  assert.equal(item?.machineId, workerId)
  assert.equal(item?.stop, null)
  assert.equal(projectJob(scope, gone, null, [], finished, true), null)
  assert.equal(projectJob(scope, gone, null, projectWorkers(scope, gone), job, true), null)
  const retry = visible({ ...finished, phase: 'queued' })!
  assert.equal(retry.released, false)
  assert.equal(retry.releasedAt, null)
  assert.equal(retry.attempt, null)
  assert.equal(retry.cleanup, 'not_started')
  assert.equal(retry.machineId, null)
})

test('a complete two-job allocation reconciles, hidden reservations and partial lists withhold totals', () => {
  const [worker] = projectWorkers(scope, fleet)
  const first = { ...visible()!, reserved: { cpu: 1, memory: vector.memory_bytes / 2 } }
  const second = { ...first, id: id('job') }
  reconcileWorkers([worker!], [first, second, { ...first, released: true }], true)
  assert.equal(worker?.visibleBuilds, 2)
  assert.equal(worker?.reserved?.cpu, 2)
  assert.equal(worker?.free?.cpu, 3)
  reconcileWorkers([worker!], [first], true)
  assert.equal(worker?.reserved, null)
  assert.equal(worker?.free, null)
  const partial = projectWorkers(scope, fleet)
  reconcileWorkers(partial, [first, second], false)
  assert.equal(partial[0]?.reserved, null)
  assert.equal(partial[0]?.visibleBuilds, null)
})

test('waiting is only blocked when every reported blocker is permanent', () => {
  const waiting = { ...job, phase: 'queued' as const, attempts: [], queue_reason: {
    code: 'no_compatible_machine', blockers: [{ code: 'machine_too_small', permanent: true }] } }
  assert.equal(visible(waiting)?.sign, 'blocked')
  waiting.queue_reason.blockers.push({ code: 'waiting_for_capacity', permanent: false })
  assert.equal(visible(waiting)?.sign, 'waiting')
})

test('stop binds the submitting principal, viewer, attempt and epoch, and never equates detach with release', () => {
  const stop = visible()?.stop
  assert.ok(stop)
  assert.equal(DevBuildStopInput.safeParse(stop).success, false)
  assert.notEqual(stop.proof, stopProof(scope, job, 2, now))
  assert.notEqual(stop.proof, stopProof(scope, { ...job, attempts: [{ ...job.attempts[0]!, generation: 2 }] }, 1, now))
  assert.notEqual(stop.proof, stopProof({ ...scope, grant: { ...scope.grant, userId: randomUUID() } }, job, 1, now))
  assert.equal(projectJob(scope, fleet, null, workers, job, false)?.stop, null)
  assert.equal(visible({ ...job, cancel_requested: true })?.stop, null)
  assert.equal(stopReceipt(job, true), 'detached')
  assert.equal(stopReceipt({ ...job, cancel_requested: true }, true), 'requested')
  const finished = { ...job, phase: 'finished' as const, outcome: { type: 'cancelled' } }
  assert.equal(stopReceipt(finished, false), 'unconfirmed')
  assert.equal(stopReceipt({ ...finished, cleanup: 'released', attempts: [{ ...job.attempts[0]!, released_at: now }] }, false), 'stopped')
})

test('read access and a per-agent grant do not authorize stopping or silently expand project access', () => {
  const agentId = randomUUID()
  const policy = { agentId, principalIds: [principalId], projectIds: [config.projects[0]!.projectId] }
  assert.ok(BellaConnections.safeParse([{ ...config, agentGrants: [policy] }]).success)
  assert.equal(BellaConnections.safeParse([{ ...config, agentGrants: [policy, policy] }]).success, false)
  const outside = { ...policy, projectIds: [randomUUID()] }
  assert.equal(BellaConnections.safeParse([{ ...config, agentGrants: [outside] }]).success, false)
  const agent = { ...scope, grant: { principalIds: [principalId] } }
  assert.equal(projectJob(agent, fleet, null, workers, job, true)?.stop, null)
  const unpaired = { ...parsed, workers: [{ workerId, label: 'Unpaired' }] }
  assert.equal(projectWorkers({ ...scope, config: unpaired }, fleet).length, 1)
  assert.deepEqual(projectWorkers({ ...agent, config: unpaired }, fleet), [])
  const readOnly = { ...scope, computers: new Map([[computerId, { label: 'Same name', canManage: false }]]) }
  assert.equal(projectJob(readOnly, fleet, null, workers, job, true)?.stop, null)
  assert.equal(visible({ ...job, environment_id: 'other' }), null)
  assert.throws(() => visible({ ...job, attempts: [...job.attempts, ...job.attempts] }), /Ambiguous/)
})

test('offline, stale and paused workers never advertise free slots or false proof of a stall', () => {
  for (const [change, state] of [
    [{ connected: false }, 'offline'], [{ last_seen_at: now - 31_000 }, 'silent'], [{ lifecycle: 'stopped' }, 'stopped'],
    [{ last_seen_at: undefined }, 'unknown'],
    [{ local_control: { paused: true, draining: false } }, 'paused'],
  ] as const) {
    const next = { ...fleet, machines: [{ ...fleet.machines[0]!, ...change }] }
    const result = projectWorkers(scope, next)
    assert.equal(result[0]?.state, state)
    assert.equal(result[0]?.free, null)
    if (state !== 'paused') {
      const item = projectJob(scope, next, { findings: [] }, result, job, true)!
      assert.equal(item.sign, 'silent')
      assert.equal(item.cpu, null)
      assert.equal(item.stop, null)
    }
  }
})

test('only a fresh confirmation for the same live attempt can send one scoped request', async () => {
  const input = { ...visible()!.stop!, confirmed: true as const }
  const sent: Array<[string, string | undefined]> = []
  const client = {
    identity: { principal_id: principalId, role: 'developer', fleet_id: config.fleetId },
    fleet: async () => fleet,
    job: async () => job,
    cancel: async (id: string, key?: string) => { sent.push([id, key]); return { ...job, cancel_requested: true } },
  }
  for (const mismatch of [
    { ...client, identity: { ...client.identity, role: 'viewer' } },
    { ...client, identity: { ...client.identity, principal_id: id('prn') } },
    { ...client, fleet: async () => ({ ...fleet, server_time: now + 46_000 }) },
    { ...client, fleet: async () => ({ ...fleet, controller_epoch: 2 }) },
    { ...client, job: async () => ({ ...job, attempts: [{ ...job.attempts[0]!, id: id('att') }] }) },
    { ...client, job: async () => ({ ...job, cancel_requested: true }) },
  ]) assert.equal(await dispatchStop(scope, mismatch, job.id, input), 'changed')
  assert.deepEqual(sent, [])
  assert.equal(await dispatchStop(scope, client, job.id, input), 'requested')
  assert.deepEqual(sent, [[job.id, undefined]])
  const shared = { ...scope, grant: { ...scope.grant, control: { ...scope.grant.control!,
    subscriptions: [{ jobId: job.id, buildKey: 'consumer' }] } } }
  assert.equal(await dispatchStop(shared, client, job.id, input), 'changed')
  const proof = stopProof(shared, job, fleet.controller_epoch, now)
  assert.equal(await dispatchStop(shared, client, job.id, { ...input, proof }), 'requested')
  assert.deepEqual(sent, [[job.id, undefined], [job.id, 'consumer']])
  const stale = { ...client, cancel: async () => ({ ...job, attempts: [{ ...job.attempts[0]!, generation: 2 }] }) }
  assert.equal(await dispatchStop(shared, stale, job.id, { ...input, proof }), 'unconfirmed')
})

test('detaching one consumer leaves a shared five-hour attempt and its reservation with the other consumer', async () => {
  const consumers = new Set(['ticket-a', 'ticket-b'])
  let receipt = job
  const client = {
    identity: { principal_id: principalId, role: 'developer', fleet_id: config.fleetId },
    fleet: async () => fleet,
    job: async () => receipt,
    cancel: async (_jobId: string, key?: string) => {
      if (!key || !consumers.delete(key)) throw new Error('The controller requires a live subscription key')
      if (!consumers.size) receipt = { ...receipt, cancel_requested: true }
      return receipt
    },
  }
  const shared = { ...scope, grant: { ...scope.grant, control: { ...scope.grant.control!,
    subscriptions: [{ jobId: job.id, buildKey: 'ticket-a' }] } } }
  const proof = stopProof(shared, job, fleet.controller_epoch, now)
  assert.equal(await dispatchStop(shared, client, job.id, { confirmed: true, proof, observedAt: now }), 'detached')
  assert.deepEqual([...consumers], ['ticket-b'])
  const remaining = await client.job()
  assert.equal(remaining.cancel_requested, false)
  assert.equal(remaining.attempts[0]?.id, job.attempts[0]!.id)
  assert.equal(remaining.attempts[0]?.released_at, undefined)
  assert.equal(visible(remaining)?.reserved.cpu, 2)
})

test('the setup projection distinguishes an installation observation from enrollment and stale contact', () => {
  const recorded = { ...scope, config: { ...scope.config, workers: [
    { computerId, state: 'unjoined' as const, observedAt: Date.now() },
  ] } }
  assert.equal(projectWorkers(scope)[0]?.enrollment, 'unchecked')
  assert.equal(projectWorkers(recorded)[0]?.enrollment, 'installed')
  assert.equal(projectWorkers(scope, fleet)[0]?.enrollment, 'enrolled')
  const worker = fleet.machines[0]!
  const stale = { ...fleet, machines: [{ ...worker, flags: ['stale'] }] }
  const offline = { ...fleet, machines: [{ ...worker, connected: false }] }
  assert.equal(projectWorkers(scope, stale)[0]?.enrollment, 'stale')
  assert.equal(projectWorkers(scope, offline)[0]?.enrollment, 'offline')
})

test('legacy build tool arguments keep evidence fields out of list and detail results', () => {
  const prior = visible()!
  const revision = { taskId: randomUUID(), head: 'a'.repeat(40), snapshotId: 'b'.repeat(64),
    role: 'verifier' as const, status: 'verified' as const }
  const job = { ...prior, revision, revisions: [revision] }
  const report = {
    status: 'live' as const, observedAt: prior.observedAt,
    workers: workers.map(w => ({ ...w, enrollment: 'enrolled' as const })),
    jobs: [job], setupNeed: 'project' as const, coverage: { taskId: revision.taskId, head: revision.head, status: 'verified' as const },
  }
  const legacyList = buildListPage(report, {})
  const legacyDetail = buildDetail(report, job, null)
  const evidenceFields = /"revision"|"revisions"|"enrollment"|"setupNeed"|"coverage"/
  assert.doesNotMatch(JSON.stringify([legacyList, legacyDetail]), evidenceFields)
  const optedIn = buildListPage(report, { buildEvidence: true })
  assert.equal(optedIn.jobs[0]?.revision?.status, 'verified')
  assert.equal(optedIn.workers[0]?.enrollment, 'enrolled')
  assert.equal(optedIn.coverage?.head, revision.head)
  assert.equal(buildDetail(report, job, null, true).job.revision?.status, 'verified')
})

test('external reservations and baseline policy reserves reduce free capacity cleanly and sanitize reason text', () => {
  const GIB = 1024 ** 3
  const rsvId = id('rsv')
  const baseMachine = fleet.machines[0]!
  const partialFleet = BellaFleet.parse({
    ...fleet,
    machines: [{
      ...baseMachine,
      managed_ceiling: { cpu_milli: 12_000, memory_bytes: 48 * GIB },
      effective_budget: { cpu_milli: 10_000, memory_bytes: 40 * GIB },
      reserved: { cpu_milli: 2000, memory_bytes: 8 * GIB },
      policy: {
        foreground_cpu_percent: 15,
        foreground_memory_percent: 20,
        foreground_memory_min_bytes: 4 * GIB,
      },
      external_exclusive: false,
      external_reserved: { cpu_milli: 4000, memory_bytes: 16 * GIB },
      external_reservations: [{
        id: rsvId,
        owner_name: 'ondrej\n\tdev',
        share: { kind: 'percent', cpu_percent: 25, memory_percent: 25, disk_bytes: 0 },
        exclusive: false,
        resources: { cpu_milli: 4000, memory_bytes: 16 * GIB },
        reason: '  DeepTest2\r\nsession\u0007  ',
        created_at: now - 60_000,
        expires_at: now + 3_600_000,
      }],
    }],
  })
  const [partial] = projectWorkers(scope, partialFleet)
  assert.equal(partial?.state, 'ready')
  assert.deepEqual(partial?.baselineReserve, { cpuPercent: 15, memoryPercent: 20, memoryMinBytes: 4 * GIB })
  assert.deepEqual(partial?.externalReserved, { cpu: 4, memory: 16 * GIB })
  // effectiveCeiling = (12 - 4 = 8 CPU, 48 - 16 = 32 GiB); min(8, 10) - 2 = 6 CPU; min(32, 40) - 8 = 24 GiB
  assert.deepEqual(partial?.free, { cpu: 6, memory: 24 * GIB })
  assert.equal(partial?.externalReservations?.[0]?.owner, 'ondrej dev')
  assert.equal(partial?.externalReservations?.[0]?.reason, 'DeepTest2 session')
  assert.deepEqual(partial?.externalReservations?.[0]?.share, { kind: 'percent', cpuPercent: 25, memoryPercent: 25 })

  const exclusiveFleet = BellaFleet.parse({
    ...partialFleet,
    machines: [{
      ...partialFleet.machines[0]!,
      external_exclusive: true,
      external_reservations: [{
        ...partialFleet.machines[0]!.external_reservations![0]!,
        share: { kind: 'whole' },
        exclusive: true,
        expires_at: null,
      }],
    }],
  })
  const [exclusive] = projectWorkers(scope, exclusiveFleet)
  assert.equal(exclusive?.state, 'reserved')
  assert.equal(exclusive?.externalExclusive, true)
  assert.deepEqual(exclusive?.free, { cpu: 0, memory: 0 })
  assert.equal(exclusive?.externalReservations?.[0]?.expiresAt, null)

  const queuedForExt = {
    ...job,
    phase: 'queued' as const,
    attempts: [],
    queue_reason: { code: 'external_reservation', blockers: [{ code: 'external_reservation', permanent: false }] },
  }
  assert.deepEqual(projectJob(scope, exclusiveFleet, null, [exclusive!], queuedForExt, true)?.reasons, [
    { kind: 'reserved', permanent: false },
  ])
  const page = buildListPage({ status: 'live', observedAt: now, workers: [partial!], jobs: [] }, {})
  assert.equal(page.workers[0]?.baselineReserve?.cpuPercent, 15)
  assert.equal(page.workers[0]?.externalReservations?.[0]?.reason, 'DeepTest2 session')

  // Disk-only and percent+disk reservations retain disk bytes on share, reservation, and aggregate externalReserved.
  const diskOnlyId = id('rsv')
  const percentDiskId = id('rsv')
  const diskFleet = BellaFleet.parse({
    ...partialFleet,
    machines: [{
      ...partialFleet.machines[0]!,
      external_exclusive: false,
      external_reserved: { cpu_milli: 0, memory_bytes: 0, disk_bytes: 50 * GIB },
      external_reservations: [
        {
          id: diskOnlyId,
          owner_name: 'ci',
          share: { kind: 'resources', cpu_milli: 0, memory_bytes: 0, disk_bytes: 30 * GIB },
          exclusive: false,
          resources: { cpu_milli: 0, memory_bytes: 0, disk_bytes: 30 * GIB },
          reason: 'Scratch mirror',
          created_at: now - 30_000,
          expires_at: now + 1_800_000,
        },
        {
          id: percentDiskId,
          owner_name: 'dev',
          share: { kind: 'percent', cpu_percent: 25, memory_percent: 0, disk_bytes: 20 * GIB },
          exclusive: false,
          resources: { cpu_milli: 3000, memory_bytes: 0, disk_bytes: 20 * GIB },
          reason: 'Local docker',
          created_at: now - 15_000,
          expires_at: now + 3_600_000,
        },
      ],
    }],
  })
  const [diskWorker] = projectWorkers(scope, diskFleet)
  assert.deepEqual(diskWorker?.externalReserved, { cpu: 0, memory: 0, disk: 50 * GIB })
  assert.deepEqual(diskWorker?.externalReservations?.[0]?.share, {
    kind: 'resources', cpu: 0, memory: 0, disk: 30 * GIB,
  })
  assert.deepEqual(diskWorker?.externalReservations?.[0]?.reserved, { cpu: 0, memory: 0, disk: 30 * GIB })
  assert.deepEqual(diskWorker?.externalReservations?.[1]?.share, {
    kind: 'percent', cpuPercent: 25, memoryPercent: 0, disk: 20 * GIB,
  })
  assert.deepEqual(diskWorker?.externalReservations?.[1]?.reserved, { cpu: 3, memory: 0, disk: 20 * GIB })

  // Offline or paused workers with an active exclusive reservation preserve their disconnected/paused state.
  for (const [change, expectedState] of [
    [{ connected: false }, 'offline'],
    [{ last_seen_at: now - 45_000 }, 'silent'],
    [{ local_control: { paused: true, draining: false } }, 'paused'],
    [{ local_control: { paused: false, draining: true } }, 'draining'],
  ] as const) {
    const offlineExclusive = {
      ...exclusiveFleet,
      machines: [{ ...exclusiveFleet.machines[0]!, ...change }],
    }
    const [projected] = projectWorkers(scope, offlineExclusive)
    assert.equal(projected?.state, expectedState)
    assert.equal(projected?.free, null)
    assert.equal(projected?.externalExclusive, true)
    assert.equal(projected?.externalReservations?.length, 1)
  }
})
