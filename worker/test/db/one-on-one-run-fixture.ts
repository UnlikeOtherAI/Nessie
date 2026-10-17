import { randomUUID } from 'node:crypto'
import { createServer, request as httpRequest } from 'node:http'

import { Prisma, type PrismaClient } from '@prisma/client'
import {
  PERSON_MESSAGE_AUTHORSHIP,
  RunCompletionFollowupJobPayloadSchema,
  RunExecuteJobPayloadSchema,
  type AuthorizedActionContext,
  type RunExecuteJobPayload,
} from '@nessie/schemas'

// A person's own conversation with one agent, driven end to end through the
// real run executor with inference pointed at the mock provider. Every main
// inference request (the ones offered tools) is recorded, and `beforeMain` runs
// before one is forwarded — while the run waits on its model, which is where a
// suite sends a message "while the agent works". Shared by the steering and
// pause suites; not a test file itself (`test:db` globs `*.test.ts`).
//
// The mock provider base URL must be set before each pipeline is constructed;
// worker modules may stay cached because routing config is passed per instance.

process.env['NESSIE_MODEL_PROVIDER'] ??= 'openai'
process.env['NESSIE_MODEL_API_KEY'] ??= 'mock-token'
process.env['OPENAI_API_KEY'] ??= 'mock-token'
process.env['NESSIE_DB_URL'] ??= process.env['DATABASE_URL'] ?? ''

/** What a utility call answers: the note a pause's checkpoint is written with. */
export const CHECKPOINT_NOTE = 'Matched 14 of 61 receipts to draft bills; the Makita drill is still unmatched.'

export type ScriptedTurn = {
  latencyMs?: number
  text: string
  toolCalls?: Array<{ arguments: Record<string, unknown>; toolCallId: string; toolName: string }>
}

/** A harmless call the loop dispatches and records: it gives a run a boundary. */
export const catalogTurn = (text: string, callId: string, args: Record<string, unknown> = {}): ScriptedTurn => ({
  text,
  toolCalls: [{ arguments: { action: 'list', ...args }, toolCallId: callId, toolName: 'tool_catalog' }],
})

const offersTools = (body: string): boolean => {
  try {
    const parsed = JSON.parse(body) as { tools?: unknown[] }
    return Array.isArray(parsed.tools) && parsed.tools.length > 0
  } catch {
    return false
  }
}

const startProxy = async (
  target: string,
  onRequest: (body: string) => void,
  onMain: (body: string) => Promise<void>,
) => {
  const upstream = new URL(target)
  const server = createServer((incoming, outgoing) => {
    const chunks: Buffer[] = []
    incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
    incoming.on('end', () => {
      const body = Buffer.concat(chunks)
      const text = body.toString('utf8')
      const forward = (): void => {
        // A run that gave up on a held request (Stop or Pause) is not answered.
        if (incoming.socket.destroyed) return
        const proxied = httpRequest({
          headers: incoming.headers,
          host: upstream.hostname,
          method: incoming.method,
          path: incoming.url,
          port: upstream.port,
        }, (answer) => {
          outgoing.writeHead(answer.statusCode ?? 500, answer.headers)
          answer.pipe(outgoing)
        })
        proxied.end(body)
      }
      if ((incoming.url ?? '').includes('/chat/completions')) onRequest(text)
      const main = (incoming.url ?? '').includes('/chat/completions') && offersTools(text)
      ;(main ? onMain(text) : Promise.resolve()).then(forward, (error: unknown) => {
        outgoing.writeHead(500)
        outgoing.end(String(error))
      })
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const address = server.address()
  return { server, url: `http://127.0.0.1:${typeof address === 'object' && address ? address.port : 0}` }
}

export type OneOnOneRoom = {
  agentId: string
  channelId: string
  organizationId: string
  /** Everyone in the room; the first is the person the agent works for. */
  people: string[]
  projectId: string
  teamId: string
  threadId: string
}

type Cleanable = { after: (fn: () => Promise<void>) => void }

const seedRoom = async (prisma: PrismaClient, t: Cleanable, memberCount: number): Promise<OneOnOneRoom> => {
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `one-on-one-${suffix}` } })
  const personIds: string[] = []
  t.after(async () => {
    // A completion follow-up and a drained follow-up carry the run's job under
    // `source` or at the top level.
    await prisma.$executeRaw(Prisma.sql`
      DELETE FROM queue_jobs
      WHERE payload->>'organizationId' = ${organization.id}
         OR payload->'actorContext'->'tenant'->>'organizationId' = ${organization.id}
         OR payload->'source'->'actorContext'->'tenant'->>'organizationId' = ${organization.id}`)
    await prisma.tokenLedgerEvent.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: personIds } } })
  })
  const people = Array.from({ length: memberCount }, (_, index) => ({
    id: randomUUID(), displayName: `Person ${index}`, email: `one-on-one-${index}-${suffix}@example.test`,
  }))
  personIds.push(...people.map((person) => person.id))
  await prisma.user.createMany({ data: people })
  await prisma.organizationMember.createMany({
    data: people.map((person) => ({ organizationId: organization.id, role: 'member', userId: person.id })),
  })
  await prisma.organizationPrincipal.createMany({
    data: people.map((person) => ({ organizationId: organization.id, uoaSub: null, userId: person.id })),
  })
  const project = await prisma.project.create({ data: { name: `Books ${suffix}`, organizationId: organization.id } })
  await prisma.projectMember.createMany({
    data: people.map((person) => ({ projectId: project.id, userId: person.id })),
  })
  const team = await prisma.team.create({ data: { name: `Finance ${suffix}`, projectId: project.id } })
  await prisma.teamMember.createMany({ data: people.map((person) => ({ teamId: team.id, userId: person.id })) })
  const channel = await prisma.channel.create({
    data: {
      label: 'cfo',
      organizationId: organization.id,
      projectId: project.id,
      slug: `cfo-${suffix}`,
      teamId: team.id,
      type: 'dm',
      visibility: 'private',
    },
  })
  await prisma.channelMember.createMany({
    data: people.map((person) => ({ channelId: channel.id, userId: person.id })),
  })
  const agent = await prisma.agent.create({
    data: {
      model: 'mock-model',
      name: 'CFO',
      organizationId: organization.id,
      ownerUserId: people[0]!.id,
      projectId: project.id,
      provider: 'openai',
      systemPrompt: 'You keep the books. Keep answers short.',
      teamId: team.id,
    },
  })
  await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  return {
    agentId: agent.id,
    channelId: channel.id,
    organizationId: organization.id,
    people: people.map((person) => person.id),
    projectId: project.id,
    teamId: team.id,
    threadId: thread.id,
  }
}

/** The context a person's own composer send carries, before a run's ids join it. */
export const personContext = (room: OneOnOneRoom, userId: string): AuthorizedActionContext => ({
  actor: { actorId: userId, actorType: 'user', roles: ['member'] },
  actionContext: {
    agentId: room.agentId,
    channelId: room.channelId,
    correlationId: randomUUID(),
    effectiveUserId: userId,
    requestId: randomUUID(),
    teamId: room.teamId,
    threadId: room.threadId,
  },
  tenant: {
    channelId: room.channelId,
    organizationId: room.organizationId,
    projectId: room.projectId,
    teamId: room.teamId,
  },
} as AuthorizedActionContext)

export const startOneOnOneHarness = async () => {
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  let turns: ScriptedTurn[] = [{ text: 'Nothing to say.' }]
  const scenarioOf = () => parseScenario({
    defaults: { latencyMs: 0, model: 'mock-model' },
    name: 'one-on-one-run',
    turns: turns.map((turn) => ({
      latencyMs: turn.latencyMs ?? 0,
      text: turn.text,
      ...(turn.toolCalls ? { toolCalls: turn.toolCalls } : {}),
      usage: { inputTokens: 60, outputTokens: 12 },
    })),
  })
  const mock = await createMockLlmServer({
    mainScenarioResolver: scenarioOf,
    scenario: scenarioOf(),
    utilityResponder: () => CHECKPOINT_NOTE,
  })
  let proxy: Awaited<ReturnType<typeof startProxy>> | null = null
  let pipeline: import('../../test-harness/pipeline.js').MockPipeline | null = null
  let closePromise: Promise<void> | null = null
  let closed = false
  const closeResources = async (): Promise<void> => {
    let failed = false
    let failure: unknown
    for (const cleanup of [
      ...(pipeline ? [() => pipeline!.stop()] : []),
      ...(proxy ? [() => new Promise<void>((resolve) => proxy!.server.close(() => resolve()))] : []),
      () => mock.close(),
    ]) {
      try { await cleanup() } catch (error) {
        if (!failed) { failed = true; failure = error }
      }
    }
    closed = true
    if (failed) throw failure
  }
  const requests: string[] = []
  const inferenceRequests: string[] = []
  let beforeMain: ((body: string, index: number) => Promise<void>) | null = null
  let claimThreadRunOrPend: typeof import('@nessie/db').claimThreadRunOrPend
  let executeRunJob: typeof import('../../src/run/execute.js').executeRunJob
  let loadCrashCheckpoint: typeof import('../../src/run/execute/crash-checkpoint.js').loadCrashCheckpoint
  let RunDrainedError: typeof import('../../src/run/loop-resume.js').RunDrainedError
  try {
    proxy = await startProxy(mock.url, body => inferenceRequests.push(body), async (body) => {
      requests.push(body)
      await beforeMain?.(body, requests.length - 1)
    })
    process.env['NESSIE_MODEL_BASE_URL'] = `${proxy.url}/v1`
    const db = await import('@nessie/db')
    claimThreadRunOrPend = db.claimThreadRunOrPend
    const { startMockPipeline } = await import('../../test-harness/pipeline.js')
    pipeline = await startMockPipeline({ workers: 0 })
    executeRunJob = (await import('../../src/run/execute.js')).executeRunJob
    loadCrashCheckpoint = (await import('../../src/run/execute/crash-checkpoint.js')).loadCrashCheckpoint
    RunDrainedError = (await import('../../src/run/loop-resume.js')).RunDrainedError
  } catch (error) {
    try { await closeResources() } catch { /* Preserve the startup failure. */ }
    throw error
  }
  if (!proxy || !pipeline) throw new Error('one-on-one harness startup completed without its resources')
  // Every thread-stream event, as an open chat would receive it: the bubble's
  // `stream.start` and `stream.done`, and the reactions on messages.
  const sse: Array<{ data: Record<string, unknown>; event: string; threadId: string }> = []
  const publishSse = pipeline.deps.realtimeTransport.publishSse.bind(pipeline.deps.realtimeTransport)
  pipeline.deps.realtimeTransport.publishSse = async (...args: Parameters<typeof publishSse>) => {
    sse.push({ data: args[2] as Record<string, unknown>, event: args[1], threadId: args[0] })
    return publishSse(...args)
  }
  const prisma = pipeline.prisma
  const close = (): Promise<void> => closePromise ??= closeResources()

  const message = (room: OneOnOneRoom, input: { content: string; rootMessageId?: string; userId: string }) =>
    prisma.message.create({
      data: {
        content: input.content,
        // What a composer send carries; no relayed post ever does.
        metadata: { authorship: PERSON_MESSAGE_AUTHORSHIP },
        role: 'user',
        threadId: room.threadId,
        userId: input.userId,
        ...(input.rootMessageId ? { rootMessageId: input.rootMessageId } : {}),
      },
    })

  return {
    executeRunJob,
    loadCrashCheckpoint,
    pipeline,
    prisma,
    RunDrainedError,
    /** Every main inference request since the last `script`, in order. */
    requests,
    /** All provider calls, including utility calls, since the last script. */
    inferenceRequests,
    /** Every thread-stream event since the last `script`, in order. */
    sse,

    /** The model's turns for the next run, and what to do before each main request. */
    script: (next: ScriptedTurn[], hook: ((body: string, index: number) => Promise<void>) | null = null) => {
      turns = next
      beforeMain = hook
      requests.length = 0
      inferenceRequests.length = 0
      sse.length = 0
    },

    /** A fresh room for one test, removed with it: one person by default, then whoever else is in it. */
    seedRoom: (t: Cleanable, memberCount = 1) => seedRoom(prisma, t, memberCount),

    /**
     * A person's message and the run the orchestrator claims for it, answered
     * in the main chat — or, with `replyPlacement: 'thread'`, in the thread that
     * opens under it, and with `rootMessageId`, in that root's thread, which the
     * message is a reply in.
     */
    startRun: async (room: OneOnOneRoom, content: string, options: {
      replyPlacement?: 'channel' | 'thread'; rootMessageId?: string
    } = {}): Promise<{
      messageId: string; payload: RunExecuteJobPayload; runId: string; taskId: string
    }> => {
      const asked = await message(room, {
        content, userId: room.people[0]!, ...(options.rootMessageId ? { rootMessageId: options.rootMessageId } : {}),
      })
      const run = await prisma.run.create({
        data: {
          agentId: room.agentId,
          replyPlacement: options.replyPlacement ?? 'channel',
          threadId: room.threadId,
          triggerMessageId: asked.id,
        },
      })
      const task = await prisma.task.create({
        data: {
          agentId: room.agentId, organizationId: room.organizationId, projectId: room.projectId, runId: run.id,
          title: content.slice(0, 200),
        },
      })
      const actorContext = personContext(room, room.people[0]!)
      const payload = RunExecuteJobPayloadSchema.parse({
        actorContext: { ...actorContext, actionContext: { ...actorContext.actionContext, taskId: task.id } },
        agentId: room.agentId,
        interactive: true,
        messageId: asked.id,
        runId: run.id,
        taskId: task.id,
        threadId: room.threadId,
      })
      return { messageId: asked.id, payload, runId: run.id, taskId: task.id }
    },

    /**
     * A message a person sends while the agent works, pended the way the
     * orchestrator pends it behind the run in flight.
     */
    sendWhileWorking: async (room: OneOnOneRoom, input: {
      /** Disclosure basis the message carries, as a derived post's would. */
      basis?: Array<{ scopeId: string; scopeType: string }>
      content: string
      rootMessageId?: string
      userId?: string
    }) => {
      const userId = input.userId ?? room.people[0]!
      const sent = await message(room, { ...input, userId })
      if (input.basis?.length) {
        await prisma.messageBasisScope.createMany({
          data: input.basis.map((scope) => ({ ...scope, messageId: sent.id, organizationId: room.organizationId })),
        })
      }
      const outcome = await prisma.$transaction((tx) => claimThreadRunOrPend(tx, {
        agentId: room.agentId,
        threadId: room.threadId,
        pending: {
          actorContext: personContext(room, userId),
          channelId: room.channelId,
          interactive: true,
          messageId: sent.id,
          replyPlacement: 'channel',
        },
      }))
      if (outcome !== 'pended') throw new Error(`expected the message to pend behind the run, got ${outcome}`)
      return sent.id
    },

    /** A message nobody pends behind the run: the root of another thread, say. */
    post: async (room: OneOnOneRoom, input: { content: string; rootMessageId?: string; userId?: string }) =>
      (await message(room, { ...input, userId: input.userId ?? room.people[0]! })).id,

    /**
     * What a person types into a run's thought process, as the run's steer
     * route stores it: addressed to that run, never a chat message.
     */
    thoughtSteer: async (runId: string, input: { content: string; createdAt?: Date; userId: string }) =>
      (await prisma.runSteeringInput.create({
        data: {
          content: input.content,
          id: randomUUID(),
          runId,
          userId: input.userId,
          ...(input.createdAt ? { createdAt: input.createdAt } : {}),
        },
      })).id,

    /** A successful run's outbox job, delivered as the queue consumer would (it also drains). */
    deliver: async (runId: string) => {
      const { executeRunCompletionFollowup } = await import('../../src/run/execute/completion-followup.js')
      const job = await prisma.queueJob.findUniqueOrThrow({
        where: { idempotencyKey: `run-completion-followup:${runId}` },
      })
      await executeRunCompletionFollowup(pipeline.deps, RunCompletionFollowupJobPayloadSchema.parse(job.payload))
    },

    close,
    isClosed: () => closed,
  }
}

export type OneOnOneHarness = Awaited<ReturnType<typeof startOneOnOneHarness>>

/**
 * A worker killed between taking what was waiting and checkpointing it: the
 * checkpoint's write inside the steering claim fails, and `kill` (the job's
 * drain signal) fires at the same instant. The claim's transaction rolls back.
 */
export const killedAtTheCheckpoint = (prisma: PrismaClient, kill: () => void): PrismaClient => {
  const crashingTx = (tx: object): object => new Proxy(tx, {
    get(target, property) {
      const value = Reflect.get(target, property, target) as unknown
      if (typeof value !== 'function') return value
      if (property !== '$executeRaw') return value.bind(target)
      return (query: unknown, ...values: unknown[]) => {
        if (Array.isArray(query) && query.join('').includes('INSERT INTO run_checkpoints')) {
          kill()
          throw new Error('worker died between taking the messages and checkpointing them')
        }
        return (value as (...args: unknown[]) => unknown).call(target, query, ...values)
      }
    },
  })
  return new Proxy(prisma, {
    get(target, property) {
      const value = Reflect.get(target, property, target) as unknown
      if (property === '$transaction') {
        return (work: unknown, options?: unknown) => typeof work === 'function'
          ? target.$transaction((tx) => (work as (tx: object) => Promise<unknown>)(crashingTx(tx)), options as never)
          : target.$transaction(work as never, options as never)
      }
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}
