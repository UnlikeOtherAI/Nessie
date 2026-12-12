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
 * A person's message searches (`GET /api/v1/messaging/search` and the in-channel search)
 * admit exactly the threads the conversation reads admit: the one thread rule
 * (`resolveMessageThreadAdmission`, `@nessie/team-admin`), applied inside every
 * candidate query, before the limit.
 *
 * Team A has #snapshots (public: Petra and Quinn), Petra's private agent's
 * thread in it, the mailbox room of Petra's private agent (Quinn still listed
 * in it, the stale participation the mailbox's reader rule overrules), a
 * dashboard's chat (Petra, a member of the dashboard's project, may read the
 * dashboard; Quinn may not), and a deleted public room.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const MODEL = 'test-message-thread-rule-embed'
const unit = (...weights: [number, number][]): number[] => {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  for (const [index, weight] of weights) vector[index] = weight
  const norm = Math.hypot(...vector)
  return vector.map((value) => value / norm)
}
const QUERY_VECTOR = unit([5, 1])

/** One word per thread, none inside another. */
const WORD = {
  snapshots: 'heronneedle',
  privateAgentPublic: 'aardvarkneedle',
  privateMail: 'flamingoneedle',
  dashboardChat: 'gazelleneedle',
  deleted: 'dolphinneedle',
} as const
type Key = keyof typeof WORD
const HIDDEN = ['privateAgentPublic', 'privateMail', 'dashboardChat', 'deleted'] as const
const LOUD = 'rounding drift rounding drift rounding drift rounding drift'

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID().slice(0, 8)
  const [petra, quinn] = await Promise.all(['Petra', 'Quinn'].map((name) => prisma.user.create({
    data: { displayName: `${name} ${suffix}`, email: `${name.toLowerCase()}-${suffix}@thread-rule.test` } })))
  const org = await prisma.organization.create({ data: { name: `thread-rule-${suffix}` } })
  await prisma.organizationMember.createMany({ data: [petra!, quinn!].map((user) => ({
    organizationId: org.id, userId: user.id, role: 'member' as const })) })
  const home = await prisma.project.create({ data: { organizationId: org.id, name: `A home ${suffix}` } })
  const team = await prisma.team.create({ data: { name: `A ${suffix}`, projectId: home.id } })
  await prisma.project.update({ where: { id: home.id }, data: { teamId: team.id } })
  await prisma.teamMember.createMany({ data: [petra!, quinn!].map((user) => ({ teamId: team.id, userId: user.id })) })
  await prisma.projectMember.create({ data: { projectId: home.id, userId: petra!.id } })

  const room = (label: string, data: Record<string, unknown>, members: string[]) => prisma.channel.create({ data: {
    organizationId: org.id, teamId: team.id, projectId: home.id, label, slug: `${label}-${suffix}`, ...data,
    members: { create: members.map((userId) => ({ userId })) },
  } })
  const snapshots = await room('snapshots', { visibility: 'public' }, [petra!.id, quinn!.id])
  const privateMailRoom = await room('petra-private-mail', { systemChannelType: 'agent_email', visibility: 'private' },
    [petra!.id, quinn!.id])
  const dashboard = await prisma.dashboard.create({ data: {
    organizationId: org.id, projectId: home.id, title: 'Weekly numbers', createdByType: 'user', createdBy: petra!.id,
  } })
  const dashboardChat = await room('weekly-numbers', { dashboardId: dashboard.id, visibility: 'public' },
    [petra!.id, quinn!.id])
  const deleted = await room('deleted', { visibility: 'public', deletedAt: new Date() }, [petra!.id, quinn!.id])

  const privateAgent = await prisma.agent.create({ data: {
    name: 'Petra private', organizationId: org.id, teamId: team.id, visibility: 'private', ownerUserId: petra!.id,
  } })
  // The dashboard's chat is held by a system agent nobody has a home with.
  const designer = await prisma.agent.create({ data: {
    name: 'Dashboard Designer', organizationId: org.id, systemManaged: true,
  } })
  const privateMailbox = await prisma.agentMailbox.create({ data: {
    organizationId: org.id, agentId: privateAgent.id, teamId: team.id, principalUserId: petra!.id,
    address: `${randomUUID()}@agents.test`, channelId: privateMailRoom.id,
  } })
  const threads = {
    snapshots: await prisma.thread.create({ data: { channelId: snapshots.id } }),
    privateAgentPublic: await prisma.thread.create({ data: { channelId: snapshots.id, agentId: privateAgent.id } }),
    privateMail: await prisma.thread.create({ data: { channelId: privateMailRoom.id } }),
    dashboardChat: await prisma.thread.create({ data: { channelId: dashboardChat.id, agentId: designer.id } }),
    deleted: await prisma.thread.create({ data: { channelId: deleted.id } }),
  }
  await prisma.emailConversation.create({ data: {
    organizationId: org.id, mailboxId: privateMailbox.id, subject: 'Doctor', threadId: threads.privateMail.id,
    lastMessageAt: new Date(),
  } })

  let clock = Date.parse('2026-12-01T09:00:00Z')
  const message = async (key: Key, content: string, vector: number[] | null) => {
    clock += 1000
    const created = await prisma.message.create({ data: {
      threadId: threads[key].id, role: 'user', userId: petra!.id, content, createdAt: new Date(clock),
    } })
    if (vector) {
      await prisma.$executeRawUnsafe(`INSERT INTO message_embeddings
        (id, message_id, content_hash, embedding, embedding_model, dims, status, updated_at)
        VALUES (gen_random_uuid(), $1::uuid, 'fixture', $2::vector, $3, $4, 'indexed', now())`,
      created.id, `[${vector.join(',')}]`, MODEL, EMBEDDING_DIMENSIONS)
    }
    return created.id
  }
  for (const key of Object.keys(WORD) as Key[]) await message(key, `${WORD[key]} said by Petra`, null)
  const readable: string[] = []
  for (let i = 0; i < 3; i += 1) readable.push(await message('snapshots', `Invoice rounding drift case ${i}`,
    unit([5, 1], [6, 1])))
  // Louder twins exactly on the query vector, in every thread Quinn may not read.
  for (const key of HIDDEN) for (let i = 0; i < 3; i += 1) await message(key, LOUD, QUERY_VECTOR)

  const actor = (userId: string): AuthorizedActionContext => ({
    actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    tenant: { organizationId: org.id, projectId: null, teamId: team.id },
    actionContext: { requestId: randomUUID() },
  }) as AuthorizedActionContext
  const cleanup = async () => {
    await prisma.agentMailbox.deleteMany({ where: { id: privateMailbox.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: [petra!.id, quinn!.id] } } })
  }
  return {
    petra: petra!, quinn: quinn!, privateAgent, rooms: { snapshots, privateMailRoom, dashboardChat, deleted },
    threads, readable, actor, cleanup,
  }
}

dbTest('a person\'s message searches admit only the threads their conversation reads admit', async (t) => {
  const prisma = new PrismaClient()
  const w = await seed(prisma)
  let current = w.actor(w.quinn.id)
  const app = Fastify({ logger: false })
  registerSearchRoutes(app, {
    prisma,
    authSecret: 'message-thread-rule-test-secret',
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
  const inRoom = async (as: AuthorizedActionContext, channelId: string, params: Record<string, string>) => {
    current = as
    const response = await app.inject({ method: 'GET',
      url: `/api/v1/messaging/channels/${channelId}/messages/search?${new URLSearchParams(params)}` })
    assert.equal(response.statusCode, 200, response.body)
    return (response.json() as { data: { id: string; snippet: string }[] }).data
  }
  const roomOf: Record<Key, string> = {
    snapshots: w.rooms.snapshots.id, privateAgentPublic: w.rooms.snapshots.id,
    privateMail: w.rooms.privateMailRoom.id, dashboardChat: w.rooms.dashboardChat.id, deleted: w.rooms.deleted.id,
  }
  /** What one reader's two searches find for one thread's word. */
  const finds = async (as: AuthorizedActionContext, key: Key) => ({
    global: JSON.stringify((await search(as, { query: WORD[key], kinds: 'message' })).hits).includes(WORD[key]),
    inChannel: JSON.stringify(await inRoom(as, roomOf[key], { query: WORD[key] })).includes(WORD[key]),
  })

  await t.test('Quinn finds none of the threads her conversation reads refuse', async () => {
    const leaks: string[] = []
    for (const key of HIDDEN) {
      const found = await finds(w.actor(w.quinn.id), key)
      for (const [entry, leaked] of Object.entries(found)) {
        console.log(`# leak-table person (Quinn) | ${entry === 'global' ? 'GET /api/v1/messaging/search' : 'in-channel'} | ${key}`
          + ` | ${leaked ? 'LEAKS' : 'refused'}`)
        if (leaked) leaks.push(`${entry} ${key}`)
      }
    }
    assert.deepEqual(leaks, [])
    assert.deepEqual(await finds(w.actor(w.quinn.id), 'snapshots'), { global: true, inChannel: true })
  })

  await t.test('their owner finds her private agent\'s thread and her mailbox\'s conversation', async () => {
    for (const key of ['privateAgentPublic', 'privateMail'] as const) {
      assert.deepEqual(await finds(w.actor(w.petra.id), key), { global: true, inChannel: true }, key)
    }
  })

  await t.test('a dashboard\'s chat is searched inside the chat, by those who may read the dashboard', async () => {
    // The global search leaves every integrated chat out; the chat's own search is its dashboard's.
    assert.deepEqual(await finds(w.actor(w.petra.id), 'dashboardChat'), { global: false, inChannel: true })
    assert.deepEqual(await finds(w.actor(w.quinn.id), 'dashboardChat'), { global: false, inChannel: false })
  })

  await t.test('hidden twins that outscore the readable lines change nothing, by words or by meaning', async () => {
    const rawAnswers = async () => ({
      hybrid: await search(w.actor(w.quinn.id), { query: 'rounding drift', kinds: 'message', limit: '2',
        mode: 'hybrid' }),
      meaning: await search(w.actor(w.quinn.id), { query: 'zzqdrifting', kinds: 'message', limit: '2',
        mode: 'hybrid' }),
      inChannel: await inRoom(w.actor(w.quinn.id), w.rooms.snapshots.id, { query: 'rounding drift', limit: '2',
        mode: 'semantic' }),
    })
    // A continuation is sealed afresh on every answer: compare that there is one, not its bytes.
    const sealedNext = (result: EntitySearchResponse) => ({ ...result, next: result.next ? 'sealed' : null })
    const answers = async () => {
      const raw = await rawAnswers()
      return { ...raw, hybrid: sealedNext(raw.hybrid), meaning: sealedNext(raw.meaning) }
    }
    const withHidden = await answers()
    assert.equal(withHidden.hybrid.hits.length, 2)
    assert.equal(withHidden.meaning.hits.length, 2)
    assert.ok(withHidden.meaning.hits.every((hit) => w.readable.includes(hit.card.ref.id)))
    assert.deepEqual(withHidden.hybrid.coverage.find((entry) => entry.kind === 'message'),
      { kind: 'message', state: 'searched', more: true })
    assert.ok(!JSON.stringify(withHidden).includes('rounding drift rounding'))

    await prisma.thread.deleteMany({ where: { id: { in: HIDDEN.map((key) => w.threads[key].id) } } })
    assert.deepEqual(await answers(), withHidden)
  })

  await t.test('a restored room is searched again', async () => {
    const restored = await prisma.channel.create({ data: {
      organizationId: w.rooms.deleted.organizationId, teamId: w.rooms.deleted.teamId,
      projectId: w.rooms.deleted.projectId, label: 'restored', slug: `restored-${randomUUID()}`,
      visibility: 'public', deletedAt: new Date(),
    } })
    const thread = await prisma.thread.create({ data: { channelId: restored.id } })
    await prisma.message.create({ data: { threadId: thread.id, role: 'user', userId: w.petra.id,
      content: 'kiwineedle said by Petra' } })
    const kiwi = async () => ({
      global: (await search(w.actor(w.quinn.id), { query: 'kiwineedle', kinds: 'message' })).hits.length,
      inChannel: (await inRoom(w.actor(w.quinn.id), restored.id, { query: 'kiwineedle' })).length,
    })
    assert.deepEqual(await kiwi(), { global: 0, inChannel: 0 })
    await prisma.channel.update({ where: { id: restored.id }, data: { deletedAt: null } })
    assert.deepEqual(await kiwi(), { global: 1, inChannel: 1 })
  })
})
