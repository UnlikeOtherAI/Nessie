import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { register } from 'node:module'
import test from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import { productEntitlementMemberV1Fixture } from '@unlikeotherai/billing-statement-protocol'
import { EMBEDDING_DIMENSIONS } from '@nessie/schemas'
import { resolveCompanyHistoryPolicy as resolveActualHistory } from '@nessie/runtime'
import { seed } from './disclosure-read-fixtures.js'

// Replace only the network seam, then use the actual scoped UOA validator and
// history policy against real owned rows. No price, provider or charge is mocked into production.
const runtimeUrl = new URL('../../packages/runtime/dist/index.js', import.meta.url).href
const proxy = `export * from ${JSON.stringify(runtimeUrl)};
export const resolveCompanyHistoryPolicy = (...args) => globalThis.__commercialHistoryRead(...args);`
register(`data:text/javascript,${encodeURIComponent(`
export async function resolve(specifier, context, nextResolve) {
 if (specifier === '@nessie/runtime') return {shortCircuit:true,url:${JSON.stringify(
    `data:text/javascript,${encodeURIComponent(proxy)}`)}};
 return nextResolve(specifier, context);
}`)}`, import.meta.url)
const { searchMessages } = await import('../src/services/message-search.js')
const { listThreadMessages, mapMessageRecordWithAttachments, messageInclude } =
  await import('../src/services/message-read-model.js')
const { loadReadableCard } = await import('../src/services/agent-cards.js')
const { prepareChatCardHistory, answerWaitingCardInChat } = await import('../src/services/agent-card-chat-answer.js')
const { seedWaitingCard, cleanupWaitingCard } = await import('./agent-card-waiting-fixture.js')

const databaseTest = process.env.DATABASE_URL ? test : test.skip
databaseTest('real feeds, direct reads and hybrid search preserve old rows across limited, outage and paid restoration', async t => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  t.after(async () => {
    delete (globalThis as unknown as Record<string, unknown>).__commercialHistoryRead
    await prisma.organization.deleteMany({ where: { name: `disclosure-org-${suffix}` } })
    await prisma.user.deleteMany({ where: { email: { contains: suffix } } })
    await prisma.$disconnect()
  })
  const s = await seed(prisma, suffix)
  const external = `synthetic-company-${suffix}`
  await prisma.organization.update({ where: { id: s.organizationId }, data: { externalOrgId: external } })
  let standing: 'full' | 'limited' | 'outage' = 'limited'
  ;(globalThis as unknown as Record<string, unknown>).__commercialHistoryRead =
    (db: PrismaClient, organizationId: string) => resolveActualHistory(db, organizationId, {
      env: { UOA_BASE_URL: 'https://authority.example.test',
        UOA_COMMERCIAL_WORKER_APP_KEY_NESSIE: 'uoa_app_synthetic_commercial_key_12345' },
      resolveHost: async () => ['8.8.8.8'], fetchImpl: async () => {
        if (standing === 'outage') throw new Error('synthetic authority outage')
        const now = Date.now()
        const full = standing === 'full'
        return new Response(JSON.stringify({ ...productEntitlementMemberV1Fixture,
          organisation_id: external, subject: null, viewer: 'background',
          full_access: full, access: full ? 'full' : 'limited', history_window_days: full ? null : 14,
          standing: full ? 'subscribed' : 'free', platform_fees_waived: false, third_party_costs_payable: true,
          seats: { policy: full ? 'automatic' : 'free', capacity: full ? null : 0,
            admitted: false, can_admit_members: full }, dunning: null,
          observed_at: new Date(now).toISOString(), valid_until: new Date(now + 60_000).toISOString(),
        }), { headers: { 'Cache-Control': 'private, no-store' } })
      },
    })
  const canary = `historycanary${suffix.replace(/[^a-z]/g, 'q')}`
  const old = await prisma.message.create({ data: { threadId: s.threadId, userId: s.insiderId,
    role: 'user', content: `Retained original ${canary}`, createdAt: new Date(Date.now() - 30 * 24 * 60 * 60_000) } })
  const recent = await prisma.message.create({ data: { threadId: s.threadId, userId: s.insiderId,
    role: 'user', content: `Current communication ${canary}` } })
  const otherProject = await prisma.project.create({ data: { name: 'Isolated project', organizationId: s.organizationId } })
  const sibling = await prisma.team.create({ data: { name: 'Isolated team', projectId: otherProject.id } })
  await prisma.project.update({ where: { id: otherProject.id }, data: { teamId: sibling.id } })
  const foreignChannel = await prisma.channel.create({ data: { organizationId: s.organizationId,
    projectId: otherProject.id, teamId: sibling.id, type: 'standard', visibility: 'public',
    slug: `other-${suffix}`, label: 'Other team' } })
  const foreignThread = await prisma.thread.create({ data: { channelId: foreignChannel.id } })
  const foreign = await prisma.message.create({ data: { threadId: foreignThread.id,
    role: 'user', userId: s.insiderId, content: `Foreign team ${canary}` } })
  const vector = Array.from({ length: EMBEDDING_DIMENSIONS }, (_, index) => index === 0 ? 1 : 0)
  const literal = `[${vector.join(',')}]`
  await prisma.$executeRaw(Prisma.sql`INSERT INTO message_embeddings
    (id, message_id, content_hash, embedding, embedding_model, dims, status, created_at, updated_at)
    VALUES (${randomUUID()}::uuid, ${old.id}::uuid, 'synthetic-history', ${literal}::vector,
      'commercial-fixture', ${EMBEDDING_DIMENSIONS}, 'indexed', NOW(), NOW())`)
  const reader = { organizationId: s.organizationId, teamId: s.teamId, userId: s.insiderId }
  const oldRow = await prisma.message.findUniqueOrThrow({ where: { id: old.id }, include: messageInclude })
  for (const next of ['limited', 'outage', 'full'] as const) {
    standing = next
    const results = await searchMessages(prisma, { ...reader, query: canary, mode: 'semantic',
      embeddingModel: 'commercial-fixture', queryEmbedding: vector })
    assert.ok(results.some(row => row.id === recent.id))
    assert.equal(results.some(row => row.id === old.id), next === 'full')
    assert.ok(!results.some(row => row.id === foreign.id), 'full company history still preserves the selected team')
    const feed = await listThreadMessages(prisma, s.threadId, { organizationId: s.organizationId,
      teamId: s.teamId, viewerUserId: s.insiderId })
    assert.ok(feed.data.some(row => row.id === recent.id))
    assert.equal(feed.data.some(row => row.id === old.id), next === 'full')
    const direct = () => mapMessageRecordWithAttachments(prisma, oldRow, { ...reader, channelId: s.channelId })
    if (next === 'full') assert.equal((await direct()).content, old.content)
    else await assert.rejects(direct(), {
      code: next === 'outage' ? 'HISTORY_ACCESS_UNAVAILABLE' : 'HISTORY_NOT_AVAILABLE',
    })
    const retained = await prisma.message.findUniqueOrThrow({ where: { id: old.id } })
    assert.equal(retained.content, old.content)
    assert.equal(retained.createdAt.toISOString(), old.createdAt.toISOString())
    assert.equal(retained.deletedAt, null)
  }
})

databaseTest('old waiting cards remain stored and parked until source history is restored', async t => {
  const prisma = new PrismaClient()
  const s = await seedWaitingCard(prisma)
  t.after(async () => {
    delete (globalThis as unknown as Record<string, unknown>).__commercialHistoryRead
    await cleanupWaitingCard(prisma, s)
    await prisma.$disconnect()
  })
  const oldAt = new Date(Date.now() - 30 * 24 * 60 * 60_000)
  await prisma.message.update({ where: { id: s.cardMessage.id }, data: { createdAt: oldAt } })
  const words = await prisma.message.create({ data: { threadId: s.thread.id, role: 'user',
    userId: s.user.id, content: 'jo, pojďme pokračovat' } })
  const channel = { ...s.channel, members: [{}] }
  const reader = { cardId: s.card.id, organizationId: s.organization.id, teamId: s.team.id, userId: s.user.id }
  for (const kind of ['limited', 'unavailable', 'full'] as const) {
    const policy = kind === 'full' ? { kind, since: null, validUntil: new Date(Date.now() + 60_000) }
      : { kind, since: new Date(Date.now() - 14 * 24 * 60 * 60_000) }
    ;(globalThis as unknown as Record<string, unknown>).__commercialHistoryRead = async () => policy
    if (kind === 'full') assert.deepEqual((await loadReadableCard(prisma, reader))?.spec, s.card.spec)
    else await assert.rejects(loadReadableCard(prisma, reader), {
      code: kind === 'unavailable' ? 'HISTORY_ACCESS_UNAVAILABLE' : 'HISTORY_NOT_AVAILABLE',
    })
    const historyPolicy = await prepareChatCardHistory(prisma, channel, [s.agent], s.thread.id)
    const answered = await prisma.$transaction(tx => answerWaitingCardInChat(tx, {
      channel, channelAgents: [s.agent], historyPolicy, messageId: words.id,
      threadId: s.thread.id, userId: s.user.id,
    }))
    assert.equal(Boolean(answered), kind === 'full')
    const stored = await prisma.agentCard.findUniqueOrThrow({ where: { id: s.card.id } })
    assert.equal(stored.status, kind === 'full' ? 'resolved' : 'open')
    assert.deepEqual(stored.spec, s.card.spec)
    assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: s.cardMessage.id } })).createdAt.getTime(),
      oldAt.getTime())
    assert.equal((await prisma.run.findUniqueOrThrow({ where: { id: s.run.id } })).status,
      kind === 'full' ? 'completed' : 'waiting_input')
  }
})
