import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { createPgListener } from '@nessie/runtime'

import { createExecutorCommand } from '../src/index.js'
import { dbTest, liveWorld, secret } from './live-sessions-fixture.js'

dbTest('claiming an executor.command queue job into processing wakes the paired computer doorbell', async () => {
  const databaseUrl = process.env.DATABASE_URL
  assert(databaseUrl)
  const live = await liveWorld()
  const { prisma, world } = live
  const listener = createPgListener(databaseUrl)
  const wakes: Array<{ executorId: string; topics: string[]; viewer: boolean }> = []
  let resolveReady: (() => void) | undefined
  const ready = new Promise<void>(resolve => { resolveReady = resolve })
  const unsubscribe = listener.subscribe('nessie_executor_daemon_wake', (payload) => {
    wakes.push(JSON.parse(payload) as { executorId: string; topics: string[]; viewer: boolean })
  }, { onReconnect: () => resolveReady?.() })

  try {
    await ready
    const channel = await prisma.channel.create({
      data: { organizationId: world.organizationId, name: `wake-${randomUUID().slice(0, 8)}`, kind: 'team' },
      select: { id: true },
    })
    const thread = await prisma.thread.create({
      data: { channelId: channel.id, title: 'wake' },
      select: { id: true },
    })
    const agent = await prisma.agent.create({
      data: {
        organizationId: world.organizationId,
        name: `wake-agent-${randomUUID().slice(0, 8)}`,
        systemPrompt: 'test',
        model: 'gpt-5',
      },
      select: { id: true },
    })
    const run = await prisma.run.create({
      data: { agentId: agent.id, threadId: thread.id, status: 'running' },
      select: { id: true },
    })
    const revision = await prisma.executorCapabilityRevision.findFirstOrThrow({
      where: { executorId: world.executorId },
      select: { id: true },
    })
    const binding = await prisma.executorBinding.create({
      data: {
        executorId: world.executorId,
        capabilityRevisionId: revision.id,
        operationKey: 'sandbox.stop',
        runId: run.id,
        authorizationRevision: 1,
        candidateHandleDigest: `sha256:${randomUUID().replace(/-/g, '')}${randomUUID().replace(/-/g, '')}`,
        fence: BigInt(1),
      },
      select: { id: true },
    })
    const toolCall = await prisma.toolCall.create({
      data: {
        agentId: agent.id,
        runId: run.id,
        toolName: 'executor.sandbox.stop',
        inputSummary: 'wake test',
        startedAt: new Date(),
        executorBindingId: binding.id,
      },
      select: { id: true },
    })
    const queueJob = await prisma.queueJob.create({
      data: {
        topic: 'executor.command',
        status: 'pending',
        payload: { commandId: randomUUID() },
      },
      select: { id: true },
    })
    await createExecutorCommand(prisma, {
      bindingId: binding.id,
      commandId: randomUUID(),
      encryptionSecret: secret,
      expiresAt: new Date(Date.now() + 60_000),
      payload: { runId: run.id },
      queueJobId: queueJob.id,
      toolCallId: toolCall.id,
    })

    // Clear the INSERT wake so we strictly verify the pending -> processing wake.
    await new Promise(resolve => setTimeout(resolve, 100))
    wakes.length = 0

    await prisma.queueJob.update({
      where: { id: queueJob.id },
      data: { status: 'processing', startedAt: new Date() },
    })

    const deadline = Date.now() + 2_000
    while (wakes.length === 0 && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 25))
    }
    assert.equal(
      wakes.some(w => w.executorId === world.executorId && w.topics.includes('commands') && w.viewer === false),
      true,
      `expected processing wake for ${world.executorId}, got ${JSON.stringify(wakes)}`,
    )
  } finally {
    unsubscribe()
    await listener.close().catch(() => undefined)
    await live.cleanup()
  }
})
