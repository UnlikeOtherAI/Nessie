import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import test from 'node:test'

import {
  EXISTING_CODING_SESSION_OWNER_KEY, canonicalExecutorPayload,
  type ExecutorCodingSessionStatus, type ExecutorSessionViewExchange,
} from '@nessie/schemas'

import {
  exchangeExecutorSessionViews, readExecutorSessionView, changeExecutorSessionShare, listExecutorHostSessions,
  readExecutorSessionTranscript,
} from '../src/index.js'
import { leaseTestPrisma, seedLeaseWorld } from './lease-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const secret = 'session-view-test-encryption'

dbTest('a signed v2 upload resumes by sequence, survives viewer absence and enforces retention and grants', async () => {
  const prisma = leaseTestPrisma()
  const world = await sessionViewWorld(prisma)
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const machinePublicKey = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url')
  const target = { executorId: world.executorId, sessionId: randomUUID() }
  const ownerKey = `sha256:${'a'.repeat(64)}`
  let now = new Date()
  const exchange = (input: Partial<ExecutorSessionViewExchange>, transcriptV2 = true) => {
    now = new Date(now.getTime() + 1_000)
    const signed = { executorId: target.executorId, connectionEpoch: '1',
      observedAt: now.toISOString(), frames: [], ...input }
    const signature = sign(null, Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.session_view.v1', signed)),
      privateKey).toString('base64url')
    return exchangeExecutorSessionViews(prisma, secret, { ...signed, signature }, now, undefined, { transcriptV2 })
  }
  const upload = (seqs: number[], owner = ownerKey) => ({
    sessionId: target.sessionId, ownerKey: owner, summary: { branch: 'fix/test', workingSince: now.toISOString() },
    controls: { capturedAt: now.toISOString(), sendMode: 'managed' as const, canInterrupt: true },
    events: seqs.map(seq => ({ seq, at: now.toISOString(), entry: {
      kind: 'message' as const, role: 'assistant' as const, id: randomUUID(), mode: 'replace' as const,
      text: `private transcript ${seq}`,
    } })),
  })
  const read = (after = 0, actor = world.holderContext, at = now) =>
    readExecutorSessionTranscript(prisma, secret, actor, target, after, at)
  try {
    await prisma.executor.update({ where: { id: target.executorId }, data: {
      machinePublicKey, activeConnectionEpoch: 1, lastSeenAt: now,
    } })
    const enrollmentId = randomUUID()
    await prisma.ephemeralAuthToken.create({ data: {
      kind: 'executor_enrollment', lookupKey: enrollmentId, subjectId: target.executorId,
      payload: { id: enrollmentId, executorId: target.executorId, challengeVerifier: randomUUID(), pendingPublicKey: machinePublicKey },
      expiresAt: now, consumedAt: now,
    } })
    const probe = await exchange({ sessions: [{ sessionId: target.sessionId, ownerKey,
      agent: 'codex', title: 'Transcript', root: 'work', status: 'working', updatedAt: now.toISOString() }] })
    assert.equal(probe.transcriptVersion, 2)
    assert.equal((await exchange({}, false)).transcriptVersion, undefined)
    const wrong = await exchange({ transcripts: [upload([1], `sha256:${'b'.repeat(64)}`)] })
    assert.deepEqual(wrong.transcriptAcks, [])
    const gap = await exchange({ transcripts: [upload([2])] })
    assert.deepEqual(gap.transcriptAcks, [{ sessionId: target.sessionId, cursor: 0 }])
    const first = await exchange({ transcripts: [upload([1, 2])] })
    assert.deepEqual(first.transcriptAcks, [{ sessionId: target.sessionId, cursor: 2 }])
    assert.deepEqual(first.requests, [], 'v2 upload does not require a viewer lease')
    await exchange({ transcripts: [upload([1, 2, 3])] })
    assert.deepEqual((await read(1)).events.map(event => event.seq), [2, 3])
    const ciphertext = await prisma.executorHostSessionEvent.findMany({ where: target })
    assert.equal(ciphertext.length, 3)
    assert.ok(ciphertext.every(event => !event.ciphertext.includes('private transcript')))
    const status = await readExecutorSessionView(prisma, secret, world.holderContext, target, now)
    assert.equal(status.conversation?.sendMode, 'managed')
    assert.equal(status.session.branch, 'fix/test')
    assert.equal(status.transcriptVersion, 2)
    const member = await prisma.user.findUniqueOrThrow({ where: { id: world.memberId } })
    await assert.rejects(read(0, world.memberContext), /Session not found/)
    await changeExecutorSessionShare(prisma, world.holderContext, target, { email: member.email })
    assert.equal((await read(2, world.memberContext)).cursor, 3)
    assert.equal((await readExecutorSessionView(prisma, secret, world.memberContext, target)).canInteract, false)
    await changeExecutorSessionShare(prisma, world.holderContext, target, { removeUserId: member.id })
    await assert.rejects(read(2, world.memberContext), /Session not found/)
    const expiry = new Date(now.getTime() + 31 * 86400_000)
    assert.deepEqual(await read(0, world.holderContext, expiry), { events: [], cursor: 3, oldest: 3, more: false })
    await prisma.executorHostSessionEvent.deleteMany({ where: { ...target, expiresAt: { lte: expiry } } })
    assert.equal(await prisma.executorHostSessionEvent.count({ where: target }), 0)
    await exchange({ transcripts: [upload([1, 2, 3])] })
    assert.deepEqual(await read(), { events: [], cursor: 3, oldest: 3, more: false })
  } finally {
    await world.cleanup()
    await prisma.$disconnect()
  }
})

async function sessionViewWorld(prisma: Parameters<typeof seedLeaseWorld>[0]) {
  const world = await seedLeaseWorld(prisma, { codingSessions: true, pairingOwner: 'holder', scope: 'private' })
  // This is an unbound local installation. Saved view demand consumes actual
  // local team membership; an organisation role alone is insufficient.
  await prisma.teamMember.createMany({ data: [world.holderId, world.adminId, world.memberId].map(userId => ({
    teamId: world.holderContext.tenant.teamId!, userId, role: 'member' as const,
  })) })
  return world
}

dbTest('session screens are owner-only, encrypted, independently relayed, and epoch fenced', async () => {
  const prisma = leaseTestPrisma()
  const world = await sessionViewWorld(prisma)
  const now = new Date()
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const ownerKey = `sha256:${'a'.repeat(64)}`
  const ids = [randomUUID(), randomUUID()]
  try {
    await prisma.executor.update({ where: { id: world.executorId }, data: {
      machinePublicKey: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url'),
      activeConnectionEpoch: 1,
      localMcp: [{ server: 'coding-sessions', available: true, observedAt: now.toISOString(), codingSessions: ids.map((sessionId) => ({
        sessionId, ownerKey, title: 'Terminal', agent: 'terminal', root: 'work', status: 'working', updatedAt: now.toISOString(),
      })) }],
    } })
    await prisma.executorHostSession.createMany({ data: ids.map((sessionId) => ({
      executorId: world.executorId, sessionId, ownerKey, title: 'Terminal', agent: 'terminal', root: 'work',
      status: 'working', reportedAt: now, requestedUntil: new Date(0),
    })) })
    const read = (sessionId: string, actor = world.holderContext, time = now) => readExecutorSessionView(
      prisma, secret, actor, { executorId: world.executorId, sessionId }, time,
    )
    await assert.rejects(read(ids[0]!, world.adminContext), /Session not found/)
    await assert.rejects(read(ids[0]!, world.memberContext), /Session not found/)
    await assert.rejects(read(randomUUID()), /Session not found/)
    assert.equal((await read(ids[0]!)).screen, null)
    assert.equal((await read(ids[1]!)).screen, null)
    const exchange = (
      frames: ExecutorSessionViewExchange['frames'], epoch = '1', time = now,
      sessions?: ExecutorSessionViewExchange['sessions'],
    ) => {
      const payload = {
        executorId: world.executorId, connectionEpoch: epoch, observedAt: time.toISOString(), frames,
        ...(sessions ? { sessions } : {}),
      }
      const signature = sign(null, Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.session_view.v1', payload)), privateKey)
        .toString('base64url')
      return exchangeExecutorSessionViews(prisma, secret, { ...payload, signature }, time)
    }
    assert.equal((await exchange([])).requests.length, 2)
    const screen = (ansi: string) => ({ ansi, cols: 120, rows: 36, kind: 'terminal' as const, capturedAt: now.toISOString() })
    const frames = ids.map((sessionId, index) => ({ sessionId, ownerKey, screen: screen(`PRIVATE_TERMINAL_${index}`) }))
    await exchange(frames)
    assert.equal((await read(ids[0]!)).screen?.ansi, 'PRIVATE_TERMINAL_0')
    assert.equal((await read(ids[1]!)).screen?.ansi, 'PRIVATE_TERMINAL_1')
    const stored = await prisma.executorHostSession.findMany({ where: { executorId: world.executorId } })
    assert.ok(stored.every((row) => !row.screenCiphertext?.includes('PRIVATE_TERMINAL')))
    await assert.rejects(exchange(frames, '0'), /fenced/)
    const later = new Date(now.getTime() + 1_000)
    await exchange([{ ...frames[0]!, ownerKey: `sha256:${'b'.repeat(64)}`, screen: screen('WRONG_OWNER') }], '1', later)
    assert.equal((await read(ids[0]!)).screen?.ansi, 'PRIVATE_TERMINAL_0')
    await assert.rejects(read(ids[0]!, world.adminContext), /Session not found/)
    const expired = new Date(now.getTime() + 31_000)
    const member = await prisma.user.findUniqueOrThrow({ where: { id: world.memberContext.actor.actorId } })
    const input = { executorId: world.executorId, sessionId: ids[0]! }
    await assert.rejects(changeExecutorSessionShare(prisma, world.adminContext, input, { email: member.email }),
      /Session not found/)
    await changeExecutorSessionShare(prisma, world.holderContext, input, { email: member.email })
    await exchange([], '1', later, [{
      sessionId: ids[0]!, ownerKey: 'sha256:' + 'c'.repeat(64), title: 'Different owner',
      agent: 'terminal', root: 'work', status: 'working', updatedAt: later.toISOString(),
    }])
    assert.equal((await read(ids[0]!, world.memberContext)).session.title, 'Terminal',
      'a report cannot redirect an existing share to another owner')
    assert.equal((await read(ids[0]!, world.memberContext)).screen?.ansi, 'PRIVATE_TERMINAL_0')
    assert.equal((await read(ids[0]!, world.memberContext)).canShare, false)
    await assert.rejects(read(ids[1]!, world.memberContext), /Session not found/)
    assert.deepEqual((await listExecutorHostSessions(prisma, world.memberContext)).data.map((s) => s.sessionId),
      [ids[0]])
    await assert.rejects(changeExecutorSessionShare(prisma, world.memberContext, input, { email: member.email }),
      /Session not found/)
    await changeExecutorSessionShare(prisma, world.holderContext, input, { removeUserId: member.id })
    await assert.rejects(read(ids[0]!, world.memberContext), /Session not found/)
    assert.equal((await read(ids[0]!, world.holderContext, expired)).screen, null, 'an expired ciphertext is not served')
    await exchange([], '1', expired)
    assert.equal(await prisma.executorHostSession.count({ where: { executorId: world.executorId } }), 2,
      'session metadata survives expired viewer demand')
    assert.equal((await prisma.executorHostSession.findUniqueOrThrow({
      where: { executorId_sessionId: { executorId: world.executorId, sessionId: ids[1]! } },
    })).screenCiphertext, null)
    const discovered = randomUUID()
    await exchange([], '1', expired, [{
      sessionId: discovered, ownerKey, title: 'Discovered session',
      agent: 'terminal', root: 'work', status: 'closed', updatedAt: expired.toISOString(),
    }])
    assert.equal((await read(discovered)).session.title, 'Discovered session',
      'signed inventory creates durable session metadata even without an open viewer')
    const statusOf = async (sessionId: string) => (await prisma.executorHostSession.findUniqueOrThrow({
      where: { executorId_sessionId: { executorId: world.executorId, sessionId } },
    })).status
    const vanished = randomUUID()
    const saved = randomUUID()
    const after = new Date(expired.getTime() + 1_000)
    const row = (sessionId: string, status: ExecutorCodingSessionStatus, at = expired) => ({
      sessionId, ownerKey, title: status, agent: 'terminal' as const, root: 'work', status, updatedAt: at.toISOString(),
    })
    const full = () => Array.from({ length: 32 }, () => row(randomUUID(), 'working', after))
    await exchange([], '1', expired, [row(vanished, 'working'), row(saved, 'unknown')])
    await exchange([], '1', after, [row(saved, 'unknown')])
    assert.equal(await statusOf(vanished), 'closed', 'an open session the inventory no longer carries has ended')
    assert.equal(await statusOf(saved), 'unknown', 'a saved native conversation keeps its own state')
    assert.equal(await statusOf(ids[0]!), 'closed')
    await exchange([], '1', after, [row(vanished, 'working', after)])
    await exchange([], '1', after, full())
    assert.equal(await statusOf(vanished), 'working', 'a report full of open sessions may have cut one off')
    await exchange([], '1', expired, [])
    assert.equal(await statusOf(vanished), 'working', 'a late report never ends a session a newer one named')
  } finally {
    await world.cleanup()
    await prisma.$disconnect()
  }
})


dbTest('external native sessions remain pairing-owner private even when an old share row exists', async () => {
  const prisma = leaseTestPrisma()
  const world = await sessionViewWorld(prisma)
  const sessionId = randomUUID()
  const input = { executorId: world.executorId, sessionId }
  try {
    await prisma.executorHostSession.create({ data: {
      ...input, ownerKey: EXISTING_CODING_SESSION_OWNER_KEY, title: 'Private native conversation', agent: 'codex',
      root: 'existing', status: 'unknown', reportedAt: new Date(), requestedUntil: new Date(0),
    } })
    const view = await readExecutorSessionView(prisma, secret, world.holderContext, input)
    assert.equal(view.canShare, false)
    assert.equal(view.session.origin, 'external')
    const memberId = world.memberContext.actor.actorId
    await prisma.executorHostSessionShare.create({ data: { ...input, userId: memberId } })
    await assert.rejects(readExecutorSessionView(prisma, secret, world.memberContext, input), /Session not found/u)
    await assert.rejects(readExecutorSessionView(prisma, secret, world.adminContext, input), /Session not found/u)
    assert.deepEqual((await listExecutorHostSessions(prisma, world.memberContext)).data, [])
    await assert.rejects(changeExecutorSessionShare(prisma, world.holderContext, input, { removeUserId: memberId }),
      /Session not found/u)
  } finally { await world.cleanup(); await prisma.$disconnect() }
})
