import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, BellaConnections, BellaFleet, BellaJob } from '@nessie/schemas'
import { builderellaSpecDigest, buildWakeKey, projectBuildRevision, readPublishedBuildHead } from '../src/build-revisions.js'

const id = (prefix: string) => prefix + '_' + randomUUID().replaceAll('-', '')
const head = 'a'.repeat(40), newHead = 'b'.repeat(40)
const snapshot = 'c'.repeat(64), fleetId = id('flt'), workerId = id('mch')
const now = Date.now()
const teamId = randomUUID(), organizationId = randomUUID(), computerId = randomUUID(), projectId = randomUUID()
const vector = { cpu_milli: 2000, memory_bytes: 1024 ** 3 }
const spec = { recipe_digest: 'd'.repeat(64), steps: [{ name: 'verify-ui' }], env: { FIXTURE: 'sealed' },
  source_lan_only: true, cloud: 'existing_only' }
const job = BellaJob.parse({
  id: id('job'), project_id: id('prj'), principal_id: id('prn'), snapshot_id: snapshot, recipe: 'browser',
  created_at: now - 9000, phase: 'finished', cleanup: 'released', cancel_requested: false,
  outcome: { type: 'succeeded' }, spec, envelope: { initial: vector },
  attempts: [{ id: id('att'), generation: 1, machine_id: workerId, uncertain: false,
    reserved: vector, started_at: now - 5000, exited_at: now - 1000, released_at: now }],
})
const binding = {
  jobId: job.id, buildKey: 'd'.repeat(64), project: job.project_id, principalId: job.principal_id,
  snapshotId: snapshot, taskId: randomUUID(), writerId: randomUUID(), workId: randomUUID(),
  generation: 1, assignmentRevision: 2, repositoryId: '27', head, role: 'verifier' as const, checkId: 'browser',
}
const check = {
  id: 'browser', project: job.project_id, principalId: job.principal_id, workerIds: [workerId],
  specDigest: builderellaSpecDigest(spec),
  repository: { id: '27', host: 'github.com', name: 'demo/app', provider: 'github' as const, readerTokenFile: '/unused' },
}
const connection = {
  teamId, fleetId, certificate: '/unused', reader: '/unused', readerPrincipalId: id('prn'), computerId,
  workers: [{ computerId, workerId }], projects: [{ projectId, builderellaId: job.project_id }],
  revisions: [binding], trustedChecks: [check],
}
const config = BellaConnections.parse([connection])[0]!
const fleet = BellaFleet.parse({
  fleet_id: fleetId, controller_epoch: 1, server_time: now, reconciling: false, machines: [],
})
const actor = AuthorizedActionContextSchema.parse({
  actor: { actorType: 'user', actorId: randomUUID() },
  tenant: { organizationId, teamId }, actionContext: { requestId: 'test' },
})
const writer = {
  id: binding.writerId, prHead: head, prNumber: 1, branch: 'work', withdrawnAt: null, assignmentRevision: binding.assignmentRevision,
  generation: binding.generation,
  intent: { repository: { repositoryId: '27', provider: 'github', host: 'github.com',
    repository: 'demo/app', base: 'main' } },
  task: { assignmentRevision: binding.assignmentRevision, startGeneration: binding.generation, runId: null },
}
const db = { devTicketWriter: { findFirst: async () => writer } } as unknown as PrismaClient

test('only the tested source can pass after a writer changes the recipe or pushes another head', async () => {
  const read = (candidate = job, tip: string | null = head, controller = fleet, policy = config) =>
    projectBuildRevision(db, actor, policy, controller, candidate, true, undefined, async () => tip)
  assert.equal((await read())?.status, 'verified')
  assert.equal((await read({ ...job, spec: { ...spec, steps: [{ name: 'self-authored' }] } }))?.status, 'missing')
  assert.equal((await read({ ...job, spec: { ...spec, env: { FIXTURE: 'writer override' } } }))?.status, 'missing')
  assert.equal((await read({ ...job, principal_id: id('prn') }))?.status, undefined)
  assert.equal((await read({ ...job, snapshot_id: 'f'.repeat(64) }))?.status, undefined)
  assert.equal((await read({ ...job, attempts: [{ ...job.attempts[0]!, machine_id: id('mch') }] }))?.status, 'missing')
  assert.equal((await read(job, newHead))?.status, 'historical')
  assert.equal((await read(job, null))?.status, 'missing')
  assert.equal((await read(job, head, { ...fleet, reconciling: true }))?.status, 'missing')
  assert.equal((await read(job, head, { ...fleet, controller_epoch: 2 }))?.status, 'verified')
  const self = { ...config, revisions: [{ ...binding, role: 'implementer' as const, checkId: undefined }] }
  assert.equal((await read(job, head, fleet, self))?.status, undefined)
  assert.equal(BellaConnections.safeParse([{ ...connection, readerPrincipalId: job.principal_id }]).success, false)
})

test('recovery preserves its attempt and artifacts and deduplicates terminal milestones', async () => {
  const artifact = { size: 300, kind: 'test_report' as const, digest: 'e'.repeat(64), job_id: job.id,
    attempt_id: job.attempts[0]!.id, snapshot_id: snapshot }
  const read = (epoch: number) => projectBuildRevision(
    db, actor, config, { ...fleet, controller_epoch: epoch }, job, true,
    async () => [artifact, { ...artifact, attempt_id: id('att') }, { ...artifact, snapshot_id: '7'.repeat(64) }],
    async () => head)
  assert.deepEqual(await read(1), await read(2))
  assert.deepEqual((await read(2))?.artifacts, [{ size: 300, kind: 'test_report', digest: artifact.digest }])
  const observed = buildWakeKey(config, binding, job)
  assert.ok(observed?.released)
  const wrongConsumer = { ...binding, buildKey: '9'.repeat(64) }
  assert.equal(buildWakeKey(config, wrongConsumer, job), undefined)
  const otherRevision = await projectBuildRevision(db, actor, config, fleet, job, true, undefined,
    async () => head, wrongConsumer)
  assert.equal(otherRevision, undefined)
  assert.deepEqual(buildWakeKey(config, binding, structuredClone(job)), observed)
  const cleanup = buildWakeKey(config, binding, { ...job, phase: 'cleaning', cleanup: 'cleanup_complete' })
  assert.equal(cleanup?.released, false)
  assert.notEqual(cleanup?.dedupeKey, observed.dedupeKey)
  assert.equal(buildWakeKey(config, binding, { ...job, outcome: undefined }), undefined)
  const other = AuthorizedActionContextSchema.parse({ ...actor, tenant: { ...actor.tenant, teamId: randomUUID() } })
  assert.equal(await projectBuildRevision(db, other, config, fleet, job, true, undefined, async () => head), undefined)
})

test('forge transport verifies the current open PR and branch after the artifact lookup', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nessie-build-forge-'))
  try {
    const readerTokenFile = join(dir, 'reader')
    await writeFile(readerTokenFile, 'fixture-token')
    const repo = { id: 27, full_name: 'demo/app' }
    let sha = head, state = 'open'
    const transport: Parameters<typeof readPublishedBuildHead>[2] = async (url, init, policy) => {
      assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer fixture-token')
      assert.equal(policy?.redirectPolicy, 'none')
      const address = String(url)
      if (address === 'https://api.github.com/repos/demo/app/pulls/1') {
        return Response.json({ number: 1, state, head: { repo, sha, ref: 'work' }, base: { repo, ref: 'main' } })
      }
      assert.equal(address, 'https://api.github.com/repos/demo/app/branches/work')
      return Response.json({ name: 'work', commit: { sha } })
    }
    const read = (artifacts?: Parameters<typeof projectBuildRevision>[6]) =>
      projectBuildRevision(db, actor, config, fleet, job, true, artifacts, (target, current) =>
        readPublishedBuildHead({ ...target, readerTokenFile }, current, transport))
    assert.equal((await read())?.status, 'verified')
    assert.equal((await read(async () => { sha = newHead; return [] }))?.status, 'historical')
    sha = head
    state = 'closed'
    assert.equal((await read())?.status, 'missing')
    state = 'open'
    const previous = writer.task.assignmentRevision
    try {
      assert.equal((await read(async () => { writer.task.assignmentRevision++; return [] }))?.status, 'historical')
    } finally { writer.task.assignmentRevision = previous }
  } finally { await rm(dir, { recursive: true, force: true }) }
})
