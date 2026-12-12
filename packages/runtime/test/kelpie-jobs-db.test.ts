import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import test from 'node:test'
import { createKelpieJob, readKelpieJob, registerKelpieWaiter, pollKelpieCommands, recordKelpieEvent,
  claimKelpieConnection, touchKelpieConnection, revokeKelpieDevice, allowKelpieDevice, listKelpieDevices,
  cancelKelpieJob, settleKelpieJobs,
  type KelpieTerminalHook } from '../src/kelpie.js'
import { kelpieFixture } from './kelpie-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const noop: KelpieTerminalHook = async () => undefined

dbTest('a standby desktop accepts only a presentation for its own installation', async t => {
  const f = await kelpieFixture(t)
  const home = await claimKelpieConnection(f.prisma, f.owner, { ...f.hello,
    installationId: randomUUID(), label: 'Home', lifecycle: 'standby',
    capabilities: ['browser.control', 'browser.control.v1', 'browser.present.v1'] })
  const presence = (lifecycle: 'ready' | 'standby' | 'paused') => touchKelpieConnection(f.prisma, {
    ...home, lifecycle, modelReady: false, modelInstalled: false, modelCapabilities: [],
  })
  const request = { ...f.input, deviceId: home.deviceId, operation: 'present' as const, tabId: null, tabVersion: null, input: {} }
  assert.equal((await listKelpieDevices(f.prisma, f.owner)).find(device => device.id === home.deviceId)?.status, 'standby')
  await assert.rejects(createKelpieJob(f.prisma, f.ring, { ...f.input, deviceId: home.deviceId }))
  await assert.rejects(createKelpieJob(f.prisma, f.ring, { ...request, deviceId: f.connection.deviceId }))
  const job = await createKelpieJob(f.prisma, f.ring, request)
  assert.deepEqual(await pollKelpieCommands(f.prisma, f.ring, f.connection), [])
  const command = (await pollKelpieCommands(f.prisma, f.ring, home))?.[0]
  assert.ok(command?.type === 'command')
  assert.equal(command.jobId, job.id)
  await presence('paused')
  assert.deepEqual(await pollKelpieCommands(f.prisma, f.ring, home), [])
  await revokeKelpieDevice(f.prisma, f.owner, home.deviceId)
  assert.equal(await presence('ready'), false)
  assert.equal(await pollKelpieCommands(f.prisma, f.ring, home), null)
})

dbTest('database deadline expires a late completion before any sweep and acknowledges its terminal receipt', async t => {
  const f = await kelpieFixture(t)
  const job = await createKelpieJob(f.prisma, f.ring, f.input)
  const command = (await pollKelpieCommands(f.prisma, f.ring, f.connection))![0]!
  await f.prisma.$executeRaw(Prisma.sql`UPDATE kelpie_jobs SET deadline = clock_timestamp() - interval '1 millisecond'
    WHERE id = ${job.id}::uuid`)
  const outcomes: string[] = []
  const event = { type: 'event' as const, generation: f.connection.generation, jobId: job.id,
    attemptId: command.attemptId!, seq: 2, state: 'completed' as const, output: { text: 'Never publish late output' } }
  const wake: KelpieTerminalHook = async (_tx, row) => { outcomes.push(row.state) }
  await recordKelpieEvent(f.prisma, f.ring, f.connection, event, wake)
  await recordKelpieEvent(f.prisma, f.ring, f.connection, event, wake)
  const view = await readKelpieJob(f.prisma, f.ring, { owner: f.owner, teamId: f.team.id, jobId: job.id })
  assert.equal(view.state, 'expired')
  assert.equal(view.output, null)
  assert.deepEqual(outcomes, ['expired'])
  const stored = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: job.id } })
  assert.ok(stored.cancelAcknowledgedAt)
  assert.ok(!stored.resultCiphertext!.includes('Never publish late output'))
  assert.deepEqual(await pollKelpieCommands(f.prisma, f.ring, f.connection), [])
})

dbTest('private agent homes admit and wait in their owning team, never their hidden system team', async t => {
  const f = await kelpieFixture(t)
  const job = await createKelpieJob(f.prisma, f.ring, { ...f.input, waitForResult: false })
  assert.equal(job.teamId, f.team.id)
  await assert.rejects(createKelpieJob(f.prisma, f.ring, {
    ...f.input, toolCallId: randomUUID(), teamId: f.homeTeam.id,
  }), /not found/)
  await f.prisma.$transaction(tx => registerKelpieWaiter(tx,
    { owner: f.owner, teamId: f.team.id, jobId: job.id }, noop,
    { runId: f.run.id, resumeState: f.input.resumeState }))
  assert.equal((await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: job.id } })).waitRunId, f.run.id)
})
dbTest('cancellation wins over late success and settles offline after explicit reconnect permission', async t => {
  const f = await kelpieFixture(t)
  const beforeSweep = await createKelpieJob(f.prisma, f.ring, f.input)
  await revokeKelpieDevice(f.prisma, f.owner, f.connection.deviceId)
  await allowKelpieDevice(f.prisma, f.owner, f.connection.deviceId)
  const connection = await claimKelpieConnection(f.prisma, f.owner, f.hello)
  const row = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: beforeSweep.id } })
  const outcomes: string[] = []
  const wake: KelpieTerminalHook = async (_tx, terminal) => { outcomes.push(terminal.state) }
  await recordKelpieEvent(f.prisma, f.ring, connection, { type: 'event', generation: connection.generation,
    jobId: beforeSweep.id, attemptId: row.attemptId, seq: 2, state: 'completed', output: { private: 'Never successful' } }, wake)
  const view = await readKelpieJob(f.prisma, f.ring, { owner: f.owner, teamId: f.team.id, jobId: beforeSweep.id })
  assert.equal(view.state, 'cancelled')
  assert.equal(view.output, null)
  assert.match(view.error!, /external effect/)
  assert.deepEqual(outcomes, ['cancelled'])
  assert.deepEqual(await pollKelpieCommands(f.prisma, f.ring, connection), [])
  const offline = await createKelpieJob(f.prisma, f.ring, { ...f.input, toolCallId: randomUUID() })
  await revokeKelpieDevice(f.prisma, f.owner, connection.deviceId)
  await allowKelpieDevice(f.prisma, f.owner, connection.deviceId)
  await settleKelpieJobs(f.prisma, f.ring, connection.deviceId, wake)
  await settleKelpieJobs(f.prisma, f.ring, connection.deviceId, wake)
  assert.equal((await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: offline.id } })).status, 'cancelled')
  assert.deepEqual(outcomes, ['cancelled', 'cancelled'])
  assert.equal((await listKelpieDevices(f.prisma, f.owner))[0]!.status, 'offline')
})
dbTest('terminal receipt racing revocation uses one lock order and never reactivates the installation', async t => {
  const f = await kelpieFixture(t)
  const job = await createKelpieJob(f.prisma, f.ring, f.input)
  const row = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: job.id } })
  const outcomes = await Promise.allSettled([
    recordKelpieEvent(f.prisma, f.ring, f.connection, { type: 'event', generation: f.connection.generation,
      jobId: job.id, attemptId: row.attemptId, seq: 2, state: 'completed', output: { text: 'Finished' } }, noop),
    revokeKelpieDevice(f.prisma, f.owner, f.connection.deviceId),
  ])
  assert.equal(outcomes[1]!.status, 'fulfilled')
  if (outcomes[0]!.status === 'rejected') assert.match(String(outcomes[0]!.reason), /not found/)
  assert.equal((await listKelpieDevices(f.prisma, f.owner))[0]!.status, 'revoked')
  const settled = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: job.id } })
  assert.ok(settled.status === 'completed' || settled.cancelRequestedAt)
  assert.equal(await pollKelpieCommands(f.prisma, f.ring, f.connection), null)
})
dbTest('explicit revoke and allow between sweeps cannot resurrect queued work or an obsolete socket', async t => {
  const f = await kelpieFixture(t)
  const job = await createKelpieJob(f.prisma, f.ring, f.input)
  await revokeKelpieDevice(f.prisma, f.owner, f.connection.deviceId)
  assert.ok((await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: job.id } })).cancelRequestedAt)
  await assert.rejects(claimKelpieConnection(f.prisma, f.owner, f.hello), /not found/)
  await assert.rejects(allowKelpieDevice(f.prisma, { ...f.owner, subject: randomUUID() }, f.connection.deviceId),
    /not found/)
  await allowKelpieDevice(f.prisma, f.owner, f.connection.deviceId)
  assert.equal((await listKelpieDevices(f.prisma, f.owner))[0]!.status, 'offline')
  assert.equal(await touchKelpieConnection(f.prisma, { ...f.connection, lifecycle: 'ready', modelReady: true,
    modelInstalled: true, modelCapabilities: ['text'] }), false)
  const connection = await claimKelpieConnection(f.prisma, f.owner, f.hello)
  const frames = await pollKelpieCommands(f.prisma, f.ring, connection)
  assert.equal(frames?.[0]?.type, 'cancel')
  const row = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: job.id } })
  await recordKelpieEvent(f.prisma, f.ring, connection, { type: 'event', generation: connection.generation,
    jobId: job.id, attemptId: row.attemptId, seq: 2, state: 'cancelled' }, noop)
  assert.equal((await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: job.id } })).status, 'cancelled')
})
dbTest('account inventory is personal and job reads are owner/team scoped with immutable replay', async t => {
  const f = await kelpieFixture(t)
  const job = await createKelpieJob(f.prisma, f.ring, f.input)
  assert.equal((await createKelpieJob(f.prisma, f.ring, f.input)).id, job.id)
  await assert.rejects(createKelpieJob(f.prisma, f.ring, {
    ...f.input, input: { includeScreenshot: false },
  }), /not found/)
  const scope = { owner: f.owner, teamId: f.team.id, jobId: job.id }
  await assert.rejects(readKelpieJob(f.prisma, f.ring, {
    ...scope, owner: { ...f.owner, subject: randomUUID() },
  }), /not found/)
  await assert.rejects(readKelpieJob(f.prisma, f.ring, { ...scope, teamId: randomUUID() }), /not found/)
  assert.equal((await listKelpieDevices(f.prisma, f.owner)).length, 1)
  assert.deepEqual(await listKelpieDevices(f.prisma, { ...f.owner, subject: randomUUID() }), [])
  const stored = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: job.id } })
  assert.equal(stored.waitRunId, f.run.id)
  assert.ok(!stored.inputCiphertext.includes('document-1'))
})
dbTest('new generation fences obsolete traffic and reconnect replays the exact attempt and tab version', async t => {
  const f = await kelpieFixture(t)
  const job = await createKelpieJob(f.prisma, f.ring, f.input)
  const first = (await pollKelpieCommands(f.prisma, f.ring, f.connection))![0]!
  assert.equal(first.type, 'command')
  const next = await claimKelpieConnection(f.prisma, f.owner, f.hello)
  assert.notEqual(next.generation, f.connection.generation)
  assert.equal(await pollKelpieCommands(f.prisma, f.ring, f.connection), null)
  assert.equal(await touchKelpieConnection(f.prisma, { ...f.connection, lifecycle: 'ready', modelReady: true,
    modelInstalled: true, modelCapabilities: ['text'] }), false)
  const replay = (await pollKelpieCommands(f.prisma, f.ring, next))![0]!
  assert.equal(replay.attemptId, first.attemptId)
  if (replay.type === 'command') assert.equal(replay.tabVersion, 'document-1')
  const event = { type: 'event' as const, generation: f.connection.generation, jobId: job.id,
    attemptId: first.attemptId!, seq: 2, state: 'completed' as const, output: { answer: 'private' } }
  await assert.rejects(recordKelpieEvent(f.prisma, f.ring, f.connection, event, noop), /not found/)
  await recordKelpieEvent(f.prisma, f.ring, next, { ...event, generation: next.generation }, noop)
  const view = await readKelpieJob(f.prisma, f.ring, { owner: f.owner, teamId: f.team.id, jobId: job.id })
  assert.deepEqual(view.output, { answer: 'private' })
})
dbTest('canonical browser jobs require explicit v1 capability and keep request separate from tab pins', async t => {
  const f = await kelpieFixture(t)
  const legacyInput = { ...f.input, operation: 'control' as const,
    input: { request: { version: 1, method: 'tabs.list', params: {} } }, tabId: null, tabVersion: null }
  await assert.rejects(createKelpieJob(f.prisma, f.ring, legacyInput), /unavailable/)

  const v1Hello = { ...f.hello, capabilities: ['browser.control', 'browser.control.v1', 'page.extract'] as const }
  const connection = await claimKelpieConnection(f.prisma, f.owner, v1Hello)
  const job = await createKelpieJob(f.prisma, f.ring, { ...legacyInput, deviceId: connection.deviceId })
  const command = (await pollKelpieCommands(f.prisma, f.ring, connection))![0]!
  assert.equal(command.type, 'command')
  if (command.type !== 'command') throw new Error('Expected command')
  assert.equal(command.operation, 'control')
  assert.deepEqual(command.input, legacyInput.input)
  assert.equal(command.tabId, null)
  assert.equal(command.tabVersion, null)
  await recordKelpieEvent(f.prisma, f.ring, connection, { type: 'event', generation: connection.generation,
    jobId: job.id, attemptId: command.attemptId, seq: 2, state: 'completed', output: {
      response: { version: 1, ok: true, value: { tabs: [{ id: 'tab-1' }] } },
      tabs: [{ tabId: 'tab-1', tabVersion: 'doc-1' }],
    } }, noop)
  const result = await readKelpieJob(f.prisma, f.ring, { owner: f.owner, teamId: f.team.id, jobId: job.id })
  assert.deepEqual(result.output?.tabs, [{ tabId: 'tab-1', tabVersion: 'doc-1' }])
})
dbTest('terminal event and wake commit atomically; duplicate or late accepted events cannot overwrite output', async t => {
  const f = await kelpieFixture(t)
  const job = await createKelpieJob(f.prisma, f.ring, f.input)
  const command = (await pollKelpieCommands(f.prisma, f.ring, f.connection))![0]!
  const event = { type: 'event' as const, generation: f.connection.generation, jobId: job.id,
    attemptId: command.attemptId!, seq: 2, state: 'completed' as const, output: { text: 'durable answer' } }
  await assert.rejects(recordKelpieEvent(f.prisma, f.ring, f.connection, event, async () => { throw new Error('Wake rollback') }),
    /Wake rollback/)
  assert.equal((await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: job.id } })).status, 'queued')
  let wakes = 0
  const wake: KelpieTerminalHook = async (tx, row) => {
    wakes++
    await tx.kelpieJob.update({ where: { id: row.id }, data: { resumedRunId: randomUUID() } })
  }
  await recordKelpieEvent(f.prisma, f.ring, f.connection, event, wake)
  await recordKelpieEvent(f.prisma, f.ring, f.connection, event, wake)
  await recordKelpieEvent(f.prisma, f.ring, f.connection, { ...event, seq: 1, state: 'accepted', output: {} }, wake)
  assert.equal(wakes, 1)
  const stored = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: job.id } })
  assert.ok(!stored.resultCiphertext!.includes('durable answer'))
  assert.equal(stored.eventSeq, 2)
})
dbTest('wait=false survives natural run completion; a same-thread successor binds and receives fast result', async t => {
  const f = await kelpieFixture(t)
  const job = await createKelpieJob(f.prisma, f.ring, { ...f.input, waitForResult: false })
  await f.prisma.run.update({ where: { id: f.run.id }, data: { status: 'completed' } })
  await settleKelpieJobs(f.prisma, f.ring, f.connection.deviceId, noop)
  const command = (await pollKelpieCommands(f.prisma, f.ring, f.connection))![0]!
  assert.equal(command.type, 'command')
  let wakes = 0
  await recordKelpieEvent(f.prisma, f.ring, f.connection, { type: 'event', generation: f.connection.generation,
    jobId: job.id, attemptId: command.attemptId!, seq: 2, state: 'completed', output: { text: 'done early' } },
  async () => { wakes++ })
  assert.equal(wakes, 0)
  const successor = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id,
    principalUserId: f.user.id, status: 'waiting_input' } })
  const scope = { owner: f.owner, teamId: f.team.id, jobId: job.id }
  await f.prisma.$transaction(tx => registerKelpieWaiter(tx, scope, async (_tx, row) => {
    wakes++; assert.equal(row.wait_run_id, successor.id)
  }, { runId: successor.id, resumeState: f.input.resumeState }))
  assert.equal(wakes, 1)
  await assert.rejects(f.prisma.$transaction(tx => registerKelpieWaiter(tx, scope, noop, {
    runId: successor.id, resumeState: { ...f.input.resumeState, actorContext: { ...f.input.resumeState.actorContext,
      actor: { actorType: 'user', actorId: randomUUID() } } },
  })), /not found/)
})
dbTest('pause, root pause, revoke and deadline stop jobs, and durable cancellations replay until receipt', async t => {
  const f = await kelpieFixture(t)
  const job = await createKelpieJob(f.prisma, f.ring, f.input)
  await cancelKelpieJob(f.prisma, { owner: f.owner, teamId: f.team.id, jobId: job.id })
  assert.equal((await pollKelpieCommands(f.prisma, f.ring, f.connection))![0]!.type, 'cancel')
  await f.prisma.run.update({ where: { id: f.run.id }, data: { pauseRequestedAt: new Date() } })
  await settleKelpieJobs(f.prisma, f.ring, f.connection.deviceId, noop)
  const cancel = (await pollKelpieCommands(f.prisma, f.ring, f.connection))![0]!
  assert.equal(cancel.type, 'cancel')
  await recordKelpieEvent(f.prisma, f.ring, f.connection, { type: 'event', generation: f.connection.generation,
    jobId: job.id, attemptId: cancel.attemptId!, seq: 2, state: 'completed', output: { text: 'Late private output' } }, noop)
  assert.equal((await readKelpieJob(f.prisma, f.ring,
    { owner: f.owner, teamId: f.team.id, jobId: job.id })).state, 'cancelled')
  assert.deepEqual(await pollKelpieCommands(f.prisma, f.ring, f.connection), [])
  await f.prisma.run.update({ where: { id: f.run.id }, data: { pauseRequestedAt: null } })
  const expired = await createKelpieJob(f.prisma, f.ring, { ...f.input, toolCallId: randomUUID() })
  await f.prisma.kelpieJob.update({ where: { id: expired.id }, data: { deadline: new Date(Date.now() - 1000) } })
  await settleKelpieJobs(f.prisma, f.ring, f.connection.deviceId, noop)
  assert.equal((await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: expired.id } })).status, 'expired')
  const root = await f.prisma.run.create({ data: { agentId: f.agent.id, threadId: f.thread.id,
    status: 'running', pauseRequestedAt: new Date() } })
  const stopped = await createKelpieJob(f.prisma, f.ring, { ...f.input, toolCallId: randomUUID() })
  await f.prisma.run.update({ where: { id: f.run.id }, data: { goalBudgetRootRunId: root.id } })
  await settleKelpieJobs(f.prisma, f.ring, f.connection.deviceId, noop)
  assert.equal((await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: stopped.id } })).status, 'cancelled')
  await revokeKelpieDevice(f.prisma, f.owner, f.connection.deviceId)
  assert.equal(await pollKelpieCommands(f.prisma, f.ring, f.connection), null)
  await assert.rejects(claimKelpieConnection(f.prisma, f.owner, f.hello), /not found/)
  await assert.rejects(allowKelpieDevice(f.prisma, { ...f.owner, subject: randomUUID() }, f.connection.deviceId),
    /not found/)
  await allowKelpieDevice(f.prisma, f.owner, f.connection.deviceId)
  assert.equal((await listKelpieDevices(f.prisma, f.owner))[0]!.status, 'offline')
  assert.equal(await pollKelpieCommands(f.prisma, f.ring, f.connection), null)
  const reconnected = await claimKelpieConnection(f.prisma, f.owner, f.hello)
  assert.equal(reconnected.deviceId, f.connection.deviceId)
  assert.notEqual(reconnected.generation, f.connection.generation)
  const oldJob = await f.prisma.kelpieJob.findUniqueOrThrow({ where: { id: stopped.id } })
  assert.ok(oldJob.cancelRequestedAt || oldJob.status === 'cancelled')
})
