// Shared full-pipeline driver for the mock-LLM harness (smoke + load).
//
// Entrypoints MUST set process.env (DATABASE_URL, NESSIE_MODEL_*,
// OPENAI_API_KEY) before importing this module: worker/src/run/agent-loop.ts
// reads loadConfig() at module load time, so the mock provider URL has to be
// in place before the worker code is first imported.
import { randomUUID } from 'node:crypto'
import { loadConfig } from '@nessie/config'
import { enqueueQueueJob, getPrismaClient } from '@nessie/db'
import {
  createModelClient,
  createPgPool,
  createWorkerDispatchRuntime,
  createWorkerTeamAuthorityRuntime,
  PgQueueProvider,
  PgRealtimeTransport,
  type QueueSubscription,
} from '@nessie/runtime'
import {
  RunExecuteJobPayloadSchema,
  type RunExecuteJobPayload,
} from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { executeRunJob } from '../src/run/execute.js'
import type { ExecutionDependencies } from '../src/run/execute/types.js'
import { bindWorkerHandler } from '../src/authority/claim-context.js'
import { bindPrismaToWorkerClaims } from '../src/authority/claim-prisma.js'
import { bindPgToWorkerClaims, bindServiceToWorkerClaims } from '../src/authority/claim-services.js'
import { bindHarnessPoolToSession, bindHarnessPrismaToSession, createPipelineSession } from './pipeline-session.js'

const sessions = new WeakMap<PrismaClient, Awaited<ReturnType<typeof createPipelineSession>>>()

export type SeedScope = {
  agentId: string
  channelId: string
  organizationId: string
  projectId: string
  teamId: string
  userId: string
  uoaIdentity: NonNullable<RunExecuteJobPayload['actorContext']['actionContext']['uoaIdentity']>
}

export type SeededRun = {
  messageId: string
  payload: RunExecuteJobPayload
  runId: string
  taskId: string
  threadId: string
}

// One isolated organization per harness invocation so seeded rows never
// collide with (or leak into) real team data.
export const seedScope = async (
  prisma: PrismaClient,
  label: string,
): Promise<SeedScope> => {
  const suffix = randomUUID().slice(0, 8)
  const original = sessions.get(prisma)
  if (!original) throw new Error('The original smoke session is required to create its content.')
  const { org: organizationId, team: teamId, sub: userId, uoaIdentity } = original.session.claims
  if (!uoaIdentity) throw new Error('The original fixture issuer must supply its UOA identity.')
  const project = await prisma.project.create({
    data: { name: `mock-llm-project-${suffix}`, organizationId, teamId },
  })
  const channel = await prisma.channel.create({
    data: {
      label: `mock-llm-${label}-${suffix}`,
      organizationId,
      projectId: project.id,
      slug: `mock-llm-${label}-${suffix}`,
      teamId,
    },
  })
  await Promise.all([
    prisma.projectMember.create({
      data: { organizationId, teamId, projectId: project.id, role: 'owner', userId },
    }),
    prisma.channelMember.create({
      data: { organizationId, teamId, channelId: channel.id, role: 'owner', userId },
    }),
  ])
  const agent = await prisma.agent.create({
    data: {
      model: 'mock-model',
      name: `mock-llm-agent-${suffix}`,
      organizationId,
      ownerUserId: userId,
      projectId: project.id,
      provider: 'openai',
      systemPrompt: 'You are a deterministic smoke-test assistant. Keep answers short.',
      teamId,
    },
  })
  await prisma.agentBinding.create({
    data: { agentId: agent.id, channelId: channel.id, organizationId, teamId },
  })
  return {
    agentId: agent.id,
    channelId: channel.id,
    organizationId,
    projectId: project.id,
    teamId,
    userId,
    uoaIdentity,
  }
}

export const seedRun = async (
  prisma: PrismaClient,
  scope: SeedScope,
  messageContent: string,
): Promise<SeededRun> => {
  const thread = await prisma.thread.create({ data: { channelId: scope.channelId } })
  const run = await prisma.run.create({
    // This is a shared agent directly enqueued by its owner, not a
    // principal-bound Personal Assistant presence. A principal on the run
    // opts into the stricter PA placement check at execution time.
    data: { agentId: scope.agentId, threadId: thread.id },
  })
  const task = await prisma.task.create({
    data: {
      agentId: scope.agentId,
      organizationId: scope.organizationId,
      projectId: scope.projectId,
      runId: run.id,
      title: `mock-llm run ${run.id.slice(0, 8)}`,
    },
  })
  const message = await prisma.message.create({
    data: {
      content: messageContent,
      role: 'user',
      threadId: thread.id,
      userId: scope.userId,
    },
  })

  const payload = RunExecuteJobPayloadSchema.parse({
    actorContext: {
      actor: { actorId: scope.userId, actorType: 'user', roles: ['owner'] },
      actionContext: {
        agentId: scope.agentId,
        channelId: scope.channelId,
        correlationId: randomUUID(),
        effectiveUserId: scope.userId,
        requestId: randomUUID(),
        taskId: task.id,
        teamId: scope.teamId,
        threadId: thread.id,
        uoaIdentity: scope.uoaIdentity,
      },
      tenant: {
        channelId: scope.channelId,
        organizationId: scope.organizationId,
        projectId: scope.projectId,
        teamId: scope.teamId,
      },
    },
    agentId: scope.agentId,
    interactive: true,
    messageId: message.id,
    runId: run.id,
    taskId: task.id,
    threadId: thread.id,
  })

  return {
    messageId: message.id,
    payload,
    runId: run.id,
    taskId: task.id,
    threadId: thread.id,
  }
}

const TERMINAL_STATUSES = new Set(['cancelled', 'completed', 'failed'])

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

export type MockPipeline = {
  /**
   * The same dependency bundle the subscribers hand `executeRunJob`. Exposed
   * for suites that drive the handler themselves — the crash/resume tests need
   * to control when an execution stops, which a queue subscriber cannot give
   * them.
   */
  deps: ExecutionDependencies
  enqueueRun: (payload: RunExecuteJobPayload) => Promise<void>
  pool: ReturnType<typeof createPgPool>
  prisma: PrismaClient
  queueProvider: PgQueueProvider
  stop: () => Promise<void>
  waitForTerminalRuns: (
    runIds: string[],
    timeoutMs?: number,
  ) => Promise<Map<string, string>>
}

// Real end-to-end pipeline: PgQueueProvider + PgRealtimeTransport + the real
// executeRunJob handler, with only inference pointed at the mock provider
// (NESSIE_MODEL_BASE_URL). `workers` spins up that many independent queue
// subscribers — the same table-claim loop separate worker replicas run — so
// the load mode exposes queue-claim and row-lock contention.
export const startMockPipeline = async (
  input: { workers?: number } = {},
): Promise<MockPipeline> => {
  const config = loadConfig()
  const databaseUrl = process.env.DATABASE_URL ?? config.database.url
  const original = await createPipelineSession()
  const basePool = createPgPool(databaseUrl, { max: config.database.poolMax, min: 0 })
  const basePrisma = getPrismaClient({ connectionLimit: config.database.poolMax })
  const prisma = bindHarnessPrismaToSession(basePrisma, original.run)
  const pool = bindHarnessPoolToSession(basePool, original.run)
  sessions.set(prisma, original)
  const claims = createWorkerTeamAuthorityRuntime(original.deps)
  let dispatch: Awaited<ReturnType<typeof createWorkerDispatchRuntime>> | undefined
  const subscriptions: QueueSubscription[] = []
  const abort = new AbortController()
  let openedRealtime: PgRealtimeTransport | undefined
  let openedModel: ReturnType<typeof createModelClient> | undefined
  try {
    dispatch = await createWorkerDispatchRuntime({
      workerInstanceId: randomUUID(), authorizeClaim: claims.authorizeClaim,
    })
    const queueProvider = new PgQueueProvider(basePool, { dispatchRuntime: dispatch })
    const realtimeTransport = new PgRealtimeTransport(basePool, databaseUrl)
    openedRealtime = realtimeTransport
    const modelClient = createModelClient(config.model, {
      systemComponent: 'mock-llm-harness',
    })
    openedModel = modelClient

    const deps: ExecutionDependencies = {
      modelClient: bindServiceToWorkerClaims(modelClient, {
        network: true, streamMethods: ['stream'], lifecycleMethods: ['close'],
      }),
      prisma: bindPrismaToWorkerClaims(basePrisma),
      queueProvider: bindServiceToWorkerClaims(queueProvider, { lifecycleMethods: ['subscribe', 'subscribeControlTick'] }),
      realtimeTransport: bindServiceToWorkerClaims(realtimeTransport, { lifecycleMethods: ['close'] }),
      searchConfig: { modelClient, pool: bindPgToWorkerClaims(basePool) },
    }

    // Zero is legitimate: a suite that drives `executeRunJob` itself wants the
    // pipeline's wiring without a subscriber racing it for the same job.
    const workers = Math.max(0, input.workers ?? 1)
    for (let index = 0; index < workers; index += 1) {
      subscriptions.push(queueProvider.subscribe(
        'run.execute',
        bindWorkerHandler(async (job, { signal }) => {
          const payload = RunExecuteJobPayloadSchema.parse(job.payload)
          try {
            await executeRunJob(
              deps,
              payload,
              { attempt: job.attempt, maxAttempts: job.maxAttempts },
              { signal },
            )
          } catch (error) {
            const frames = error instanceof Error
              ? (error.stack ?? '').split('\n')
                .filter((line) => line.trimStart().startsWith('at '))
                .slice(0, 8)
                .map((line) => line.replaceAll(process.cwd(), '<repo>'))
              : []
            console.error('[test-harness] run handler failed; code frames only:', frames.join('\n'))
            throw error
          }
        }),
        { pollIntervalMs: 25, signal: abort.signal },
      ))
    }

    return {
      deps,
      enqueueRun: async (payload) => {
        await original.run(async () => await enqueueQueueJob(basePrisma, { payload, topic: 'run.execute' }))
      },
      pool,
      prisma,
      queueProvider,
      stop: async () => {
        abort.abort()
        subscriptions.forEach((subscription) => subscription.stop())
        await Promise.all(subscriptions.map((subscription) => subscription.done))
        modelClient.close()
        await realtimeTransport.close()
        await dispatch!.close()
        await basePool.end()
        sessions.delete(prisma)
        await original.close()
      },
      waitForTerminalRuns: async (runIds, timeoutMs = 60_000) => {
        const terminal = new Map<string, string>()
        const deadline = Date.now() + timeoutMs
        while (Date.now() < deadline) {
          const runs = await prisma.run.findMany({
            select: { id: true, status: true },
            where: { id: { in: runIds } },
          })
          for (const run of runs) {
            if (TERMINAL_STATUSES.has(run.status)) {
              terminal.set(run.id, run.status)
            }
          }
          if (terminal.size === runIds.length) {
            return terminal
          }
          await sleep(100)
        }
        const missing = runIds.filter((id) => !terminal.has(id))
        throw new Error(
          `Timed out after ${timeoutMs}ms waiting for ${missing.length} run(s): ${missing.join(', ')}`,
        )
      },
    }
  } catch (error) {
    abort.abort()
    subscriptions.forEach((subscription) => subscription.stop())
    await Promise.allSettled(subscriptions.map((subscription) => subscription.done))
    await Promise.allSettled([
      Promise.resolve().then(() => openedModel?.close()),
      openedRealtime?.close() ?? Promise.resolve(), dispatch?.close() ?? Promise.resolve(),
      basePool.end(), original.close(),
    ])
    throw error
  }
}
