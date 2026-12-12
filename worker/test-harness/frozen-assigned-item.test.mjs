import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { url as inspectorUrl } from 'node:inspector'
import { join } from 'node:path'
import { test } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { claimRunExecution } from '@nessie/db'
import { TaskSetItemRecordSchema } from '@nessie/schemas'
import { TaskSetError } from '@nessie/team-admin'
import { seed } from '../../api/test/disclosure-read-fixtures.ts'
import { channelPolicySignedApi } from '../../api/test/fixtures/channel-policy-signed-api.ts'
import { registerTaskSetRoutes } from '../../api/src/routes/task-sets.ts'
import { claimTaskSetItem } from '../src/task-sets/admission.ts'
import { processTaskSetItem } from '../src/task-sets/processor.ts'
import { localFixtureAdmission } from './local-human-authority.ts'

test('signed owner starts and journal recovery read the planned assigned item', {
  skip: !process.env.NESSIE_SOURCE_ITEM_PLAN,
}, async t => {
  assert.equal(globalThis[Symbol.for('nessie.test.loopbackOnly')], true)
  const url = new URL(process.env.DATABASE_URL)
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.pathname, '/nested_resource_evidence_test')
  const db = new PrismaClient()
  t.after(() => db.$disconnect())
  assert.equal(await db.organization.count(), 0)
  const plan = JSON.parse(readFileSync(process.env.NESSIE_SOURCE_ITEM_PLAN))
  assert.equal(plan.product, process.env.NESSIE_ITEM_CANDIDATE ?? '306835dc1b3dde6e9c6f98a96f9c1f415e5934d4')
  const output = process.env.NESSIE_ITEM_OUTPUT ?? '/out'
  const release = process.env.NESSIE_ITEM_RELEASE ?? '/release'
  const { identity, drivers } = plan.groups.item
  const observing = process.env.NESSIE_ITEM_DEBUG_OBSERVER === '1'
  async function handshake(name) {
    writeFileSync(join(output, name + '.ready'), '', { flag: 'wx' })
    const deadline = Date.now() + 120_000
    while (!existsSync(join(release, name))) {
      assert.ok(Date.now() < deadline, 'Observer did not acknowledge ' + name)
      await new Promise(resolve => setTimeout(resolve, 100))
    }
  }
  if (observing) {
    // Expose only the live binding for V8's function-call breakpoint.
    Object.defineProperty(globalThis, '__assignedProcessor', { value: processTaskSetItem })
    if (process.env.NESSIE_ITEM_CANDIDATE) {
      const address = new URL(inspectorUrl())
      assert.equal(address.hostname, '127.0.0.1')
      writeFileSync(join(output, 'inspector.json'), JSON.stringify({ pid: process.pid, address }), { flag: 'wx' })
    }
    await handshake('armed')
  }
  const scope = await seed(db, randomUUID(), identity)
  const { organizationId, projectId, teamId, insiderId: owner, outsiderId: colleague } = scope
  await db.projectMember.create({ data: { projectId, userId: owner, role: 'member' } })
  const api = await channelPolicySignedApi(t, scope, registerTaskSetRoutes)
  const deps = { prisma: db, humanAuthorityAdmission: localFixtureAdmission(db) }
  const log = (row, event, data) => appendFileSync(join(output, 'item-events.jsonl'), JSON.stringify({
    event, at: performance.now(), apiAttempt: row.attempts.api, workerAttempt: row.attempts.agent,
    item: row.target, set: row.taskScope, ...data,
  }) + '\n')

  async function prepare(row) {
    const agent = await db.agent.create({ data: { organizationId, ownerUserId: owner, name: 'Sample processor' } })
    const key = { organizationId, custodianUserId: owner, publicKey: 'fixture', publicKeyFingerprint: randomUUID() }
    const resource = await db.localInferenceResource.create({ data: key })
    const host = await db.localInferenceHost.create({ data: { ...key, inferenceResourceId: resource.id,
      displayLabel: 'Disconnected sample', transport: 'desktop', lastSeenAt: new Date() } })
    const binding = await db.agentLocalInferenceBinding.create({ data: { organizationId, agentId: agent.id,
      hostId: host.id, agentEditRevision: new Date(), capabilitySnapshot: { tools: true }, manifestDigest: 'a'.repeat(64),
      modelName: 'sample-model', numCtx: 8192, policyVersion: 1, status: 'active' } })
    await db.agent.update({ where: { id: agent.id }, data: { localInferenceBindingId: binding.id } })
    await db.channel.create({ data: { id: row.sourceRoom, organizationId, projectId, teamId, slug: row.sourceRoom,
      label: 'Source', visibility: 'private', members: { createMany: { data: [{userId: owner}, {userId: colleague}] } } } })
    const thread = await db.thread.create({ data: { channelId: scope.channelId } })
    const disclosure = { classified: true, basisScopes: [], disclosureSources: [] }
    await db.taskSet.create({ data: { id: row.taskScope, organizationId, ownerUserId: owner,
      executionAgentId: agent.id, executionThreadId: thread.id, name: 'Journal sample', objective: 'Read one row',
      instructions: '', processor: { provider: 'local/ollama', model: binding.modelName, localInferenceBindingId: binding.id },
      capacityKey: resource.id, output: { kind: 'journal' }, totalItems: 1, disclosure,
      launchOrigin: { actor: { actorType: 'user', actorId: owner }, tenant: { organizationId, teamId },
        actionContext: { requestId: randomUUID(), effectiveUserId: owner } },
      items: { create: { id: row.target, sequence: 1, clientKey: 'sample', prompt: 'Read the assigned value',
        input: row.marker, disclosure: { ...disclosure, basisScopes: [{scopeType:'channel',scopeId:row.sourceRoom}] } } },
    } })
    return { row, hostId: host.id }
  }

  async function admit({ row, hostId }) {
    // The disconnected host advertises capacity. Journal recovery never requests inference.
    await db.localInferenceHost.update({ where: { id: hostId }, data: { lastSeenAt: new Date() } })
    const start = await api('manager', 'POST', '/api/task-sets/' + row.taskScope + '/actions', { action: 'start' }, row.attempts.agent)
    log(row, 'start-action', { start })
    assert.equal(start.status, 200, start.body)
    const claim = await claimTaskSetItem(db, row.taskScope)
    assert.equal(claim?.item?.id, row.target)
    const runId = claim.attempt.runId
    const fence = randomUUID()
    assert.equal((await claimRunExecution(db, runId, fence)).claimed, true)
    const journal = 'Completed sample ' + randomUUID()
    await db.taskSetAttempt.update({ where: { id: claim.attempt.id }, data: { steps: [{
      id: randomUUID(), sequence: 0, inputHash: randomUUID(), createdAt: new Date().toISOString(),
      completedAt: new Date().toISOString(), result: { outputText: journal, finishReason: 'stop', toolCalls: [], invocations: [] },
    }] } })
    log(row, 'claimed', { runId, attemptId: claim.attempt.id, journal })
    const route = '/api/task-sets/' + row.taskScope + '/items/' + row.target
    if (row.arm === 'deny') {
      const before = await api('manager', 'GET', route)
      assert.equal(TaskSetItemRecordSchema.parse(JSON.parse(before.body).data).input, row.marker)
      const leave = await api('manager', 'DELETE', '/api/channels/' + row.sourceRoom + '/members/' + owner)
      log(row, 'withdrawal', { before, leave })
      assert.equal(leave.status, 204, leave.body)
    }
    return { row, route, claim, fence, journal }
  }

  async function read({row, route, claim, fence, journal}) {
    const http = await api('manager', 'GET', route, undefined, row.attempts.api)
    log(row, 'read-response', { http })
    const allow = row.arm === 'allow'
    assert.equal(http.status, allow ? 200 : 403, http.body)
    if (allow) assert.equal(TaskSetItemRecordSchema.parse(JSON.parse(http.body).data).input, row.marker)
    else assert.equal(JSON.parse(http.body).error.code, 'TASK_SET_SOURCE_ACCESS')
    const reads = []
    const item = { ...claim.item, get input() { const value = claim.item.input; reads.push(value); return value } }
    log(row, 'processor-entry', { runId: claim.attempt.runId })
    const result = await processTaskSetItem(deps, { ...claim, item }, fence, 'pending')
      .then(value => value.result, error => { if (error instanceof TaskSetError) return error.code; throw error })
    log(row, 'processor-return', { runId: claim.attempt.runId, reads, result })
    assert.equal(result, allow ? journal : 'TASK_SET_SOURCE_ACCESS')
    assert.deepEqual([...new Set(reads)], allow ? [row.marker] : [])
    if (!allow) {
      const restore = await api('speaker', 'POST', '/api/channels/' + row.sourceRoom + '/members', { userId: owner })
      const control = await api('manager', 'GET', route)
      log(row, 'restored', { restore, control })
      assert.equal(restore.status, 204, restore.body)
      assert.equal(TaskSetItemRecordSchema.parse(JSON.parse(control.body).data).input, row.marker)
    }
  }
  for (const phase of [true, false]) {
    const active = []
    for (const row of drivers.filter(row => row.calibration === phase)) active.push(await admit(await prepare(row)))
    const settled = await Promise.allSettled(active.map(read))
    for (const result of settled) if (result.status === 'rejected') throw result.reason
    if (observing) await handshake(phase ? 'calibrated' : 'settled')
  }
})
