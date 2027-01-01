import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { executorCodingSessionResultScope, type ExecutorCodingSessionAuthority } from '@nessie/schemas'
import { originalCodingFixture } from './original-coding-fixture.js'
import { mintPrivateAssignmentProof } from './private-assignment-fixture.js'
import { readExecutorSessionStartOutcome } from '../src/executor-session-start.js'
import { readExecutorSessionView } from '../src/executor-session-views.js'
import { checkExecutorSessionAuthority } from '../src/executor-session-authority-check.js'
import { executorCommandDigest } from '../src/executor-command-codec.js'
import { markExecutorCommandUnknownOutcome, readExecutorCommandResult } from '../src/executor-command-results.js'
import { recordAuthorizedExecutorCommandReceipt } from '../src/executor-daemon-control.js'
import { requestExecutorSessionAction } from '../src/executor-session-actions.js'

if (!process.env.DATABASE_URL) throw new Error('SESSION_BOUNDARY_REQUIRES_ISOLATED_DATABASE')

test('stored command results require the captured reader and current custody at final disclosure', async () => {
  const f = await originalCodingFixture()
  try {
    const started = await f.start()
    const read = (actor = f.owner) => readExecutorCommandResult(f.prisma, f.encryption, started.commandId, actor)
    assert.equal((await read())?.success, true)
    assert.equal((await readExecutorCommandResult(f.prisma, f.encryption, started.commandId))?.success, false)
    await f.connect()
    assert.equal((await read())?.code, 'EXECUTOR_CODING_SESSION_RESULT_WITHHELD')
  } finally { await f.cleanup() }
})

test('a managed start outcome requires the original reader and current connection', async () => {
  const f = await originalCodingFixture({ devStart: true })
  try {
    const { binding, sessionId } = await f.start()
    const run = await f.raw.run.findUniqueOrThrow({ where: { id: binding.runId }, select: { triggerMessageId: true } })
    assert.ok(run.triggerMessageId)
    const read = (actor = f.owner) => readExecutorSessionStartOutcome(f.prisma, f.encryption, run.triggerMessageId!, actor)
    const withheld = { state: 'refused', code: 'outcome_unknown' }
    assert.deepEqual(await read(await f.actorFor(f.ownerId)), { state: 'started', sessionId })
    assert.deepEqual(await read(await f.actorFor(f.adminId)), withheld)
    await f.connect()
    assert.deepEqual(await read(), withheld)
  } finally { await f.cleanup() }
})

const check = (f: Awaited<ReturnType<typeof originalCodingFixture>>, scope: ExecutorCodingSessionAuthority,
  kind: 'command' | 'view' | 'action', phase: 'execute' | 'publish' = 'execute') => {
  const payload = { executorId: f.executorId, connectionEpoch: f.currentEpoch(), commandId: scope.commandId,
    selectionDigest: executorCommandDigest(executorCodingSessionResultScope(scope)), kind, phase,
    observedAt: new Date().toISOString(), requestNonce: randomUUID() }
  return checkExecutorSessionAuthority(f.prisma, f.encryption, { ...payload,
    signature: f.signControl('session_authority', payload) }, f.admission)
}

test('a signed session start consumes the binding’s Trigger again before the provider effect', async () => {
  const f = await originalCodingFixture()
  try {
    const unadmitted = await f.bind(f.owner, false)
    await assert.rejects(f.command(unadmitted), { code: 'EXECUTOR_COMMAND_PAYLOAD_INVALID' })
    assert.equal(await f.raw.executorCommand.count({ where: { bindingId: unadmitted.bindingId } }), 0)

    const binding = await f.bind(), commandId = await f.command(binding)
    const envelope = await f.poll()
    assert.equal(envelope?.commandId, commandId)
    const scope = envelope!.payload.codingSessionAuthority as ExecutorCodingSessionAuthority
    const receipt = { commandId, state: 'accepted' as const, occurredAt: new Date().toISOString() }
    const payload = { connectionEpoch: f.currentEpoch(), executorId: f.executorId, receipt }
    await recordAuthorizedExecutorCommandReceipt(f.prisma, f.encryption, { ...payload,
      signature: f.signControl('receipt', payload) }, new Date(), { humanAuthority: f.admission })
    assert.equal((await check(f, scope, 'command')).authority.operation, 'session_start')

    const { triggerDeliveryId } = await f.raw.run.findUniqueOrThrow({ where: { id: binding.runId } })
    assert.ok(triggerDeliveryId)
    const { triggerId } = await f.raw.agentTriggerDelivery.findUniqueOrThrow({ where: { id: triggerDeliveryId } })
    await f.raw.agentTrigger.update({ where: { id: triggerId }, data: { config: { fixtureWithdrawn: true } } })
    await assert.rejects(check(f, scope, 'command'), { code: 'EXECUTOR_COMMAND_PAYLOAD_INVALID' })
    assert.equal(await f.raw.executorPrivateSessionAdmission.count({ where: { commandId } }), 0)
  } finally { await f.cleanup() }
})

test('a delivery timeout without an acceptance receipt never grants command execution', async () => {
  const f = await originalCodingFixture()
  try {
    const binding = await f.bind(), id = await f.command(binding)
    const envelope = await f.poll()
    assert.equal(envelope?.commandId, id)
    await markExecutorCommandUnknownOutcome(f.prisma, id)
    await assert.rejects(check(f, envelope!.payload.codingSessionAuthority as ExecutorCodingSessionAuthority, 'command'))
  } finally { await f.cleanup() }
})

test('action execute and publication consume the captured original control carrier', async () => {
  const f = await originalCodingFixture()
  try {
    const started = await f.start(), target = { executorId: f.executorId, sessionId: started.sessionId }
    await readExecutorSessionView(f.prisma, f.encryption, f.owner, target)
    const capturedAt = new Date().toISOString()
    await f.report([started.summary], [{ ...target, ownerKey: f.ownerKey,
      screen: { ansi: 'Synthetic control', cols: 80, rows: 24, kind: 'terminal', capturedAt },
      conversation: { messages: [], truncated: false, capturedAt, sendMode: 'managed', canInterrupt: true } }])
    const id = randomUUID()
    await requestExecutorSessionAction(f.prisma, f.encryption, f.owner, target, { id, kind: 'interrupt' })
    const scope = (await f.raw.executorSessionAction.findUniqueOrThrow({ where: { id } }))
      .sessionAuthority as ExecutorCodingSessionAuthority
    assert.equal((await check(f, scope, 'action')).purpose, 'control')
    await f.raw.uoaAssuranceCredential.update({ where: { id: f.proofs.get(f.ownerId)! },
      data: { revokedAt: new Date() } })
    await assert.rejects(check(f, scope, 'action', 'publish'))
  } finally { await f.cleanup() }
})

test('signed viewer check consumes captured A1 requester after A0 GC; a view scope cannot be retargeted into action authority', async () => {
  const f = await originalCodingFixture()
  try {
    const started = await f.start(), originalProof = f.proofs.get(f.ownerId)!
    const phone = await mintPrivateAssignmentProof(f, f.ownerId, { sameFamily: false })
    await f.raw.uoaAssuranceCredential.delete({ where: { id: originalProof } })
    await f.connect()
    const target = { executorId: f.executorId, sessionId: started.sessionId }
    const view = await readExecutorSessionView(f.prisma, f.encryption, phone, target)
    assert.equal(view.canInteract, true, 'the owner keeps control from A1 after A0 was erased')
    const offers = await f.report([])
    const scope = offers.requests[0]?.codingSessionAuthority
    assert.ok(scope)
    const answer = await check(f, scope, 'view')
    assert.equal(answer.purpose, 'read')
    assert.deepEqual(executorCodingSessionResultScope(answer.authority), executorCodingSessionResultScope(scope))
    assert.ok(Date.parse(answer.validUntil) <= Date.now() + 5_000)
    assert.ok(Date.parse(answer.authority.expiresAt) <= Date.now() + 30_000)
    await assert.rejects(check(f, { ...scope, operation: 'session_user_action', purpose: 'control' }, 'action'))
    await assert.rejects(check(f, { ...scope, admissions: [{ ...scope.admissions[0]!, sessionId: randomUUID() }] }, 'view'))
    await readExecutorSessionView(f.prisma, f.encryption, phone, target)
    await assert.rejects(check(f, scope, 'view', 'publish'), 'a replaced requester lease never revives the earlier scope')
    const current = (await f.report([])).requests[0]!.codingSessionAuthority!
    await f.raw.executorHostSession.update({ where: { executorId_sessionId: target },
      data: { requestedUntil: new Date(Date.now() - 1) } })
    await assert.rejects(check(f, current, 'view', 'publish'))
  } finally { await f.cleanup() }
})

test('command authority accepts only the original selected scope and refuses publication after epoch withdrawal', async () => {
  const f = await originalCodingFixture()
  try {
    const started = await f.start()
    const binding = await f.bind(), id = await f.command(binding, f.owner, 'session_list')
    const envelope = await f.poll()
    assert.equal(envelope?.commandId, id)
    const scope = envelope!.payload.codingSessionAuthority as ExecutorCodingSessionAuthority
    assert.deepEqual(scope.admissions.map(row => row.sessionId), [started.sessionId])
    // Delivery alone is not an accepted execution carrier.
    await assert.rejects(check(f, scope, 'command'))
    const receipt = { commandId: id, state: 'accepted' as const, occurredAt: new Date().toISOString() }
    const payload = { executorId: f.executorId, connectionEpoch: f.currentEpoch(), receipt }
    await recordAuthorizedExecutorCommandReceipt(f.prisma, f.encryption, { ...payload,
      signature: f.signControl('receipt', payload) }, new Date(), { humanAuthority: f.admission })
    assert.equal((await check(f, scope, 'command')).purpose, 'read')
    await assert.rejects(check(f, { ...scope, filter: { search: 'other' } }, 'command'))
    await f.connect()
    await assert.rejects(check(f, scope, 'command', 'publish'))
  } finally { await f.cleanup() }
})
