import { randomUUID } from 'node:crypto'
import type { TestContext } from 'node:test'
import { PrismaClient } from '@prisma/client'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import { contentHash, procedureBundleHash, RememberLearningClient, DescriptorSchema,
  type MemoryRevision, type LearningEndpoint } from '@remember-ninja/learning'
import type { LearningInference } from '@deep/agent'
import { seed, cleanup } from './db/agent-handoff-fixture.js'

export const learningFixture = async (t: TestContext) => {
  const prisma = new PrismaClient()
  const native = await seed(prisma)
  // This fixture represents the requesting person's own private conversation,
  // rather than the handoff seed's private two-person operations room.
  await prisma.channelMember.deleteMany({ where: { channelId: native.channelId, userId: native.memberId } })
  const task = await prisma.task.create({ data: { runId: native.runId, agentId: native.agentId,
    organizationId: native.organizationId, title: 'Browser learning fixture' } })
  const message = await prisma.message.create({ data: { role: 'user', userId: native.ownerId,
    threadId: native.threadId, content: 'Příště přepni na firemní účet, jo? Ne osobní.' } })
  const payload = RunExecuteJobPayloadSchema.parse({ runId: native.runId, taskId: task.id,
    agentId: native.agentId, threadId: native.threadId, messageId: message.id,
    actorContext: { actor: { actorType: 'user', actorId: native.ownerId },
      tenant: { organizationId: native.organizationId, teamId: native.teamId, projectId: native.projectId },
      actionContext: { requestId: randomUUID(), effectiveUserId: native.ownerId, teamId: native.teamId,
        channelId: native.channelId, threadId: native.threadId,
        uoaIdentity: { subject: 'fixture-subject', organizationId: 'fixture-org',
          teamId: 'fixture-team', tokenVersion: 1 } } } })
  const configuration = await prisma.learningCohort.create({ data: { organizationId: native.organizationId,
    userId: native.ownerId, agentId: native.agentId, teamId: native.teamId, scope: 'personal', mode: 'remember', policyVersion: 'fixture-v1' } })
  await prisma.run.update({ where: { id: native.runId }, data: { triggerMessageId: message.id } })
  t.after(async () => {
    await prisma.queueJob.deleteMany({ where: { idempotencyKey: { startsWith: `learning-review:${configuration.id}:` } } })
    await prisma.learningRunMemory.deleteMany({ where: { organizationId: native.organizationId } })
    await prisma.learningCohort.delete({ where: { id: configuration.id } })
    await cleanup(prisma, native)
    await prisma.$disconnect()
  })
  return { prisma, native, task, message, payload, configuration }
}

export const scriptedLearning = (outputs: unknown[]): LearningInference => async input => {
  const value = outputs.shift()
  if (value === undefined) throw new Error(`Unexpected ${input.purpose}`)
  return { outputText: JSON.stringify(value), invocations: [{ invocationId: randomUUID(), requestId: randomUUID(),
    provider: 'fixture', model: 'fixture', operationType: 'chat', usage: { totalTokens: 10 }, latencyMs: 1 }] }
}

export const learningClient = (handler: (endpoint: LearningEndpoint, body: unknown) => unknown) =>
  new RememberLearningClient({ baseUrl: 'http://127.0.0.1:1', headers: async () => ({}),
    fetch: async (url, init) => new Response(JSON.stringify({ status: 'success',
      data: handler(new URL(String(url)).pathname.split('/').at(-1) as LearningEndpoint, JSON.parse(String(init?.body))) }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }) })

export const fixtureRevision = (agentId: string, sourceId: string): MemoryRevision => {
  const revision: MemoryRevision = {
    recordId: randomUUID(), revisionId: randomUUID(), parentRevisionId: null,
    cohort: { scope: 'personal', organizationId: 'fixture-org', agentId, subject: 'fixture-subject', teamId: 'fixture-team' },
    teamId: 'fixture-team', role: 'preference', state: 'active', support: 'supported', execution: 'not_required',
    risk: 'read_only', markdown: '# Preference\n' + 'Select the intended account and verify its name.\n'.repeat(20),
    canonicalHash: '', bundleHash: '', descriptor: 'account selection', applicability: 'The requesting person’s browser work',
    manifest: null, createdAt: 1, evidence: [{ relation: 'supports', source: {
      kind: 'message', id: sourceId, revision: 'fixture-hash', rootId: sourceId, epoch: 0,
    } }], revalidateAfter: null, approvalRef: null,
  }
  revision.canonicalHash = contentHash(revision.markdown)
  revision.bundleHash = procedureBundleHash(revision)
  return revision
}

export const fixtureDescriptor = (revision: MemoryRevision, estimatedTokens: number) => DescriptorSchema.parse(
  Object.fromEntries(Object.keys(DescriptorSchema.shape).map(key => [key,
    key === 'estimatedTokens' ? estimatedTokens : revision[key as keyof MemoryRevision]])))
