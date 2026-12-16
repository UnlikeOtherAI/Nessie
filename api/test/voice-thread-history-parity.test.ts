import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { requireVoiceThreadReadAccess } from '../src/services/voice/voice-record-access.js'
import { runVoiceTool, runVoiceToolCall } from '../src/services/voice/voice-tools.js'
import { registerVoiceConversationRoutes } from '../src/routes/voice-conversation.js'
import Fastify from 'fastify'
import { registerThreadRoutes } from '../src/routes/threads.js'
import { actorContextFor, seed, teardown } from './fixtures/voice-conversation-seed.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('the member feed and the in-call assistant reply endpoint disclose the same message before and after its basis changes', async t => {
  const fixture = await seed('interactive-paired-history')
  const { prisma, organizationId, threadId, sessionId } = fixture
  const actor = actorContextFor(fixture)
  const app = Fastify()
  try {
    const deps = { prisma, requireActorContext: () => actor, requireUserActor: () => true,
      personDisplays: { resolve: async () => [] }, allowedCorsOrigins: [], config: { mode: 'selfHosted' } } as never
    registerThreadRoutes(app, deps)
    registerVoiceConversationRoutes(app, deps, { config: { voiceCredential: true } })
    const anchor = await prisma.message.create({ data: { threadId, userId: fixture.userId, role: 'user',
      content: 'Synthetic handoff anchor', createdAt: new Date(Date.now() - 10_000) } })
    const content = 'Synthetic private decision ' + randomUUID()
    const message = await prisma.message.create({ data: { threadId, agentId: fixture.agentId, role: 'assistant', content } })
    const key = { entry: '18.07', transport: 'http-voice-handoff', principalMode: 'voice-session-owner',
      operation: 'read-entitled-assistant-replies-during-call', stage: 'retrieval', audience: 'assistant-conversation' }
    const build = process.env.NESSIE_PERMISSION_BUILD
    const deniedReader = randomUUID()
    const plan = { ...key, team: fixture.teamId, fixtureRevision: message.id, taskScope: threadId,
      principal: fixture.userId, target: message.id, sessionId, anchor: anchor.id,
      allow: { grantRevision: 'unrestricted', expectedDigest: createHash('sha256').update(content).digest('hex') },
      deny: { grantRevision: deniedReader, expectedResults: [] } }
    const observe = (record: unknown) => t.diagnostic(JSON.stringify(record))
    observe({ build, cases: [plan] })
    const replies = async (arm: string) => {
      const attempt = arm + '/voice-replies'
      const res = await app.inject({ method: 'GET', url: '/api/v1/messaging/voice/sessions/' + sessionId + '/replies?after=' + anchor.id })
      observe({ attempt, build, operation: key.operation, target: message.id, status: res.statusCode, body: res.body })
      assert.equal(res.statusCode, 200, res.body)
      return res.json().data.replies.find((row: { messageId: string }) => row.messageId === message.id)
    }
    const feed = async (arm: string) => {
      const response = await app.inject({ method: 'GET', url: '/api/v1/messaging/threads/' + threadId + '/messages' })
      observe({ attempt: arm + '/member-feed', build, operation: key.operation, target: message.id, status: response.statusCode, body: response.body })
      assert.equal(response.statusCode, 200, response.body)
      return response.json().data.find((row: { id: string }) => row.id === message.id)
    }
    assert.equal((await feed('allow')).content, content)
    assert.equal((await replies('allow')).text, content)
    await prisma.messageBasisScope.create({ data: { organizationId, messageId: message.id, scopeType: 'user', scopeId: deniedReader } })
    const hidden = await feed('deny')
    assert.equal(hidden.restricted, true)
    assert.equal(hidden.content, '')
    assert.ok(!(await replies('deny'))?.text)
  } finally {
    await app.close()
    await teardown(fixture)
  }
})

dbTest('a replayed native voice history call rechecks the message returned by the member feed', async t => {
  const f = await seed('voice-member-tool')
  const app = Fastify()
  try {
    const { prisma, organizationId, threadId, sessionId } = f
    const actor = actorContextFor(f)
    registerThreadRoutes(app, { prisma, requireActorContext: () => actor, config: { mode: 'selfHosted' },
      allowedCorsOrigins: [], personDisplays: { resolve: async () => [] } } as never)
    const session = await prisma.voiceSession.findUniqueOrThrow({ where: { id: sessionId } })
    const content = 'Synthetic approval ' + randomUUID()
    const message = await prisma.message.create({ data: { threadId, agentId: f.agentId, role: 'assistant', content } })
    const deniedReader = randomUUID()
    t.diagnostic(JSON.stringify({ build: process.env.NESSIE_PERMISSION_BUILD, cases: [{
      entry: '18.02', transport: 'native-tool-service', principalMode: 'voice-session-owner',
      operation: 'conversation_history', stage: 'read', audience: 'voice-session', inventoryMatch: false,
      actor: f.userId, team: f.teamId, target: message.id, sessionId, taskScope: threadId,
      allow: 'unrestricted', deny: deniedReader,
    }] }))
    const run = (name: string, args: Record<string, unknown>, providerCallId: string) =>
      runVoiceToolCall(prisma, { name, args, providerCallId, session, context: {
        actorContext: actor, session, prisma, ledgerIdentity: null,
      } })
    await run('tool_catalog', { action: 'load', operationIds: ['conversation_history'] }, 'load')
    for (const allow of [true, false]) {
      if (!allow) await prisma.messageBasisScope.create({ data: {
        organizationId, messageId: message.id, scopeType: 'user', scopeId: deniedReader,
      } })
      const response = await app.inject({ method: 'GET', url: '/api/v1/messaging/threads/' + threadId + '/messages' })
      assert.equal(response.statusCode, 200, response.body)
      assert.equal(response.json().data.find((row: { id: string }) => row.id === message.id).content, allow ? content : '')
      await requireVoiceThreadReadAccess(prisma, actor, session)
      const answer = await run('conversation_history', { contains: content }, 'read')
      t.diagnostic(JSON.stringify({ arm: allow ? 'allow' : 'deny', target: message.id,
        principal: f.userId, sessionId, apiStatus: response.statusCode, apiBody: response.body, nativeTool: answer }))
      assert.equal(answer.replayed, !allow)
      assert.equal(answer.result.found, allow ? 1 : 0)
      assert.equal(JSON.stringify(answer.result).includes(content), allow)
      assert.equal(await prisma.voiceToolCall.count({ where: { voiceSessionId: sessionId } }), 2)
    }
  } finally {
    await app.close()
    await teardown(f)
  }
})

dbTest('a shared agent call starts with the cited reply and leaves one partial summary in that chat', async () => {
  const { createFileService, getStorage } = await import('@nessie/runtime')
  const { createLivePersonDisplayResolver } = await import('@nessie/team-admin')
  const { readVoiceCallRecord } = await import('@nessie/schemas')
  const { loadVoiceSeedTurns } = await import('../src/services/voice/voice-context.js')
  const { resolveVoiceAgentTarget } = await import('../src/services/voice/voice-agent-target.js')
  const { recordVoiceTranscriptBatch, finalizeInterruptedVoiceTranscript } =
    await import('../src/services/voice/voice-transcript-batches.js')
  const { rm } = await import('node:fs/promises')
  const localPath = '.voice-drop-' + randomUUID()
  const f = await seed('research-voice-drop', 'shared')
  const { prisma, threadId, agentId, organizationId, userId } = f
  try {
    const actorContext = actorContextFor(f)
    const session = await prisma.voiceSession.findUniqueOrThrow({ where: { id: f.sessionId } })
    const target = await resolveVoiceAgentTarget(prisma, { actorContext, agentId, threadId })
    assert.equal(target.thread.id, session.threadId)
    const question = await prisma.message.create({ data: { threadId, userId, role: 'user',
      content: 'What can we ship in April?', createdAt: new Date(Date.now() - 5000) } })
    const answer = await prisma.message.create({ data: { threadId, agentId, role: 'assistant',
      rootMessageId: question.id, content: 'Use [calendar bookings](https://example.test/book).',
      createdAt: new Date(Date.now() - 4000) } })
    await prisma.message.create({ data: { threadId, agentId, role: 'assistant', rootMessageId: question.id,
      content: 'Withheld detail', basisScopes: { create: { organizationId, scopeType: 'user', scopeId: randomUUID() } } } })
    const personDisplays = createLivePersonDisplayResolver()
    const history = () => loadVoiceSeedTurns(prisma, { threadId, organizationId, viewerUserId: userId,
      viewer: { actor: actorContext, personDisplays } })
    assert.deepEqual(await history(), [{ role: 'user', text: question.content }, { role: 'model', text: answer.content }])
    const fileService = createFileService({ prisma, maxUploadBytes: 500000,
      storage: getStorage({ provider: 'filesystem', localPath }) })
    const summary = 'We chose calendar bookings. Rescheduling is still open.'
    let calls = 0
    const deps = { prisma, fileService, personDisplays,
      sharedModelClient: { chat: async () => { calls++; return summary } },
      realtimeHub: null, buildChannelRealtimeScopes: () => [], messageMemoryCaptureConfig: null } as never
    const log = { warn: () => {}, error: () => {} }
    const first = await recordVoiceTranscriptBatch(deps, { actorContext, session, log, batchNumber: 1,
      lines: [{ speaker: 'user', startMs: 0, endMs: 2000, text: 'Yes, let’s use it. Start the project.' }] })
    const drop = () => finalizeInterruptedVoiceTranscript(deps, { actorContext, sessionId: session.id, log })
    const drops = await Promise.all([drop(), drop()])
    assert.equal(calls, 1)
    assert.equal(drops.filter(result => result.finalized).length, 1)
    assert(drops.every(result => result.messageId === first.messageId))
    assert.deepEqual(await drop(), { finalized: false, messageId: first.messageId })
    const saved = await prisma.message.findUniqueOrThrow({ where: { id: first.messageId! } })
    const attachments = await prisma.attachment.findMany({ where: { organizationId, removedAt: null } })
    assert.equal(attachments[0]?.messageId, saved.id)
    assert.equal(saved.threadId, question.threadId)
    assert.equal(saved.role, 'assistant')
    assert.equal(saved.userId, null)
    assert.equal(attachments.length, 1)
    const record = readVoiceCallRecord(saved.metadata)
    assert.equal(record?.partial, true)
    assert.equal(record?.transcriptAttachmentId, attachments[0]?.id)
    assert.ok(saved.content.includes(summary))
    await prisma.message.create({ data: { threadId, userId, role: 'user', content: 'What remains open?' } })
    assert.deepEqual((await history()).slice(-2), [
      { role: 'model', text: saved.content }, { role: 'user', text: 'What remains open?' },
    ])
    assert.equal(await prisma.run.count({ where: { threadId } }), 0)
    assert.equal(await prisma.approvalRequest.count({ where: { organizationId } }), 0)
  } finally {
    await teardown(f)
    await rm(localPath, { recursive: true, force: true })
  }
})

dbTest('voice history returns the newest twenty visible turns including replies in chronological order', async () => {
  const f = await seed('voice-reply-history', 'shared')
  const { prisma, threadId, agentId, organizationId } = f
  try {
    const session = await prisma.voiceSession.findUniqueOrThrow({ where: { id: f.sessionId } })
    const start = Date.now() - 90_000
    const turns = Array.from({ length: 24 }, (_, i) => ({ id: randomUUID(), threadId, agentId,
      role: 'assistant' as const, content: 'Turn ' + i, createdAt: new Date(start + i * 1000) }))
    await prisma.message.createMany({ data: turns.slice(0, -1) })
    await prisma.message.create({ data: { ...turns.at(-1)!, rootMessageId: turns[0]!.id } })
    await prisma.message.create({ data: { threadId, agentId, role: 'assistant', content: 'Private',
      rootMessageId: turns[0]!.id, basisScopes: { create: { organizationId, scopeType: 'user', scopeId: randomUUID() } } } })
    const hidden = Array.from({ length: 130 }, () => ({ id: randomUUID(), threadId,
      agentId, role: 'assistant' as const, content: 'More private detail' }))
    await prisma.message.createMany({ data: hidden })
    await prisma.messageBasisScope.createMany({ data: hidden.map(row => ({ messageId: row.id, organizationId,
      scopeType: 'user', scopeId: randomUUID() })) })
    const result = await runVoiceTool('conversation_history', {}, { actorContext: actorContextFor(f), session,
      prisma, ledgerIdentity: null })
    assert.deepEqual((result.messages as { text: string }[]).map(m => m.text), turns.slice(-20).map(m => m.content))
  } finally { await teardown(f) }
})

dbTest('a final batch supersedes a disconnect during compaction and preserves the last speech once', async () => {
  const { createFileService, getStorage } = await import('@nessie/runtime')
  const { createLivePersonDisplayResolver } = await import('@nessie/team-admin')
  const { readVoiceCallRecord } = await import('@nessie/schemas')
  const { recordVoiceTranscriptBatch, finalizeInterruptedVoiceTranscript } =
    await import('../src/services/voice/voice-transcript-batches.js')
  const { rm } = await import('node:fs/promises')
  const f = await seed('voice-last-batch', 'shared')
  const { prisma, threadId, organizationId } = f
  const localPath = '.voice-race-' + randomUUID()
  const actorContext = actorContextFor(f)
  const log = { warn: () => {}, error: () => {} }
  const barrier = Promise.withResolvers<void>()
  const entered = Promise.withResolvers<void>()
  let calls = 0
  try {
    const session = await prisma.voiceSession.findUniqueOrThrow({ where: { id: f.sessionId } })
    const fileService = createFileService({ prisma, maxUploadBytes: 500000,
      storage: getStorage({ provider: 'filesystem', localPath }) })
    const deps = { prisma, fileService, personDisplays: createLivePersonDisplayResolver(),
      sharedModelClient: { chat: async () => {
        calls++
        entered.resolve()
        if (calls === 1) await barrier.promise
        return 'Stale summary'
      } }, realtimeHub: null, buildChannelRealtimeScopes: () => [], messageMemoryCaptureConfig: null } as never
    const first = await recordVoiceTranscriptBatch(deps, { actorContext, session, log, batchNumber: 2,
      lines: [{ speaker: 'user', text: 'First', startMs: 0, endMs: 100 }] })
    const drop = finalizeInterruptedVoiceTranscript(deps, { actorContext, sessionId: session.id, log })
    await Promise.race([entered.promise, drop.then(() => { throw Error('No compaction') })])
    const last = await recordVoiceTranscriptBatch(deps, { actorContext, session, log, batchNumber: 1, final: true,
      lines: [{ speaker: 'user', text: 'Keep the last speech', startMs: 110, endMs: 200 }] })
    const remove = fileService.delete.bind(fileService)
    let warned = false
    log.warn = () => { warned = true }
    fileService.delete = async (...args) => {
      await remove(...args)
      throw new Error('simulated lost removal acknowledgement')
    }
    barrier.resolve()
    assert.equal((await drop).finalized, false)
    assert(warned)
    assert.equal(calls, 1)
    assert.equal(last.complete, true)
    assert.equal(last.messageId, first.messageId)
    const messages = await prisma.message.findMany({ where: { threadId, role: 'assistant' } })
    assert.equal(messages.length, 1)
    assert.equal(readVoiceCallRecord(messages[0]!.metadata)?.partial, false)
    assert.match(messages[0]!.content, /Keep the last speech/)
    const attachments = await prisma.attachment.findMany({ where: { organizationId, removedAt: null } })
    assert.equal(attachments.length, 1)
    assert.equal(attachments[0]?.messageId, last.messageId)
    const file = await fileService.openStream(attachments[0]!.id, organizationId)
    assert(file)
    const { text } = await import('node:stream/consumers')
    assert.match(await text(file.stream), /Keep the last speech/)
  } finally {
    barrier.resolve()
    await teardown(f)
    await rm(localPath, { recursive: true, force: true })
  }
})

for (const [mode, name] of [
  ['mixed', 'a final owner replaces a legacy disconnect committed between claim and publication'],
  ['mixed-crash', 'a sweep restores an expired final claim over a legacy completed partial record'],
  ['published', 'a failed retry cannot release a published disconnect or discard its attachment'],
  ['upgrade', 'final speech replaces a legacy completed disconnect during a rolling upgrade'],
  ['commit', 'lost publication acknowledgement preserves the committed transcript download on retry'],
  ['late', 'a late final batch replaces a committed disconnect on the same message'],
  ['progress', 'a late non-final batch keeps the disconnected transcript open for final speech'],
  ['recovery', 'two sweepers recover an expired final claim without an online caller'],
  ['legacy', 'an expired pre-upgrade claim recovers from the original voice room'],
] as const) {
  dbTest(name, async () => {
    const { createFileService, getStorage, createUoaHumanAdmission } = await import('@nessie/runtime')
    const { createLivePersonDisplayResolver } = await import('@nessie/team-admin')
    const { readVoiceCallRecord } = await import('@nessie/schemas')
    const { claimTranscript } = await import('../src/services/voice/voice-transcript-claim.js')
    const { sweepVoiceTranscripts } = await import('../src/services/voice/voice-transcript-recovery.js')
    const { recordVoiceTranscriptBatch, finalizeInterruptedVoiceTranscript, saveSnapshot } =
      await import('../src/services/voice/voice-transcript-batches.js')
    const { rm } = await import('node:fs/promises')
    const f = await seed('voice-restart', 'shared')
    const { prisma, threadId, organizationId, teamId } = f
    const localPath = '.voice-late-' + randomUUID()
    const actorContext = actorContextFor(f)
    const log = { warn: () => {}, error: () => {} }
    try {
      const session = await prisma.voiceSession.findUniqueOrThrow({ where: { id: f.sessionId } })
      const fileService = createFileService({ prisma, maxUploadBytes: 500000,
        storage: getStorage({ provider: 'filesystem', localPath }) })
      const deps = { prisma, fileService, personDisplays: createLivePersonDisplayResolver(),
        humanAuthority: createUoaHumanAdmission(prisma), sharedModelClient: null,
        realtimeHub: null, buildChannelRealtimeScopes: () => [], messageMemoryCaptureConfig: null } as never
      const first = await recordVoiceTranscriptBatch(deps, { actorContext, session, log, batchNumber: 1,
        lines: [{ speaker: 'user', text: 'First', startMs: 0, endMs: 100 }] })
      const batch = { batchNumber: 2, final: true, durationMs: 3000, endedFor: 'credits_exhausted' as const,
        lines: [{ speaker: 'assistant' as const, text: 'Last answer', startMs: 110, endMs: 200 }] }
      if (mode === 'published') {
        const snapshot = await claimTranscript(prisma, session.id, teamId)
        assert(snapshot.claim)
        await saveSnapshot(deps, snapshot, { actorContext, log })
        const read = async () => (await prisma.voiceSession.findUniqueOrThrow({
          where: { id: session.id },
        })).transcriptClaim
        const published = await read()
        assert.equal((published as { published: boolean }).published, true)
        const broken = { prisma, fileService: { store: async () => { throw new Error('upload unavailable') } },
          personDisplays: createLivePersonDisplayResolver() }
        await assert.rejects(saveSnapshot(broken as never, snapshot, { actorContext, log }), /upload unavailable/)
        assert.deepEqual(await read(), published)
        return
      } else if (mode === 'mixed' || mode === 'mixed-crash') {
        // Base snapshots its partial speech before the final batch is accepted.
        const stale = await prisma.message.findUniqueOrThrow({ where: { id: first.messageId! } })
        const pending = await claimTranscript(prisma, session.id, teamId, batch)
        assert(pending.claim)
        await prisma.$transaction(async tx => {
          await tx.$queryRaw`SELECT id FROM voice_sessions WHERE id = ${session.id}::uuid FOR UPDATE`
          await tx.message.update({ where: { id: stale.id }, data: {
            content: stale.content, metadata: stale.metadata as object,
          } })
          await tx.voiceSession.update({ where: { id: session.id }, data: {
            transcriptComplete: true, status: 'ended', endedAt: new Date(),
          } })
        })
        if (mode === 'mixed') {
          const duplicate = await recordVoiceTranscriptBatch(deps, { actorContext, session, log, ...batch })
          assert.equal(duplicate.complete, false)
          assert((await saveSnapshot(deps, pending, { actorContext, log })).complete)
        } else {
          await prisma.voiceSession.update({ where: { id: session.id },
            data: { transcriptClaim: { ...pending.claim, expires: 0 } } })
          await Promise.all([sweepVoiceTranscripts(deps, log), sweepVoiceTranscripts(deps, log)])
        }
        // Inspect before a duplicate POST could itself repair the lost generation.
        const published = await prisma.message.findUniqueOrThrow({ where: { id: stale.id } })
        assert.match(published.content, /Last answer/)
        assert.equal(readVoiceCallRecord(published.metadata)?.partial, false)
        assert((await recordVoiceTranscriptBatch(deps, { actorContext, session, log, ...batch })).complete)
      } else if (mode === 'recovery' || mode === 'legacy') {
        const pending = await claimTranscript(prisma, session.id, teamId, batch)
        assert(pending.claim)
        const { id, generation, final } = pending.claim
        const stored = mode === 'legacy' ? { id, generation, final } : pending.claim
        await prisma.voiceSession.update({ where: { id: session.id },
          data: { transcriptClaim: { ...stored, expires: 0 } } })
        await Promise.all([sweepVoiceTranscripts(deps, log), sweepVoiceTranscripts(deps, log)])
        await sweepVoiceTranscripts(deps, log)
      } else {
        assert((await finalizeInterruptedVoiceTranscript(deps, { actorContext, sessionId: session.id, log })).finalized)
        if (mode === 'upgrade') {
          const { Prisma } = await import('@prisma/client')
          await prisma.voiceSession.update({ where: { id: session.id },
            data: { transcriptComplete: true, transcriptClaim: Prisma.DbNull } })
        }
        let lostAck = false
        if (mode === 'commit') {
          let txCount = 0
          Object.assign(deps, { prisma: new Proxy(prisma, {
            get(target, key) {
              if (key !== '$transaction') return Reflect.get(target, key)
              return async (fn: Parameters<typeof target.$transaction>[0]) => {
                const result = await target.$transaction(fn)
                if (++txCount === 2) {
                  lostAck = true
                  throw new Error('COMMIT response lost')
                }
                return result
              }
            },
          }) })
        }
        if (mode === 'progress') {
          const progress = await recordVoiceTranscriptBatch(deps, { actorContext, session, log, batchNumber: 2,
            lines: [{ speaker: 'user', text: 'One more thing', startMs: 101, endMs: 109 }] })
          assert.equal(progress.complete, false)
          assert.equal(progress.messageId, first.messageId)
          batch.batchNumber++
        }
        for (let i = 0; i < 2; i++) {
          const ack = await recordVoiceTranscriptBatch(deps, { actorContext, session, log, ...batch })
          assert.equal(ack.messageId, first.messageId)
          assert.equal(ack.complete, true)
        }
        if (mode === 'commit') assert(lostAck)
      }
      const messages = await prisma.message.findMany({ where: { threadId, role: 'assistant' } })
      assert.deepEqual(messages.map(row => row.id), [first.messageId])
      const record = readVoiceCallRecord(messages[0]!.metadata)
      assert.equal(record?.partial, false)
      if (mode !== 'legacy') {
        assert.equal(record?.endedFor, 'credits_exhausted')
        assert.equal((messages[0]!.metadata as { voiceCall: { durationMs: number } }).voiceCall.durationMs, 3000)
      }
      assert.match(messages[0]!.content, /Last answer/)
      const attachments = await prisma.attachment.findMany({ where: { organizationId, removedAt: null } })
      assert.deepEqual(attachments.map(a => [a.id, a.messageId]), [[record?.transcriptAttachmentId, first.messageId]])
      const file = await fileService.openStream(attachments[0]!.id, organizationId)
      assert(file)
      const { text } = await import('node:stream/consumers')
      assert.match(await text(file.stream), /Last answer/)
    } finally {
      await teardown(f)
      await rm(localPath, { recursive: true, force: true })
    }
  })
}
