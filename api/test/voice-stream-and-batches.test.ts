import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'

import Fastify from 'fastify'
import websocket from '@fastify/websocket'

import { readVoiceCallRecord, type AuthorizedActionContext } from '@nessie/schemas'

import { registerVoiceStreamRoute } from '../src/routes/voice-stream.js'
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
  uoaTeamId: actorContext.tenant.teamId,
  userId: actorContext.actor.actorId,
  agentId: '00000000-0000-4000-8000-000000000222',
  channelId: '00000000-0000-4000-8000-000000000333',
  threadId: '00000000-0000-4000-8000-000000000444',
  installationId: '00000000-0000-4000-8000-000000000555',
  model: 'gpt-live-1.1',
  ledgerSessionId: 'ledger-live-1',
  ledgerSessionGenerations: ['ledger-live-1'],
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

test('handleVoiceDelegation replays completed delegation result by delegationId without duplicate runs', async () => {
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
      signal: new AbortController().signal,
      log: { warn: () => undefined, error: () => undefined },
      onStatus: () => undefined,
      onChatUpdated: () => undefined,
      onResult: (content) => results.push(content),
    },
  )

  assert.equal(createdMessages, 0)
  assert.deepEqual(results, ['I found the invoice report in your workspace.'])
})

test('GET /api/voice/sessions/:id/stream enforces RAW_AUDIO_FORBIDDEN on binary and audio JSON frames', async () => {
  const app = Fastify()
  await app.register(websocket)
  app.addHook('onRequest', async (request) => {
    request.actorContext = actorContext
  })
  registerVoiceStreamRoute(
    app,
    {
      prisma: {
        voiceSession: {
          findFirst: async () => sessionRow,
        },
      },
      ledgerIdentity: null,
      personDisplays: null,
      fileService: null,
      sharedModelClient: null,
      realtimeHub: null,
      buildChannelRealtimeScopes: () => [],
      messageMemoryCaptureConfig: null,
    } as never,
    {} as never,
  )

  const address = await app.listen({ port: 0, host: '127.0.0.1' })
  const wsUrl = address.replace(/^http/, 'ws') + `/api/voice/sessions/${sessionRow.id}/stream`

  const received: Array<Record<string, unknown>> = []
  await new Promise<void>((resolve, reject) => {
    const ws = new WebSocket(wsUrl)
    ws.binaryType = 'arraybuffer'
    ws.addEventListener('message', (event) => {
      received.push(JSON.parse(String(event.data)) as Record<string, unknown>)
      if (received.length === 1) {
        ws.send(JSON.stringify({ type: 'transcript.batch', batchNumber: 1, audioBase64: 'AAAA' }))
        ws.send(new Uint8Array([1, 2, 3, 4]))
      } else if (received.length >= 3) {
        ws.close()
        resolve()
      }
    })
    ws.addEventListener('error', () => reject(new Error('WebSocket error')))
  })

  await app.close()

  assert.equal(received[0]?.['type'], 'ready')
  assert.equal(received[1]?.['code'], 'RAW_AUDIO_FORBIDDEN')
  assert.equal(received[2]?.['code'], 'RAW_AUDIO_FORBIDDEN')
})
