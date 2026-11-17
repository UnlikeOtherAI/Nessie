import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Readable } from 'node:stream'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider, ensureCanonicalAgentCore } from '@nessie/knowledge'
import { collectStream, createFileService, type Storage } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import { createRequestHelpers } from '../src/lib/request-helpers.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { registerAgentIndexRoutes } from '../src/routes/agent-index.js'
import { registerAgentDocumentRoutes } from '../src/routes/agent-documents.js'
import { registerAgentAttentionRoutes } from '../src/routes/agent-attention.js'
import { registerAgentActivityRoutes } from '../src/routes/agent-activity-routes.js'
import { registerAgentMailboxRoutes } from '../src/routes/agent-mailbox.js'
import { registerAgentModelFundingRoutes } from '../src/routes/agent-model-funding.js'
import { createAgentStoreDeps, registerAgentStoreRoutes } from '../src/routes/agent-store.js'
import { registerAgentPageRoutes } from '../src/routes/agent-page.js'
import type { RouteDeps } from '../src/routes/types.js'
import { createPrismaQueryCounter } from './support/query-count.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('page preserves every endpoint outcome for owner, admin, read-only member and denied reader',
  { timeout: 120_000 }, async t => {
    const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
    const count = createPrismaQueryCounter(prisma)
    let measuringPage = false
    const pageWrites: string[] = []
    prisma.$on('query', event => {
      if (measuringPage && /\b(?:INSERT|UPDATE|DELETE|MERGE)\b/i.test(event.query)) pageWrites.push(event.query)
    })
    const organization = await prisma.organization.create({ data: { name: `page-${randomUUID()}` } })
    const users: string[] = []
    const app = Fastify()
    t.after(async () => {
      await app.close()
      await prisma.organization.delete({ where: { id: organization.id } })
      await prisma.user.deleteMany({ where: { id: { in: users } } })
      await prisma.$disconnect()
    })
    const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Selected' } })
    const team = await prisma.team.create({ data: { projectId: project.id, name: 'Selected' } })
    await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
    for (const role of ['owner', 'admin', 'member', 'member']) {
      const user = await prisma.user.create({ data: { email: `${randomUUID()}@example.test`, displayName: role } })
      users.push(user.id)
      await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id, role } })
      await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role } })
    }
    const channel = await prisma.channel.create({ data: { organizationId: organization.id,
      projectId: project.id, teamId: team.id, label: 'Selected room', slug: `page-${randomUUID()}`,
      type: 'standard', visibility: 'private' } })
    await prisma.channelMember.createMany({ data: [users[0]!, users[2]!].map(userId =>
      ({ channelId: channel.id, userId })) })
    const agent = await prisma.agent.create({ data: { organizationId: organization.id, ownerUserId: users[0],
      projectId: project.id, teamId: team.id, name: 'Page parity', visibility: 'team',
      systemPrompt: 'Only share verified sources.', speakingStyle: 'Be concise.' } })
    await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: channel.id } })
    const blobs = new Map<string, Buffer>()
    const storage: Storage = { put: async (key, bytes) => { blobs.set(key, bytes) },
      get: async key => blobs.get(key) ?? null, delete: async key => { blobs.delete(key) },
      putStream: async (key, source) => {
        const bytes = await collectStream(source)
        blobs.set(key, bytes)
        return { bytesWritten: bytes.length }
      }, getStream: async key => blobs.has(key) ? Readable.from([blobs.get(key)!]) : null }
    const files = createFileService({ prisma, storage, maxUploadBytes: 1_000_000 })
    const knowledgeProvider = createNativeKnowledgeProvider(prisma, {
      readMarkdownAttachment: async (id, org) => (await files.openStream(id, org))?.stream ?? null })
    await ensureCanonicalAgentCore(prisma, knowledgeProvider, files, {
      agentId: agent.id, organizationId: organization.id, authorId: users[0]!, authorType: 'user', uploaderId: users[0]!,
      attribution: { organizationId: organization.id, actorId: users[0]!, actorType: 'user' },
    })
    const actors = users.map((id, index) => AuthorizedActionContextSchema.parse({
      actor: { actorType: 'user', actorId: id, roles: [index === 0 ? 'owner' : index === 1 ? 'admin' : 'member'] },
      tenant: { organizationId: organization.id, teamId: team.id }, actionContext: { requestId: randomUUID() },
    }))
    let actor = actors[0]!
    const deps = { prisma, ...createRequestHelpers(prisma), requireActorContext: () => actor,
      personDisplays: createLivePersonDisplayResolver(), fileService: files, knowledgeProvider,
      config: { model: { provider: 'openai', modelName: 'gpt-test' }, email: {} },
    } as unknown as RouteDeps
    registerApiErrorHandler(app)
    registerAgentIndexRoutes(app, deps)
    registerAgentDocumentRoutes(app, deps)
    registerAgentAttentionRoutes(app, deps)
    registerAgentActivityRoutes(app, deps)
    registerAgentMailboxRoutes(app, deps)
    registerAgentModelFundingRoutes(app, deps)
    registerAgentStoreRoutes(app, deps, createAgentStoreDeps(deps))
    registerAgentPageRoutes(app, deps)
    // Availability timestamps are protocol fields too; both reads see exactly the same clock.
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() })
    const measurements: Array<{ reader: number; queries: number; uoaCalls: number }> = []
    const members = { documents: 'docs', attention: 'attention', status: 'status', availability: 'availability',
      mailbox: 'mailbox', publicationStanding: 'publish-standing', funding: 'model-funding' }
    for (const [index, reader] of actors.entries()) {
      await t.test(`${['owner', 'admin', 'read-only member', 'denied reader'][index]} endpoint parity`, async () => {
      actor = reader
      measuringPage = true
      const measured = await count(() => app.inject({ url: `/api/agents/${agent.id}/page` }))
        .finally(() => { measuringPage = false })
      measurements.push({ reader: index, queries: measured.queries, uoaCalls: measured.uoaCalls })
      const separateRecord = await app.inject({ url: `/api/agents/${agent.id}` })
      if (index === 3) {
        assert.equal(measured.result.statusCode, separateRecord.statusCode)
        assert.deepEqual(measured.result.json(), separateRecord.json(), 'same indistinguishable refusal')
        return
      }
      assert.equal(measured.result.statusCode, 200, measured.result.body)
      const page = measured.result.json().data
      assert.equal(page.publication, undefined, 'publication loads through its own visible section')
      assert.deepEqual(page.record, separateRecord.json().data, `record reader ${index}`)
      const store = await app.inject({ url: `/api/agents/${agent.id}/store` })
      if (store.statusCode === 200) {
        const { publishable, notPublishableReason } = store.json().data
        assert.deepEqual(page.publicationStanding, { publishable, notPublishableReason })
      }
      for (const [member, suffix] of Object.entries(members)) {
        const separate = await app.inject({ url: `/api/agents/${agent.id}/${suffix}` })
        if (separate.statusCode >= 400) {
          assert.equal(page[member], undefined, member)
          assert.deepEqual(page.refusals[member], { status: separate.statusCode, ...separate.json().error }, member)
        } else {
          assert.equal(page.refusals?.[member], undefined, member)
          assert.deepEqual(page[member], separate.json().data, `${member} reader ${index}`)
        }
      }
      })
    }
    console.log('agent page actual SQL measurements', measurements)
    assert.deepEqual(pageWrites, [], 'opening About never creates or repairs documents')
    assert.ok(measurements.every(row => row.uoaCalls === 0), 'local reads never call UOA')
    assert.deepEqual(measurements.filter(row => row.queries > 12), [], 'twelve SQL queries per page request')
    assert.ok(measurements.find(row => row.reader === 3)!.queries <= 4, 'denied reader stops in four statements')

    // Live-grant revalidation is the budget exception recorded in the trace;
    // report it separately, preserving the strict four-reader budget above.
    await t.test('a message grant to an unnamed audience channel preserves status parity', async () => {
      actor = actors[2]!
      const audience = await prisma.channel.create({ data: { organizationId: organization.id,
        projectId: project.id, teamId: team.id, label: 'Grant audience', slug: `audience-${randomUUID()}`,
        type: 'standard', visibility: 'private' } })
      const membership = await prisma.channelMember.create({ data: { channelId: audience.id, userId: users[2]! } })
      const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'Grant status' } })
      const latestAt = new Date(Date.now() + 60_000)
      const message = await prisma.message.create({ data: { agentId: agent.id, threadId: thread.id,
        role: 'assistant', content: 'Shared through the separate audience.', createdAt: latestAt } })
      // The reader does not hold the author's user scope. Neither the message's
      // material nor its destination names the separate audience channel.
      await prisma.messageBasisScope.create({ data: { organizationId: organization.id,
        messageId: message.id, scopeType: 'user', scopeId: users[0]! } })
      const grant = await prisma.disclosureGrant.create({ data: { organizationId: organization.id,
        messageId: message.id, grantedByUserId: users[0]!, audienceKind: 'channel', audienceId: audience.id } })
      const compare = async (label: string, readable: boolean) => {
        const measured = await count(() => app.inject({ url: `/api/agents/${agent.id}/page` }))
        const separate = await app.inject({ url: `/api/agents/${agent.id}/status` })
        console.log('agent page grant-audience SQL measurement', { label, queries: measured.queries,
          uoaCalls: measured.uoaCalls })
        assert.equal(separate.statusCode, 200, separate.body)
        assert.equal(measured.result.statusCode, 200, measured.result.body)
        const status = separate.json().data
        // Establish that the oracle really reads the message only through this grant.
        assert.equal(status.lastActivityAt === latestAt.toISOString(), readable, label)
        assert.deepEqual(measured.result.json().data.status, status, label)
        assert.equal(measured.uoaCalls, 0, 'this local grant reader never calls UOA')
      }
      // A live candidate without audience membership must still withhold.
      await prisma.channelMember.delete({ where: { id: membership.id } })
      await compare('not an audience member', false)
      await prisma.channelMember.create({ data: { channelId: audience.id, userId: users[2]! } })
      await compare('member of the otherwise unnamed grant audience', true)
      await prisma.disclosureGrant.update({ where: { id: grant.id }, data: { revokedAt: new Date() } })
      await compare('revoked grant', false)
    })
  })
