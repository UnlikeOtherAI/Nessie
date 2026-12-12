import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider } from '@nessie/knowledge'
import { listAgentsForUser } from '@nessie/team-admin'
import type { FileService } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { provisionVisibleAgentCoreDocuments } from '../src/services/agent-core-documents.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('root repair has one cheap complete-marker read and retries only entitled incomplete agents', async t => {
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  let statements: string[] = []
  let finishMarker: (() => void) | undefined
  prisma.$on('query', event => {
    if (event.query.includes('AS menu_loading_marker')) finishMarker?.()
    else statements.push(event.query)
  })
  const drain = async () => {
    const logged = new Promise<void>(resolve => { finishMarker = resolve })
    await prisma.$queryRaw(Prisma.sql`SELECT 1 AS menu_loading_marker`)
    await logged
    finishMarker = undefined
  }
  const organization = await prisma.organization.create({ data: { name: `root-repair-${randomUUID()}` } })
  const userId = randomUUID(), otherId = randomUUID()
  t.after(async () => {
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherId] } } })
    await prisma.$disconnect()
  })
  await prisma.user.createMany({ data: [userId, otherId].map(id => ({
    id, email: `${id}@root-repair.test`, displayName: 'Local fixture owner',
  })) })
  await prisma.organizationMember.createMany({ data: [userId, otherId].map(id => ({
    organizationId: organization.id, userId: id, role: 'owner' as const,
  })) })
  const project = await prisma.project.create({ data: { name: 'Root repair', organizationId: organization.id } })
  const siblingProject = await prisma.project.create({ data: { name: 'Other team', organizationId: organization.id } })
  const team = await prisma.team.create({ data: { name: 'This team', projectId: project.id } })
  const siblingTeam = await prisma.team.create({ data: { name: 'Other team', projectId: siblingProject.id } })
  const common = { organizationId: organization.id, projectId: project.id, teamId: team.id }
  const completeIds = Array.from({ length: 24 }, () => randomUUID())
  await prisma.agent.createMany({ data: completeIds.map((id, index) => ({ ...common, id, name: `Complete ${index}` })) })
  await prisma.operationReceipt.createMany({ data: completeIds.map(agentId => ({
    scopeKind: 'agent_core_document_migration', scopeId: 'agent', operationKey: agentId, id: randomUUID(),
    organizationId: organization.id, inputHash: 'fixture-complete-marker',
    payload: { documentCount: 2, migratedAt: new Date().toISOString() },
  })) })
  // Even an organisation owner cannot repair another team's or somebody else's
  // private agent; a system agent must never acquire editable tenant files.
  await prisma.agent.createMany({ data: [
    { ...common, name: 'Other team incomplete', teamId: siblingTeam.id, projectId: siblingProject.id },
    { ...common, name: 'Other owner private incomplete', visibility: 'private', ownerUserId: otherId },
    { ...common, name: 'Built in', systemManaged: true },
    { ...common, name: 'Deleted', deletedAt: new Date() },
  ] })
  const actorContext = { actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
    tenant: { organizationId: organization.id, projectId: project.id, teamId: team.id },
    actionContext: { requestId: randomUUID() } } as AuthorizedActionContext
  const texts = new Map<string, string>()
  let failStore = true, stores = 0
  const files = {
    store: async (input: Parameters<FileService['store']>[0]) => {
      stores += 1
      if (failStore) throw new Error('Synthetic storage interruption')
      const chunks: Buffer[] = []
      for await (const chunk of input.body) chunks.push(Buffer.from(chunk))
      const bytes = Buffer.concat(chunks)
      const attachment = await prisma.attachment.create({ data: {
        organizationId: organization.id, uploaderId: userId, filename: input.filename,
        mime: input.mime, kind: 'file', sizeBytes: BigInt(bytes.length), storageKey: `fixture/${randomUUID()}`,
      } })
      texts.set(attachment.id, bytes.toString('utf8'))
      return { attachment }
    },
    delete: async (id: string) => { texts.delete(id); await prisma.attachment.deleteMany({ where: { id } }) },
    openStream: async (id: string) => ({ stream: Readable.from([texts.get(id) ?? '']) }),
  } as unknown as FileService
  const provider = createNativeKnowledgeProvider(prisma, {
    readMarkdownAttachment: async id => Readable.from([texts.get(id) ?? '']),
  })
  const run = () => provisionVisibleAgentCoreDocuments(prisma, provider, files, { actorContext, limit: 1 })
  await drain()
  statements = []
  const beforeStart = performance.now()
  const catalogue = await listAgentsForUser(prisma, userId, organization.id, team.id, true)
  const visible = await prisma.agent.findMany({ where: { id: { in: catalogue.map(agent => agent.id) },
    organizationId: organization.id, systemManaged: false }, select: { id: true } })
  await prisma.operationReceipt.findMany({
    where: { scopeKind: 'agent_core_document_migration', scopeId: 'agent', operationKey: { in: visible.map(agent => agent.id) } },
    select: { operationKey: true, payload: true },
  })
  const beforeMs = performance.now() - beforeStart
  await drain()
  const beforeQueries = statements.length
  statements = []
  const afterStart = performance.now()
  assert.deepEqual(await run(), [])
  const afterMs = performance.now() - afterStart
  await drain()
  assert.equal(stores, 0)
  assert.equal(statements.length, 1, 'a completed team performs just the indexed id/marker read')
  assert.equal(statements.some(sql => /messages|tool_calls|runs/.test(sql)), false)
  t.diagnostic(JSON.stringify({ completeAgents: completeIds.length,
    before: { ms: beforeMs, queries: beforeQueries }, after: { ms: afterMs, queries: statements.length } }))

  const incomplete = await prisma.agent.create({ data: { ...common, name: 'Repair me',
    visibility: 'private', ownerUserId: userId,
    systemPrompt: 'Help with documents.', speakingStyle: 'Clear and brief.' } })
  const failed = await run()
  assert.deepEqual(failed.map(failure => failure.agentId), [incomplete.id])
  assert.equal(stores, 1)
  assert.equal(await prisma.operationReceipt.findUnique({
    where: { scopeKind_scopeId_operationKey: { scopeKind: 'agent_core_document_migration', scopeId: 'agent', operationKey: incomplete.id } },
  }), null)
  failStore = false
  assert.deepEqual(await run(), [], 'the next doorway resumes the failed first-use repair')
  assert.equal(await prisma.agentCoreDocument.count({ where: { agentId: incomplete.id } }), 2)
  const repaired = await prisma.operationReceipt.findUnique({
    where: { scopeKind_scopeId_operationKey: { scopeKind: 'agent_core_document_migration', scopeId: 'agent', operationKey: incomplete.id } },
  })
  assert.equal((repaired?.payload as Record<string, unknown> | null)?.documentCount, 2)
  assert.equal(stores, 3)
  assert.deepEqual(await run(), [])
  assert.equal(stores, 3, 'a completed retry never stages files again')
  // A historical cutover may have a zero-count marker and no canonical files.
  // A count of one with two files is not a valid atomic migration state and
  // must retain the writer's fail-closed integrity check.
  const pending = await prisma.agent.create({ data: { ...common, name: 'Pending canonical files' } })
  await prisma.operationReceipt.create({ data: {
    scopeKind: 'agent_core_document_migration', scopeId: 'agent', operationKey: pending.id, id: randomUUID(),
    organizationId: organization.id, inputHash: 'fixture-empty-cutover',
    payload: { documentCount: 0, migratedAt: new Date().toISOString() },
  } })
  assert.deepEqual(await run(), [], 'a pending cutover receives its two required files')
  const repairedPending = await prisma.operationReceipt.findUnique({
    where: { scopeKind_scopeId_operationKey: { scopeKind: 'agent_core_document_migration', scopeId: 'agent', operationKey: pending.id } },
  })
  assert.equal((repairedPending?.payload as Record<string, unknown> | null)?.documentCount, 2)
  assert.equal(await prisma.agentCoreDocument.count({ where: { agentId: pending.id } }), 2)
  assert.equal(stores, 5)
  assert.deepEqual(await run(), [])
  assert.equal(stores, 5, 'both completed agents stay on the cheap marker path')
})
