import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import { EMBEDDING_DIMENSIONS, type AuthorizedActionContext, type EntitySearchResponse } from '@nessie/schemas'

import { registerSearchRoutes } from '../src/routes/search.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * A person finds exactly the messages they may read: a message with a
 * disclosure basis is a hit when the thread read would show it to them in
 * full (`personMessageBasisAdmission`), decided inside every candidate query.
 *
 * Team A has #general (public: Ada, Ben, Fern) and #board (protected: Ada).
 * The Reporter agent's reply in #general was built from #board, so it carries
 * #board as its basis: Ada reads it, Ben (in #general, not #board) does not.
 * Ada shared it with Fern. A second #board reply was "shared" with Fern by
 * Ben, who cannot read it himself, so that grant lifts nothing. Dev is in team
 * B only. The weekly snapshot has an empty basis, as a destination-owned post
 * does. Louder twins whose basis names a person outside the room are hidden
 * from everyone here.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const MODEL = 'test-message-basis-embed'
const unit = (...weights: [number, number][]): number[] => {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  for (const [index, weight] of weights) vector[index] = weight
  const norm = Math.hypot(...vector)
  return vector.map((value) => value / norm)
}
const QUERY_VECTOR = unit([5, 1])
const LOUD = 'rounding drift rounding drift rounding drift rounding drift'

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID().slice(0, 8)
  const people = ['Ada', 'Ben', 'Fern', 'Dev']
  const users = await Promise.all(people.map((name) => prisma.user.create({
    data: { displayName: `${name} ${suffix}`, email: `${name.toLowerCase()}-${suffix}@message-basis.test` } })))
  const [ada, ben, fern, dev] = users as [typeof users[0], typeof users[0], typeof users[0], typeof users[0]]
  const org = await prisma.organization.create({ data: { name: `message-basis-${suffix}` } })
  await prisma.organizationMember.createMany({ data: users.map((user) => ({
    organizationId: org.id, userId: user.id, role: 'member' as const })) })
  const teamWith = async (name: string, memberIds: string[]) => {
    const home = await prisma.project.create({ data: { organizationId: org.id, name: `${name} home` } })
    const team = await prisma.team.create({ data: { name, projectId: home.id } })
    await prisma.project.update({ where: { id: home.id }, data: { teamId: team.id } })
    await prisma.teamMember.createMany({ data: memberIds.map((userId) => ({ teamId: team.id, userId })) })
    return { team, home }
  }
  const a = await teamWith(`A ${suffix}`, [ada.id, ben.id, fern.id])
  const b = await teamWith(`B ${suffix}`, [dev.id])
  const room = async (team: typeof a, label: string, visibility: 'public' | 'protected', memberIds: string[]) => {
    const channel = await prisma.channel.create({ data: {
      organizationId: org.id, teamId: team.team.id, projectId: team.home.id, label, slug: `${label}-${suffix}`,
      visibility, members: { create: memberIds.map((userId) => ({ userId })) },
    } })
    return { channel, thread: await prisma.thread.create({ data: { channelId: channel.id } }) }
  }
  const general = await room(a, 'general', 'public', [ada.id, ben.id, fern.id])
  const board = await room(a, 'board', 'protected', [ada.id])
  const sibling = await room(b, 'sibling', 'public', [dev.id])
  const reporter = await prisma.agent.create({ data: { name: 'Reporter', organizationId: org.id, teamId: a.team.id } })

  let clock = Date.parse('2026-12-01T09:00:00Z')
  const post = async (where: { thread: { id: string } }, content: string, extra: {
    basis?: { scopeType: string; scopeId: string }[]; sourceChannelId?: string; vector?: number[]
  } = {}) => {
    clock += 1000
    const created = await prisma.message.create({ data: {
      threadId: where.thread.id, role: 'assistant', agentId: reporter.id, onBehalfOfUserId: ada.id,
      content, createdAt: new Date(clock),
      ...(extra.basis
        ? { basisScopes: { create: extra.basis.map((scope) => ({ organizationId: org.id, ...scope })) } }
        : {}),
      ...(extra.sourceChannelId ? { disclosureSources: { create: {
        organizationId: org.id, sourceAuthorUserId: ada.id, sourceChannelId: extra.sourceChannelId,
      } } } : {}),
    } })
    if (extra.vector) {
      await prisma.$executeRawUnsafe(`INSERT INTO message_embeddings
        (id, message_id, content_hash, embedding, embedding_model, dims, status, updated_at)
        VALUES (gen_random_uuid(), $1::uuid, 'fixture', $2::vector, $3, $4, 'indexed', now())`,
      created.id, `[${extra.vector.join(',')}]`, MODEL, EMBEDDING_DIMENSIONS)
    }
    return created.id
  }
  const fromBoard = { basis: [{ scopeType: 'channel', scopeId: board.channel.id }], sourceChannelId: board.channel.id }
  const reply = await post(general, 'The quarterly kestrelbrief is ready', fromBoard)
  const second = await post(general, 'The second kestrelsecond figure', fromBoard)
  const weekly = await post(general, 'Weekly snapshot: kestrelweekly totals are in')
  await post(sibling, 'Sibling kestrelbrief echo', { basis: [{ scopeType: 'channel', scopeId: sibling.channel.id }] })
  const readable: string[] = []
  for (let i = 0; i < 3; i += 1) {
    readable.push(await post(general, `Invoice rounding drift case ${i}`, { vector: unit([5, 1], [6, 1]) }))
  }
  const twins: string[] = []
  for (let i = 0; i < 3; i += 1) {
    twins.push(await post(general, LOUD, { vector: QUERY_VECTOR, basis: [{ scopeType: 'user', scopeId: dev.id }] }))
  }
  // Ada, who reads #board, shares the reply with Fern; Ben, who does not, "shares" the second.
  await prisma.disclosureGrant.create({ data: {
    organizationId: org.id, messageId: reply, grantedByUserId: ada.id, audienceKind: 'user', audienceId: fern.id,
  } })
  await prisma.disclosureGrant.create({ data: {
    organizationId: org.id, messageId: second, grantedByUserId: ben.id, audienceKind: 'user', audienceId: fern.id,
  } })

  const actor = (userId: string, teamId: string): AuthorizedActionContext => ({
    actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    tenant: { organizationId: org.id, projectId: null, teamId },
    actionContext: { requestId: randomUUID() },
  }) as AuthorizedActionContext
  const cleanup = async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } })
  }
  return { ada, ben, fern, dev, teamA: a.team, teamB: b.team, general, board, reply, second, weekly, readable, twins,
    actor, cleanup }
}

dbTest('a person finds a message with a basis exactly when they may read it', async (t) => {
  const prisma = new PrismaClient()
  const w = await seed(prisma)
  let current = w.actor(w.ada.id, w.teamA.id)
  const app = Fastify({ logger: false })
  registerSearchRoutes(app, {
    prisma,
    authSecret: 'message-basis-test-secret',
    personDisplays: createLivePersonDisplayResolver(),
    requireActorContext: () => current,
    requireUserActor: () => true,
    sharedModelClient: { embeddingModel: MODEL, embed: async () => QUERY_VECTOR },
  } as unknown as RouteDeps)
  t.after(async () => {
    await app.close()
    await w.cleanup()
    await prisma.$disconnect()
  })

  const search = async (as: AuthorizedActionContext, params: Record<string, string>) => {
    current = as
    const response = await app.inject({ method: 'GET', url: `/api/v1/messaging/search?${new URLSearchParams(params)}` })
    assert.equal(response.statusCode, 200, response.body)
    return (response.json() as { data: EntitySearchResponse }).data
  }
  const inRoom = async (as: AuthorizedActionContext, params: Record<string, string>) => {
    current = as
    const response = await app.inject({ method: 'GET',
      url: `/api/v1/messaging/channels/${w.general.channel.id}/messages/search?${new URLSearchParams(params)}` })
    assert.equal(response.statusCode, 200, response.body)
    return (response.json() as { data: { id: string; snippet: string }[] }).data
  }
  /** The ids one person's two searches return for a query. */
  const found = async (as: AuthorizedActionContext, query: string) => ({
    global: (await search(as, { query, kinds: 'message' })).hits.map((hit) => hit.card.ref.id),
    inChannel: (await inRoom(as, { query })).map((row) => row.id),
  })
  const ada = () => w.actor(w.ada.id, w.teamA.id)
  const ben = () => w.actor(w.ben.id, w.teamA.id)
  const fern = () => w.actor(w.fern.id, w.teamA.id)
  const dev = () => w.actor(w.dev.id, w.teamB.id)

  await t.test('the reader the basis names finds the reply, by both searches', async () => {
    assert.deepEqual(await found(ada(), 'kestrelbrief'), { global: [w.reply], inChannel: [w.reply] })
    const hit = (await search(ada(), { query: 'kestrelbrief', kinds: 'message' })).hits[0]
    assert.equal(hit?.passage?.text, 'The quarterly kestrelbrief is ready')
  })

  await t.test('a member of the room who does not read the source finds nothing, not even a snippet', async () => {
    assert.deepEqual(await found(ben(), 'kestrelbrief'), { global: [], inChannel: [] })
    const raw = JSON.stringify([await search(ben(), { query: 'kestrelbrief quarterly', kinds: 'message' }),
      await inRoom(ben(), { query: 'quarterly' })])
    assert.ok(!raw.includes('kestrelbrief is ready'), raw)
  })

  await t.test('a person in another team finds nothing of it', async () => {
    const result = await search(dev(), { query: 'kestrelbrief', kinds: 'message' })
    assert.ok(!result.hits.some((hit) => hit.card.ref.id === w.reply))
    assert.ok(!JSON.stringify(result).includes('quarterly kestrelbrief'))
  })

  await t.test('a live share from a reader lifts it; one from a person who cannot read it does not', async () => {
    assert.deepEqual(await found(fern(), 'kestrelbrief'), { global: [w.reply], inChannel: [w.reply] })
    assert.deepEqual(await found(fern(), 'kestrelsecond'), { global: [], inChannel: [] })
    await prisma.disclosureGrant.updateMany({ where: { messageId: w.reply }, data: { revokedAt: new Date() } })
    assert.deepEqual(await found(fern(), 'kestrelbrief'), { global: [], inChannel: [] })
  })

  await t.test('a post with an empty basis is found by the room as before', async () => {
    for (const reader of [ada(), ben(), fern()]) {
      assert.deepEqual(await found(reader, 'kestrelweekly'), { global: [w.weekly], inChannel: [w.weekly] })
    }
    assert.deepEqual((await search(dev(), { query: 'kestrelweekly', kinds: 'message' })).hits, [])
  })

  await t.test('hidden rows with a basis change nothing, by words or by meaning', async () => {
    // A continuation is sealed afresh on every answer: compare that there is one, not its bytes.
    const sealedNext = (result: EntitySearchResponse) => ({ ...result, next: result.next ? 'sealed' : null })
    const answers = async () => {
      const out: Record<string, unknown> = {}
      for (const [name, reader] of [['ada', ada], ['ben', ben]] as const) {
        out[`${name} hybrid`] = sealedNext(await search(reader(), { query: 'rounding drift', kinds: 'message',
          limit: '2', mode: 'hybrid' }))
        out[`${name} meaning`] = sealedNext(await search(reader(), { query: 'zzqdrifting', kinds: 'message',
          limit: '2', mode: 'hybrid' }))
        out[`${name} in-channel`] = await inRoom(reader(), { query: 'rounding drift', limit: '2', mode: 'semantic' })
      }
      return out
    }
    const withHidden = await answers()
    assert.ok(!JSON.stringify(withHidden).includes('rounding drift rounding'))
    assert.equal((withHidden['ada meaning'] as EntitySearchResponse).hits.length, 2)
    await prisma.message.deleteMany({ where: { id: { in: w.twins } } })
    assert.deepEqual(await answers(), withHidden)
  })
})
