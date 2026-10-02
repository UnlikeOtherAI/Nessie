import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import type { TestContext } from 'node:test'
import type { FileService } from '@nessie/runtime'
import type { ExecutionDependencies } from '../../src/run/execute/types.js'
import { originalTaskSetFixture } from './original-task-set-fixture.js'

export const taskSetFinalizationFixture = async (t: TestContext, count = 1) => {
  const f = await originalTaskSetFixture(t)
  const { prisma, organization: org, user, team, project, channel, agent } = f
  const thread = await f.run(() => prisma.thread.create({ data: { channelId: channel.id, title: 'General' } }))
  const receiver = await f.run(() => prisma.agent.create({ data: {
    organizationId: org.id, teamId: team.id, projectId: project.id, name: 'Receiver', ownerUserId: user.id,
  } }))
  await f.run(() => prisma.agentBinding.create({ data: { agentId: receiver.id, channelId: channel.id } }))
  const space = await f.run(() => prisma.knowledgeSpace.create({ data: {
    organizationId: org.id, projectId: project.id, teamId: team.id, name: 'Results', createdBy: user.id,
    visibility: 'private', members: { create: { organizationId: org.id, agentId: agent.id } },
  } }))
  const disclosure = { classified: true as const,
    basisScopes: [{ scopeType: 'user', scopeId: user.id }], disclosureSources: [] }
  const origin = f.actor
  const set = await f.run(() => prisma.taskSet.create({ data: {
    organizationId: org.id, teamId: team.id, ownerUserId: user.id,
    executionAgentId: agent.id, executionThreadId: thread.id,
    name: 'Results', objective: 'Summarize every item', instructions: '', processor: { provider: 'test', model: 'test' },
    capacityKey: randomUUID(), output: { kind: 'journal' }, launchOrigin: origin, disclosure,
    status: 'running', inputClosedAt: new Date(), totalItems: count, completedItems: count, nextSequence: count + 1,
  } }))
  const batchSize = 64
  for (let offset = 0; offset < count; offset += batchSize) {
    const data = Array.from({ length: Math.min(batchSize, count - offset) }, (_, index) => {
      const sequence = offset + index + 1
      return {
        taskSetId: set.id, sequence, clientKey: String(sequence), prompt: '', input: { id: sequence },
        disclosure, resultDisclosure: disclosure, result: `Result ${sequence}`, status: 'completed',
      }
    })
    await f.run(() => prisma.taskSetItem.createMany({ data }))
  }
  let stored = 0
  let failOpen = false
  const bytes = new Map<string, Buffer>()
  const fileService = {
    store: async (input: Parameters<FileService['store']>[0]) => {
      const parts: Buffer[] = []
      for await (const chunk of input.body) parts.push(Buffer.from(chunk as Uint8Array))
      const body = Buffer.concat(parts)
      const attachment = await prisma.attachment.create({ data: {
        organizationId: org.id, teamId: team.id, filename: input.filename, mime: input.mime, kind: 'file',
        sizeBytes: BigInt(body.length), storageKey: randomUUID(),
      } })
      bytes.set(attachment.id, body); stored++
      return { attachment, bytesWritten: body.length }
    },
    openStream: async (id: string) => {
      if (failOpen) { failOpen = false; throw new Error('simulated crash after durable receipt') }
      const attachment = await prisma.attachment.findUnique({ where: { id } })
      return attachment ? { attachment, stream: Readable.from([bytes.get(id) ?? Buffer.alloc(0)]) } : null
    },
    delete: async () => undefined,
  } as unknown as FileService
  const deps = { prisma, fileService } as ExecutionDependencies & { fileService: FileService }
  return { ...f, prisma, deps, set, disclosure, origin, org, user, agent, receiver, channel, thread, space,
    stored: () => stored, crashAfterReceipt: () => { failOpen = true } }
}
