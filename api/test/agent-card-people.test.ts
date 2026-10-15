import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { UoaRosterRejectedError } from '@nessie/team-admin'
import { presentAgentCard, loadReadableCard, type LoadedAgentCard } from '../src/services/agent-cards.js'
import { MessageAuthorDisplayError, type MessageAuthorDisplayDeps } from '../src/services/message-author-display.js'
import { cleanupWaitingCard, seedWaitingCard } from './agent-card-waiting-fixture.js'

const organizationId = randomUUID()
const viewerId = randomUUID()
const personId = randomUUID()
const threadId = randomUUID()
const identity = { subject: 'original-viewer', organizationId: 'original-org',
  teamId: 'original-team', tokenVersion: 4 }
const card = (overrides: Partial<LoadedAgentCard> = {}): LoadedAgentCard => ({
  id: randomUUID(), organizationId, threadId, messageId: randomUUID(),
  agent: { id: randomUUID(), name: 'Agent' }, respondentUserIds: [personId],
  expiresAt: null, status: 'open', resolvedByUserId: null, resolvedAt: null,
  resolvedActionKey: null, responseMessageId: null, resolutionValues: null,
  resolutionOwnAnswers: null, secretOutcomes: null, browserLogin: null,
  spec: { schemaVersion: 1, title: 'Question', blocks: [{ type: 'text', markdown: 'Choose an answer' }],
    actions: [{ key: 'done', label: 'Done', style: 'primary', submits: true }] },
  ...overrides,
}) as LoadedAgentCard

const fake = (local = false): PrismaClient => ({
  thread: { findMany: async () => [{ id: threadId,
    channel: { organizationId, organization: { externalOrgId: local ? null : identity.organizationId } } }] },
  user: { findMany: async ({ where, select }: {
    where: { id: { in: string[] } }; select: Record<string, boolean>
  }) => {
    if (!local) assert.deepEqual(Object.keys(select).sort(), ['id', 'uoaSub'])
    return where.id.in.map((id) => ({ id, uoaSub: local ? null : id === viewerId ? identity.subject : 'original-person',
      displayName: 'Legacy copied person', avatarUrl: null, avatarAttachmentId: null }))
  } },
  productAccountLink: { findUnique: async () => { assert.fail('latest account link cannot supply original proof') } },
}) as unknown as PrismaClient

const canonical = (name: string | null): MessageAuthorDisplayDeps => ({ readDisplay: async (input) => {
  assert.deepEqual(input.identity, identity)
  assert.equal(input.externalOrgId, identity.organizationId)
  assert.equal(input.subject, 'original-person')
  return { id: input.subject, name, deleted: false }
} })

test('card waiting labels use canonical people while respondent IDs retain actionability', async () => {
  const source = card({ respondentUserIds: [personId, personId] })
  let reads = 0
  const deps = canonical('Přejmenovaný člověk')
  const view = await presentAgentCard(fake(), source, viewerId, { uoaIdentity: identity,
    deps: { readDisplay: async (input) => { reads += 1; return deps.readDisplay!(input) } } })
  assert.deepEqual(view?.waitingFor, ['Přejmenovaný člověk', 'Přejmenovaný člověk'])
  assert.equal(reads, 1)
  assert.equal(view?.action, 'none')
  assert.deepEqual(source.respondentUserIds, [personId, personId])
  assert.equal(JSON.stringify(view).includes('Legacy copied person'), false)
  const own = await presentAgentCard(fake(), card({ respondentUserIds: [viewerId] }), viewerId,
    { uoaIdentity: identity,
      deps: { readDisplay: async (input) => ({ id: input.subject, name: null, deleted: false }) } })
  assert.equal(own?.action, 'respond')
  assert.deepEqual(own?.waitingFor, [])
})

test('card resolution and chat answer retain the resolver ID with nullable canonical labels', async () => {
  const source = card({ status: 'resolved', resolvedByUserId: personId, resolvedActionKey: 'done',
    resolvedAt: new Date('2026-10-14T12:00:00Z') })
  const view = await presentAgentCard(fake(), source, viewerId, { uoaIdentity: identity, deps: canonical(null) })
  assert.equal(view?.resolution?.byUserId, personId)
  assert.equal(view?.resolution?.byName, null)
  assert.deepEqual(view?.waitingFor, [])
  const chat = await presentAgentCard(fake(), { ...source, resolvedActionKey: null, responseMessageId: randomUUID() },
    viewerId, { uoaIdentity: identity, deps: canonical('Former member') })
  assert.equal(chat?.chatAnswer?.byName, 'Former member')
  assert.equal(chat?.resolution, null)
})

test('missing card people stay neutral; viewer refusal and outage remain failed reads', async () => {
  const missing = await presentAgentCard(fake(), card(), viewerId, { uoaIdentity: identity,
    deps: { readDisplay: async () => { throw new UoaRosterRejectedError('missing target', 404) } } })
  assert.deepEqual(missing?.waitingFor, [])
  for (const status of [403, 503] as const) {
    await assert.rejects(presentAgentCard(fake(), card(), viewerId, { uoaIdentity: identity,
      deps: { readDisplay: async () => { throw new UoaRosterRejectedError('sensitive upstream detail', status) } } }),
    (error: unknown) => error instanceof MessageAuthorDisplayError && error.statusCode === status
      && !error.message.includes('sensitive'))
  }
  await assert.rejects(presentAgentCard(fake(), card(), viewerId),
    (error: unknown) => error instanceof MessageAuthorDisplayError && error.statusCode === 403)
})

test('local no-IdP cards retain locally owned waiting and resolver names', async () => {
  const deps: MessageAuthorDisplayDeps = { readDisplay: async () => { assert.fail('local profile cannot call UOA') } }
  assert.deepEqual((await presentAgentCard(fake(true), card(), viewerId, { deps }))?.waitingFor, ['Legacy copied person'])
  const resolved = await presentAgentCard(fake(true), card({ status: 'resolved', resolvedByUserId: personId,
    resolvedActionKey: 'done' }), viewerId, { deps })
  assert.equal(resolved?.resolution?.byName, 'Legacy copied person')
  assert.equal(resolved?.resolution?.byUserId, personId)
})

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('real legacy card rows keep product facts while canonical waiting and resolution names change', async () => {
  const prisma = new PrismaClient()
  const seed = await seedWaitingCard(prisma, {})
  try {
    const loaded = await loadReadableCard(prisma, { cardId: seed.card.id, organizationId: seed.organization.id,
      teamId: seed.team.id, userId: seed.user.id })
    assert.ok(loaded)
    assert.equal(Object.hasOwn(loaded, 'resolvedBy'), false)
    const original = { ...identity, subject: `card-person-${seed.user.id}`, organizationId: `card-org-${seed.organization.id}` }
    await prisma.organization.update({ where: { id: seed.organization.id },
      data: { externalOrgId: original.organizationId } })
    await prisma.user.update({ where: { id: seed.user.id }, data: { uoaSub: original.subject, displayName: 'Stale card name' } })
    let name: string | null = 'Aktuální jméno'
    const people = { uoaIdentity: original, deps: { readDisplay: async (input: Parameters<
      NonNullable<MessageAuthorDisplayDeps['readDisplay']>>[0]) => {
      assert.deepEqual(input.identity, original)
      assert.equal(input.externalOrgId, original.organizationId)
      assert.equal(input.subject, original.subject)
      return { id: input.subject, name, deleted: false }
    } } }
    const open = await presentAgentCard(prisma, loaded, seed.user.id, people)
    assert.deepEqual(open?.waitingFor, ['Aktuální jméno'])
    assert.equal(open?.action, 'respond')
    const resolved = await prisma.agentCard.update({ where: { id: loaded.id }, data: {
      status: 'resolved', resolvedByUserId: seed.user.id, resolvedActionKey: 'send', resolvedAt: new Date(),
    } })
    name = null
    const view = await presentAgentCard(prisma, { ...loaded, ...resolved }, seed.user.id, people)
    assert.equal(view?.resolution?.byName, null)
    assert.equal(view?.resolution?.byUserId, seed.user.id)
    assert.equal(view?.messageId, seed.cardMessage.id)
    assert.equal(view?.threadId, seed.thread.id)
    assert.equal((await prisma.user.findUniqueOrThrow({ where: { id: seed.user.id } })).displayName, 'Stale card name')
    assert.equal((await prisma.message.findUniqueOrThrow({ where: { id: seed.cardMessage.id } })).content, 'Business expenses')
  } finally {
    await cleanupWaitingCard(prisma, seed)
    await prisma.$disconnect()
  }
})
