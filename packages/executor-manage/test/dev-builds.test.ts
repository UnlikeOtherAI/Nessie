import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { BellaConnections, BellaFindings, BellaFleet, BellaJob, DevBuildSchema, DevBuildStopInput } from '@nessie/schemas'
import { BuildObservations, signs } from '../src/build-observations.js'
import { projectJob, projectWorkers, stopProof, type BuildScope } from '../src/build-projection.js'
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

test('idle requires a full quiet window, low CPU and stable RAM with fresh contacts', () => {
  const reader = new BuildObservations()
  const facts = visible()!
  const sample = (n: number, cpuMs = 0, memory = 100) =>
    reader.sample('attempt', { at: now + n * 5000, cpuMs, memory, step: null })
  for (let n = 0; n <= 12; n++) {
    assert.equal(signs({ ...facts, quiet: true, history: sample(n) }, false, false), 'quiet')
  }
  const history = sample(13)
  assert.equal(signs({ ...facts, quiet: true, history }, false, false), 'idle')
  assert.notEqual(signs({ ...facts, history }, false, false), 'idle')
  assert.equal(signs({ ...facts, quiet: true, history: sample(14, 0, 101) }, false, false), 'quiet')
  assert.equal(signs({ ...facts, quiet: true, history: sample(15, 250) }, false, false), 'quiet')
  assert.deepEqual(sample(20), [])
  assert.equal(signs({ ...facts, uncertain: true, quiet: true, history }, false, false), 'silent')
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
  const readOnly = { ...scope, computers: new Map([[computerId, { label: 'Same name', canManage: false }]]) }
  assert.equal(projectJob(readOnly, fleet, null, workers, job, true)?.stop, null)
  assert.equal(visible({ ...job, environment_id: 'other' }), null)
  assert.throws(() => visible({ ...job, attempts: [...job.attempts, ...job.attempts] }), /Ambiguous/)
})

test('offline, stale and paused workers never advertise free slots or false proof of a stall', () => {
  for (const [change, state] of [
    [{ connected: false }, 'offline'], [{ last_seen_at: now - 31_000 }, 'silent'],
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
})
