import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import test from 'node:test'

import Fastify from 'fastify'
import websocket from '@fastify/websocket'

import { readVoiceCallRecord, type AuthorizedActionContext } from '@nessie/schemas'

import { registerVoiceStreamRoute } from '../src/routes/voice-stream.js'
import { resolveVoiceUsageGeneration } from '../src/services/voice/voice-session-access.js'
import { handleVoiceDelegation } from '../src/services/voice/voice-delegation.js'
import {
  finalizeInterruptedVoiceTranscript,
  mergeBatchFragmentsToLines,
  recordVoiceTranscriptBatch,
} from '../src/services/voice/voice-transcript-batches.js'

const actorContext: AuthorizedActionContext = {
  actionContext: {
    requestId: 'request-stream-test',
    uoaIdentity: {
      organizationId: 'uoa-org',
      subject: 'uoa-sub',
      teamId: 'uoa-team',
      tokenVersion: 5,
    },
  },
  actor: { actorId: '00000000-0000-4000-8000-000000000001', actorType: 'user' },
  tenant: {
    organizationId: '00000000-0000-4000-8000-000000000002',
    projectId: '00000000-0000-4000-8000-000000000003',
    teamId: '00000000-0000-4000-8000-000000000004',
  },
}

const sessionRow = {
  id: '00000000-0000-4000-8000-000000000111',
  organizationId: actorContext.tenant.organizationId,
  uoaTeamId: actorContext.actionContext.uoaIdentity!.teamId,
  userId: actorContext.actor.actorId,
  agentId: '00000000-0000-4000-8000-000000000222',
  channelId: '00000000-0000-4000-8000-000000000333',
  threadId: '00000000-0000-4000-8000-000000000444',
  installationId: '00000000-0000-4000-8000-000000000555',
  model: 'gpt-live-1.1',
  ledgerSessionId: 'ledger-live-1',
  ledgerSessionIds: ['ledger-live-1'],
  credentialExpiresAt: new Date(Date.now() + 600_000),
  status: 'active',
  startedAt: new Date(Date.now() - 10_000),
  endedAt: null,
  rotationCount: 0,
  lastUsageSequence: 0,
  usageComplete: false,
  lastTranscriptBatch: 0,
  transcriptComplete: false,
  transcriptMessageId: null,
  toolCallCount: 0,
  selectedToolIds: [],
  catalogRevision: 0,
  catalogSequence: 0,
}

test('mergeBatchFragmentsToLines orders chronologically and merges adjacent turns by same speaker', () => {
  const merged = mergeBatchFragmentsToLines([
    {
      lines: [
        { speaker: 'user', text: 'Check the Q4', startMs: 100, endMs: 200 },
        { speaker: 'user', text: 'pipeline report.', startMs: 250, endMs: 400 },
      ],
    },
    {
      lines: [{ speaker: 'assistant', text: 'Sure — opening it now.', startMs: 600, endMs: 900 }],
    },
  ])

  assert.equal(merged.maxEndMs, 900)
  assert.deepEqual(merged.lines, [
    { speaker: 'user', text: 'Check the Q4 pipeline report.', atMs: 100 },
    { speaker: 'assistant', text: 'Sure — opening it now.', atMs: 600 },
  ])
})

test('recordVoiceTranscriptBatch persists numbered partial updates and finalizes partial drops on hangup', async () => {
  const batches = new Map<number, unknown>()
  const messages = new Map<string, { id: string; content: string; metadata: Record<string, unknown> }>()
  const uploads: Array<{ filename: string; content: string }> = []
  let session = { ...sessionRow }

  const prisma = {
    thread: {
      findFirst: async () => ({
        id: session.threadId,
        channelId: session.channelId,
        channel: {
          id: session.channelId,
          organizationId: session.organizationId,
          projectId: null,
          type: 'dm',
          visibility: 'private',
          systemChannelType: null,
          dashboardId: null,
          agentMailbox: null,
        },
        emailConversation: null,
      }),
    },
    channel: {
      findFirst: async () => ({
        id: session.channelId,
        organizationId: session.organizationId,
        teamId: actorContext.tenant.teamId,
        type: 'dm',
        visibility: 'private',
        adminOnlyPosting: false,
        systemChannelType: null,
        archivedAt: null,
        deletedAt: null,
        uoaTeamId: session.uoaTeamId,
        team: { externalTeamId: 'uoa-team' },
        organization: { externalOrgId: 'uoa-org' },
      }),
    },
    agentTicketWork: { findFirst: async () => null },
    channelMember: { findFirst: async () => ({ id: 'mem-1' }) },
    agent: { findUnique: async () => ({ id: session.agentId, name: 'Ada', agentKind: 'shared' }) },
    message: {
      findFirst: async () => ({ id: session.threadId }),
      create: async (args: { data: { content: string; metadata: Record<string, unknown> } }) => {
        const id = '00000000-0000-4000-8000-000000000999'
        messages.set(id, { id, content: args.data.content, metadata: args.data.metadata })
        return { id }
      },
      update: async (args: { where: { id: string }; data: { content: string; metadata: Record<string, unknown> } }) => {
        const row = { id: args.where.id, content: args.data.content, metadata: args.data.metadata }
        messages.set(row.id, row)
        return row
      },
    },
    voiceSession: {
      findUnique: async () => session,
      findUniqueOrThrow: async () => session,
      update: async (args: { data: Partial<typeof session> }) => {
        session = { ...session, ...args.data }
        return session
      },
      updateMany: async (args: { data: Partial<typeof session> }) => {
        session = { ...session, ...args.data }
        return { count: 1 }
      },
    },
    voiceTranscriptBatch: {
      upsert: async (args: { create: { batchNumber: number; lines: unknown } }) => {
        if (!batches.has(args.create.batchNumber)) batches.set(args.create.batchNumber, args.create.lines)
        return args.create
      },
      findMany: async () =>
        [...batches.entries()]
          .sort((a, b) => a[0] - b[0])
          .map(([, lines]) => ({ lines })),
    },
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
      fn({
        $queryRaw: async () => [{ id: session.id }],
        message: prisma.message,
        voiceSession: {
          findUniqueOrThrow: async () => session,
          update: async (args: { data: Partial<typeof session> }) => {
            session = { ...session, ...args.data }
            return session
          },
        },
        voiceTranscriptBatch: {
          count: async () => batches.size,
          upsert: async (args: { create: { batchNumber: number; lines: unknown } }) => {
            if (!batches.has(args.create.batchNumber)) batches.set(args.create.batchNumber, args.create.lines)
            return args.create
          },
          findMany: async () =>
            [...batches.entries()]
              .sort((a, b) => a[0] - b[0])
              .map(([, lines]) => ({ lines })),
        },
        attachment: {
          create: async () => ({ id: '00000000-0000-4000-8000-000000000888' }),
          update: async () => ({ id: '00000000-0000-4000-8000-000000000777' }),
        },
      }),
  }

  const fileService = {
    store: async (input: { filename: string; body: AsyncIterable<Buffer> }) => {
      const chunks: Buffer[] = []
      for await (const chunk of input.body) chunks.push(chunk)
      uploads.push({ filename: input.filename, content: Buffer.concat(chunks).toString('utf8') })
      return {
        attachment: { id: '00000000-0000-4000-8000-000000000777' },
        storageKey: 'transcript-key',
      }
    },
    delete: async () => undefined,
  }

  const log = { warn: () => undefined, error: () => undefined }
  const first = await recordVoiceTranscriptBatch(
    {
      prisma: prisma as never,
      fileService: fileService as never,
      personDisplays: {
        resolve: async () => [{ userId: actorContext.actor.actorId, displayName: 'Ondrej' }],
      } as never,
      sharedModelClient: null,
      realtimeHub: null,
      buildChannelRealtimeScopes: () => [],
      messageMemoryCaptureConfig: null,
    } as never,
    {
      actorContext,
      session: session as never,
      batchNumber: 1,
      lines: [{ speaker: 'user', text: 'Email Acme Corp.', startMs: 100, endMs: 400 }],
      final: false,
      log,
    },
  )

  assert.equal(first.batchNumber, 1)
  assert.equal(first.complete, false)
  assert.equal(first.partial, true)
  const midMsg = messages.get(first.messageId!)!
  assert.equal(readVoiceCallRecord(midMsg.metadata)?.partial, true)

  const interrupted = await finalizeInterruptedVoiceTranscript(
    {
      prisma: prisma as never,
      fileService: fileService as never,
      personDisplays: {
        resolve: async () => [{ userId: actorContext.actor.actorId, displayName: 'Ondrej' }],
      } as never,
      sharedModelClient: null,
      realtimeHub: null,
      buildChannelRealtimeScopes: () => [],
      messageMemoryCaptureConfig: null,
    } as never,
    { actorContext, sessionId: session.id, log },
  )

  assert.equal(interrupted.finalized, true)
  assert.equal(uploads.length, 1)
  assert.match(uploads[0]!.filename, /-partial\.md$/)
  assert.equal(readVoiceCallRecord(messages.get(first.messageId!)!.metadata)?.partial, true)
})

test('legacy delegation retries keep the original claim and withhold cached reply text', async () => {
  const args = { delegationId: 'del-1' }
  const argsHash = createHash('sha256').update(JSON.stringify(args)).digest('hex')
  let createdMessages = 0
  const results: string[] = []

  const prisma = {
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
      fn({
        $queryRaw: async () => [{ id: sessionRow.id }],
        voiceToolCall: {
          findUnique: async () => ({
            argumentsHash: argsHash,
            toolName: 'gpt_live_delegation',
            result: { status: 'completed', content: 'I found the invoice report in your workspace.' },
          }),
        },
      }),
    message: {
      create: async () => {
        createdMessages += 1
        return { id: 'msg-should-not-happen' }
      },
    },
  }

  await handleVoiceDelegation(
    { prisma: prisma as never } as never,
    {
      actorContext,
      session: sessionRow as never,
      delegationId: 'del-1',
      currentActor: async () => actorContext,
      signal: new AbortController().signal,
      log: { warn: () => undefined, error: () => undefined },
      onStatus: () => undefined,
      onChatUpdated: () => undefined,
      onResult: (content) => results.push(content),
    },
  )

  assert.equal(createdMessages, 0)
  assert.deepEqual(results, ['Check the conversation for the latest update.'])
})

const openStream = async (options: {
  readSession: () => typeof sessionRow
  teamId?: string
  admitted?: () => boolean
}) => {
  const app = Fastify()
  await app.register(websocket)
  app.addHook('onRequest', async (request) => {
    request.actorContext = { ...actorContext, tenant: {
      ...actorContext.tenant, teamId: options.teamId ?? actorContext.tenant.teamId!,
    } }
  })
  registerVoiceStreamRoute(app, {
    authenticateRequest: async () => options.admitted?.() === false ? null : { actorContext },
    prisma: {
      voiceSession: { findFirst: options.readSession, findUnique: async () => null },
      thread: { findFirst: async () => ({
        id: sessionRow.threadId, channelId: sessionRow.channelId, channel: { id: sessionRow.channelId },
      }) },
      channel: { findFirst: async ({ where }: { where: { teamId: string } }) =>
        where.teamId === actorContext.tenant.teamId ? { id: sessionRow.channelId } : null },
    },
  } as never, {})
  const address = await app.listen({ port: 0, host: '127.0.0.1' })
  const socket = new WebSocket(address.replace(/^http/, 'ws') + `/api/v1/messaging/voice/sessions/${sessionRow.id}/stream`)
  const next = async () => {
    const [event] = await once(socket, 'message') as [MessageEvent]
    return JSON.parse(String(event.data)) as Record<string, unknown>
  }
  const send = (data: string | Uint8Array<ArrayBuffer>) => {
    const reply = next()
    socket.send(data)
    return reply
  }
  return { app, socket, next, send }
}

test('call control rejects binary and raw audio JSON frames', { timeout: 5000 }, async (t) => {
  const stream = await openStream({ readSession: () => ({ ...sessionRow, model: 'gemini-live' }) })
  t.after(() => { stream.socket.close(); return stream.app.close() })
  assert.equal((await stream.next())['type'], 'ready')
  const json = await stream.send(JSON.stringify({ type: 'transcript.batch', batchNumber: 1, audioBase64: 'AAAA' }))
  assert.equal(json['code'], 'RAW_AUDIO_FORBIDDEN')
  assert.equal((await stream.send(new Uint8Array([1, 2, 3, 4])))['code'], 'RAW_AUDIO_FORBIDDEN')
})

test('opening call control from a different selected team is refused', { timeout: 5000 }, async (t) => {
  const stream = await openStream({ readSession: () => sessionRow, teamId: actorContext.tenant.projectId! })
  t.after(() => stream.app.close())
  const [event] = await once(stream.socket, 'close') as [CloseEvent]
  assert.equal(event.code, 4004)
})

test('open call control checks current generations, call status and public errors', { timeout: 5000 }, async (t) => {
  let current = { ...sessionRow, model: 'gemini-live' }
  let failRead = false
  const stream = await openStream({ readSession: () => {
    if (failRead) throw new Error('private database detail')
    return current
  } })
  t.after(() => { stream.socket.close(); return stream.app.close() })
  assert.equal((await stream.next())['type'], 'ready')
  assert.equal((await stream.send(JSON.stringify({ type: 'ping' })))['type'], 'pong')
  const report = { type: 'usage.report', sequence: 1 }
  const foreign = await stream.send(JSON.stringify({ ...report, ledgerSessionId: 'other-call' }))
  assert.equal(foreign['code'], 'VOICE_LEDGER_SESSION_NOT_FOUND')
  current = { ...current, ledgerSessionId: 'new', ledgerSessionIds: [...current.ledgerSessionIds, 'new'] }
  assert.equal((await stream.send(JSON.stringify(report)))['code'], 'VOICE_USAGE_GENERATION_REQUIRED')
  current = { ...current, status: 'ended' }
  const handoff = JSON.stringify({ type: 'tool.request', name: 'pa_send', providerCallId: 'handoff', args: {} })
  assert.equal((await stream.send(handoff))['code'], 'VOICE_SESSION_ENDED')
  failRead = true
  assert.deepEqual(await stream.send(handoff), {
    type: 'error', code: 'VOICE_STREAM_ACTION_FAILED', message: 'Call action failed.',
  })
})

test('usage accepts a sole legacy credential and either explicitly named generation after rotation', () => {
  const legacy = { ledgerSessionIds: [], ledgerSessionId: 'first' }
  assert.equal(resolveVoiceUsageGeneration(legacy, undefined), 'first')
  const rotated = { ledgerSessionIds: ['first', 'next'], ledgerSessionId: 'next' }
  for (const generation of rotated.ledgerSessionIds) {
    assert.equal(resolveVoiceUsageGeneration(rotated, generation), generation)
  }
})

test('revoked sessions lose access on an already-open control socket', { timeout: 5000 }, async (t) => {
  let admitted = true
  const stream = await openStream({
    readSession: () => ({ ...sessionRow, model: 'gemini-live' }), admitted: () => admitted,
  })
  t.after(() => stream.app.close())
  assert.equal((await stream.next())['type'], 'ready')
  admitted = false
  const closed = once(stream.socket, 'close')
  stream.socket.send(JSON.stringify({ type: 'delegation.request', delegationId: 'hand-off' }))
  const [event] = await closed as [CloseEvent]
  assert.equal(event.code, 4001)
})
