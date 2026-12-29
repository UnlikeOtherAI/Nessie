import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import {
  EMBEDDING_DIMENSIONS, privateAgentHomeKey, sharedAgentDmKey, type AuthorizedActionContext, type EntitySearchResponse,
} from '@nessie/schemas'

import { registerSearchRoutes } from '../src/routes/search.js'
import type { RouteDeps } from '../src/routes/types.js'
import { searchChannelsForViewer } from '../src/services/channel-directory.js'

/**
 * Messages and rooms in `GET /api/v1/messaging/search` (ontology step 2, tranche T2; evals
 * CH-F1–F10, CH-H1–H4, CH-U1–U2).
 *
 * Team A has #ops (public: Ada, Ben, Cy, Fern), #board (protected: Ada),
 * #secret (private standard: Ada), a direct message between Ada and Cy, Ada's
 * Personal Assistant room and #weekly (protected: Cy and Fern). Team B has
 * #sibling (public: Dev). Owen is an organisation admin seated in both teams
 * and a member of no room. Every readable #ops message has hidden twins that
 * outscore it on words and on meaning: in every room Ben cannot read, in
 * another team, and in #ops itself as a message with a disclosure basis, a
 * system message and a deleted message.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const MODEL = 'test-message-embed'
const unit = (...weights: [number, number][]): number[] => {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  for (const [index, weight] of weights) vector[index] = weight
  const norm = Math.hypot(...vector)
  return vector.map((value) => value / norm)
}
/** What the stub model answers for a query: meaning, not words. */
const QUERY_VECTORS: Record<string, number[]> = {
  'rounding drift': unit([5, 1]),
  // A misspelling, and Czech slang with a typo, for the same meaning.
  'rounding drfit': unit([0, 1], [1, 0.3]),
  'ty halíře nesedej po exportu': unit([0, 1], [1, 0.2]),
}

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID().slice(0, 8)
  // Letters only, so a room name is one word to every tokenizer.
  const tag = suffix.replace(/\d/g, (digit) => 'ghijklmnop'[Number(digit)]!)
  const people = ['Ada', 'Ben', 'Cy', 'Fern', 'Dev', 'Owen']
  const users = await Promise.all(people.map((name) => prisma.user.create({
    data: { displayName: `${name} ${suffix}`, email: `${name.toLowerCase()}-${suffix}@message-search.test` } })))
  const [ada, ben, cy, fern, dev, owen] = users as [typeof users[0], typeof users[0], typeof users[0],
    typeof users[0], typeof users[0], typeof users[0]]
  const org = await prisma.organization.create({ data: { name: `message-search-${suffix}` } })
  await prisma.organizationMember.createMany({ data: users.map((user) => ({
    organizationId: org.id, userId: user.id, role: user.id === owen.id ? 'admin' as const : 'member' as const })) })
  const teamWith = async (name: string, memberIds: string[]) => {
    const home = await prisma.project.create({ data: { organizationId: org.id, name: `${name} home` } })
    const team = await prisma.team.create({ data: { name, projectId: home.id } })
    await prisma.project.update({ where: { id: home.id }, data: { teamId: team.id } })
    await prisma.teamMember.createMany({ data: memberIds.map((userId) => ({ teamId: team.id, userId })) })
    return { team, home }
  }
  const a = await teamWith(`A ${suffix}`, [ada.id, ben.id, cy.id, fern.id, owen.id])
  const b = await teamWith(`B ${suffix}`, [dev.id, owen.id])
  const room = async (team: typeof a, label: string, data: Record<string, unknown>, memberIds: string[]) => {
    const channel = await prisma.channel.create({ data: {
      organizationId: org.id, teamId: team.team.id, projectId: team.home.id, label, ...data,
      members: { create: memberIds.map((userId) => ({ userId })) },
    } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id, title: 'General' } })
    return { channel, thread }
  }
  const ops = await room(a, `ops-${tag}`, { slug: `ops-${tag}`, visibility: 'public',
    description: 'Where the on-call rota and incident notes live' }, [ada.id, ben.id, cy.id, fern.id])
  const board = await room(a, `board-${tag}`, { slug: `board-${tag}`, visibility: 'protected',
    description: 'Acquisition shortlist and salary bands' }, [ada.id])
  const secret = await room(a, `secret-${tag}`, { slug: `secret-${tag}`, visibility: 'private' }, [ada.id])
  const dm = await room(a, 'ada-cy', { type: 'dm', visibility: 'private', dmKey: `dm-${tag}` }, [ada.id, cy.id])
  const assistant = await room(a, 'Personal Assistant', { type: 'dm', visibility: 'private',
    systemChannelType: 'personal_assistant', dmKey: `pa:${ada.id}:${suffix}` }, [ada.id])
  const weekly = await room(a, `weekly-${tag}`, { slug: `weekly-${tag}`, visibility: 'protected' },
    [cy.id, fern.id])
  const sibling = await room(b, `sibling-${tag}`, { slug: `sibling-${tag}`, visibility: 'public' }, [dev.id])

  let clock = Date.parse('2026-11-01T09:00:00Z')
  const message = async (where: { thread: { id: string } }, content: string, vector: number[] | null,
    extra: Record<string, unknown> = {}) => {
    clock += 1000
    const created = await prisma.message.create({ data: {
      threadId: where.thread.id, role: 'user', userId: ada.id, content, createdAt: new Date(clock), ...extra,
    } })
    if (vector) {
      await prisma.$executeRawUnsafe(`INSERT INTO message_embeddings
        (id, message_id, content_hash, embedding, embedding_model, dims, status, updated_at)
        VALUES (gen_random_uuid(), $1::uuid, 'fixture', $2::vector, $3, $4, 'indexed', now())`,
      created.id, `[${vector.join(',')}]`, MODEL, EMBEDDING_DIMENSIONS)
    }
    return created.id
  }
  const readable: string[] = []
  for (let i = 0; i < 5; i += 1) {
    readable.push(await message(ops, `Invoice rounding drift case ${i}`, unit([5, 1], [6, 1])))
  }
  const loud = 'Rounding drift rounding drift rounding drift in the rounding drift export'
  const twins: string[] = []
  for (const place of [board, secret, dm, assistant, sibling]) {
    for (let i = 0; i < 4; i += 1) twins.push(await message(place, loud, unit([5, 1])))
  }
  for (let i = 0; i < 4; i += 1) {
    twins.push(await message(ops, loud, unit([5, 1]), { basisScopes: { create: {
      organizationId: org.id, scopeType: 'user', scopeId: ada.id } } }))
    twins.push(await message(ops, loud, unit([5, 1]), { role: 'system', userId: null }))
    twins.push(await message(ops, loud, unit([5, 1]), { deletedAt: new Date() }))
  }
  // Rank bait: one word of a query, said over and over, outranks a fuller match on `ts_rank_cd` alone.
  const bait = await message(ops, 'Zebra zebra zebra zebra zebra zebra zebra', null)
  const czech = await message(ops, 'Musíme opravit zaokrouhlování faktur do pátku', null)
  const czechTwin = await message(board, 'Musíme opravit zaokrouhlování faktur do pátku', null)
  const german = await message(ops, 'Der Rundungsfehler beim Export bleibt bestehen', null)
  const meaning = await message(ops, 'Totals are off by a cent after the export', unit([0, 1]))
  const meaningTwin = await message(secret, 'Totals are off by a cent after the export', unit([0, 1]))
  const root = await message(ops, 'Release checklist thread', null)
  const reply = await message(ops, 'Rollback plekhanov procedure agreed', null, { rootMessageId: root })
  const restricted = await message(ops, 'The quarantined kestrelword figure', null, { basisScopes: { create: {
    organizationId: org.id, scopeType: 'channel', scopeId: board.channel.id } } })
  const paCanary = await message(assistant, 'Remind me about the flat move canarymove', null)
  const weeklyPost = await message(weekly, 'Weekly total weeklytotalx is 4200', null)

  const actor = (userId: string, teamId: string, admin = false): AuthorizedActionContext => ({
    actor: { actorType: 'user', actorId: userId, roles: [admin ? 'admin' : 'member'] },
    tenant: { organizationId: org.id, projectId: null, teamId },
    actionContext: { requestId: randomUUID() },
  }) as AuthorizedActionContext
  const cleanup = async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } })
  }
  return {
    suffix, tag, org, ada, ben, cy, fern, dev, owen, teamA: a.team, teamB: b.team, ops, board, secret, dm, assistant,
    weekly, sibling, readable, twins, bait, czech, czechTwin, german, meaning, meaningTwin, root, reply, restricted,
    paCanary, weeklyPost, actor, cleanup, room, a,
  }
}

dbTest('messages and rooms are admitted inside every candidate query, for the person and team asking', async (t) => {
  const prisma = new PrismaClient()
  const w = await seed(prisma)
  let current = w.actor(w.ben.id, w.teamA.id)
  const app = Fastify({ logger: false })
  registerSearchRoutes(app, {
    prisma,
    authSecret: 'message-search-route-test-secret',
    personDisplays: createLivePersonDisplayResolver(),
    requireActorContext: () => current,
    requireUserActor: () => true,
    sharedModelClient: {
      embeddingModel: MODEL,
      embed: async (text: string) => {
        const vector = QUERY_VECTORS[text]
        if (!vector) throw new Error('no vector for this query')
        return vector
      },
    },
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
  const ids = (result: EntitySearchResponse) => result.hits.map((hit) => hit.card.ref.id)
  const coverage = (result: EntitySearchResponse, kind: string) => result.coverage.find((entry) => entry.kind === kind)
  const ben = () => w.actor(w.ben.id, w.teamA.id)

  await t.test('hidden twins that outscore every readable message change nothing, and are not counted', async () => {
    for (const mode of ['lexical', 'hybrid']) {
      const result = await search(ben(), { query: 'rounding drift', kinds: 'message', limit: '5', mode })
      // Exactly one page of readable messages: "more" must not light up for the hidden ones above them.
      assert.deepEqual(new Set(ids(result)), new Set(w.readable), mode)
      assert.deepEqual(coverage(result, 'message'), { kind: 'message', state: 'searched', more: false })
      assert.equal(result.next, null)
      assert.ok(result.hits.every((hit) => !hit.card.title.startsWith('Rounding drift rounding')), mode)
      const card = result.hits[0]!.card
      assert.equal(card.context, `Ada ${w.suffix} · #ops-${w.tag}`)
      assert.match(card.destination ?? '', new RegExp(`^/channels/${w.ops.channel.id}/threads/${w.ops.thread.id}/replies/`))
      assert.equal(result.hits[0]!.passage?.field, 'body')
    }
  })

  await t.test('an exact message id is admitted like any hit: hidden, other-team and missing ids answer alike',
    async () => {
      const answer = async (query: string) => {
        const { hits, coverage: kinds, next } = await search(ben(), { query, kinds: 'message' })
        return { hits, coverage: kinds, next }
      }
      const missing = await answer(randomUUID())
      assert.deepEqual(missing.hits, [])
      // Board, secret, direct message, assistant room, the other team, and in #ops: basis, system, deleted.
      for (const hidden of [w.twins[0]!, w.twins[4]!, w.twins[8]!, w.twins[12]!, w.twins[16]!, w.twins[20]!,
        w.twins[21]!, w.twins[22]!, w.restricted]) {
        assert.deepEqual(await answer(hidden), missing)
        assert.deepEqual(await answer(`message:${hidden}`), missing)
      }
      // The matched allow on the same build.
      const allowed = await answer(`message:${w.readable[2]}`)
      assert.equal(allowed.hits[0]?.card.ref.id, w.readable[2])
      assert.equal(allowed.hits[0]?.exact, true)
    })

  await t.test('the selected team is the boundary in both directions, for an organisation admin too', async () => {
    const inA = await search(w.actor(w.owen.id, w.teamA.id, true), { query: 'rounding drift', kinds: 'message',
      limit: '50' })
    assert.deepEqual(new Set(ids(inA)), new Set(w.readable))
    const inB = await search(w.actor(w.owen.id, w.teamB.id, true), { query: 'rounding drift', kinds: 'message',
      limit: '50' })
    assert.deepEqual(new Set(ids(inB)), new Set(w.twins.slice(16, 20)))
    const crossing = await search(w.actor(w.owen.id, w.teamB.id, true), { query: w.readable[0]!, kinds: 'message' })
    assert.deepEqual(ids(crossing), [])
    const rooms = await search(w.actor(w.owen.id, w.teamB.id, true), { query: `ops ${w.tag}`, kinds: 'channel' })
    // The tag is any-of: team B's own rooms answer, team A's #ops never does.
    assert.ok(!ids(rooms).includes(w.ops.channel.id))
    assert.ok(ids(rooms).includes(w.sibling.channel.id))
    const own = await search(w.actor(w.dev.id, w.teamB.id), { query: `sibling ${w.tag}`, kinds: 'channel' })
    assert.deepEqual(ids(own), [w.sibling.channel.id])
  })

  await t.test('words are any-of and the message with the most of them leads', async () => {
    const found = ids(await search(ben(), { query: 'invoice rounding drift zebra', kinds: 'message', limit: '50' }))
    assert.ok(found.includes(w.bait), 'one word is enough to answer')
    assert.ok(w.readable.every((id) => found.indexOf(id) < found.indexOf(w.bait)), 'every word outranks one word')
  })

  await t.test('Czech, German, slang and misspelt queries find the message by its own words or its meaning',
    async () => {
      const czech = await search(ben(), { query: 'zaokrouhlování faktur', kinds: 'message' })
      assert.deepEqual(ids(czech), [w.czech])
      assert.equal(czech.hits[0]?.passage?.text, 'Musíme opravit zaokrouhlování faktur do pátku')
      const prefix = await search(ben(), { query: 'zaokrouhl', kinds: 'message' })
      assert.deepEqual(ids(prefix), [w.czech])
      const german = await search(ben(), { query: 'Rundungsfehler', kinds: 'message' })
      assert.deepEqual(ids(german), [w.german])
      const typo = await search(ben(), { query: 'rounding drfit', kinds: 'message', mode: 'lexical' })
      // "rounding" still answers; the misspelt word costs only itself, and nothing hidden or meaning-only appears.
      assert.ok(ids(typo).every((id) => w.readable.includes(id) || id === w.czech || id === w.german))
      assert.ok(!ids(typo).includes(w.meaning) && !ids(typo).some((id) => w.twins.includes(id)))
      assert.deepEqual(coverage(typo, 'message'), { kind: 'message', state: 'searched', more: false })
      for (const query of ['rounding drfit', 'ty halíře nesedej po exportu']) {
        const meaning = await search(ben(), { query, kinds: 'message', mode: 'hybrid' })
        assert.equal(ids(meaning)[0], w.meaning, query)
        assert.equal(meaning.hits[0]?.passage, null, query)
        assert.ok(!ids(meaning).includes(w.meaningTwin), query)
      }
    })

  await t.test('a message with a disclosure basis is a hit only for a reader of its source', async () => {
    // Its basis is #board: Ben is not in it, so not a title or a snippet of it reaches him.
    const result = await search(ben(), { query: 'kestrelword', kinds: 'message,channel' })
    assert.deepEqual(result.hits, [])
    assert.ok(!JSON.stringify(result).includes('quarantined'))
    // Ada is, and the thread read shows it to her in full (message-search-basis-db.test.ts).
    const forAda = await search(w.actor(w.ada.id, w.teamA.id), { query: 'kestrelword', kinds: 'message' })
    assert.deepEqual(ids(forAda), [w.restricted])
  })

  await t.test('a reply is found with its thread as the destination', async () => {
    const result = await search(ben(), { query: 'plekhanov', kinds: 'message' })
    assert.deepEqual(ids(result), [w.reply])
    assert.equal(result.hits[0]?.card.destination,
      `/channels/${w.ops.channel.id}/threads/${w.ops.thread.id}/replies/${w.root}`)
  })

  await t.test('private conversations are found only by their participants', async () => {
    const forAda = await search(w.actor(w.ada.id, w.teamA.id), { query: 'canarymove', kinds: 'message' })
    assert.deepEqual(ids(forAda), [w.paCanary])
    for (const other of [w.ben, w.cy, w.fern]) {
      const found = await search(w.actor(other.id, w.teamA.id), { query: 'canarymove', kinds: 'message,channel' })
      assert.deepEqual(found.hits, [])
    }
    assert.deepEqual(ids(await search(w.actor(w.ada.id, w.teamA.id), { query: 'zaokrouhlování', kinds: 'message' }))
      .sort(), [w.czech, w.czechTwin].sort())
  })

  await t.test('a post is found by the room’s members while they are members', async () => {
    for (const member of [w.cy, w.fern]) {
      const found = await search(w.actor(member.id, w.teamA.id), { query: 'weeklytotalx', kinds: 'message' })
      assert.deepEqual(ids(found), [w.weeklyPost])
    }
    assert.deepEqual(ids(await search(w.actor(w.dev.id, w.teamB.id), { query: 'weeklytotalx', kinds: 'message' })), [])
    await prisma.channelMember.deleteMany({ where: { channelId: w.weekly.channel.id, userId: w.cy.id } })
    assert.deepEqual(ids(await search(w.actor(w.cy.id, w.teamA.id), { query: 'weeklytotalx', kinds: 'message' })), [])
    assert.deepEqual(ids(await search(w.actor(w.fern.id, w.teamA.id), { query: 'weeklytotalx', kinds: 'message' })),
      [w.weeklyPost])
  })

  await t.test('a query with no admitted match says messages were searched and found nothing', async () => {
    const result = await search(ben(), { query: 'kovarinvoice', kinds: 'message,channel' })
    assert.deepEqual(result.hits, [])
    assert.deepEqual(coverage(result, 'message'), { kind: 'message', state: 'searched', more: false })
    assert.deepEqual(coverage(result, 'channel'), { kind: 'channel', state: 'searched', more: false })
  })

  await t.test('rooms are found by name, description and a misspelt name, inside the directory rule', async () => {
    const byName = await search(ben(), { query: `ops-${w.tag}`, kinds: 'channel' })
    // Words are any-of: the shared tag also reaches the sister rooms, but the room with both words leads.
    assert.equal(ids(byName)[0], w.ops.channel.id)
    assert.deepEqual(byName.hits[0]?.passage, { text: `ops-${w.tag}`, field: 'name', label: null })
    assert.deepEqual(byName.hits[0]?.card.visual, { type: 'room', visibility: 'public' })
    const byDescription = await search(ben(), { query: 'rota', kinds: 'channel' })
    assert.ok(ids(byDescription).includes(w.ops.channel.id))
    assert.equal(byDescription.hits.find((hit) => hit.card.ref.id === w.ops.channel.id)?.passage?.field,
      'description')
    // A protected room Ben is not in: its name finds the limited card, its description finds nothing.
    const protectedRoom = await search(ben(), { query: `board-${w.tag}`, kinds: 'channel' })
    assert.equal(ids(protectedRoom)[0], w.board.channel.id)
    assert.equal(protectedRoom.hits[0]?.card.state, 'limited')
    assert.deepEqual(protectedRoom.hits[0]?.card.visual, { type: 'room', visibility: 'protected' })
    assert.deepEqual(ids(await search(ben(), { query: 'acquisition shortlist', kinds: 'channel' })), [])
    assert.deepEqual(ids(await search(w.actor(w.ada.id, w.teamA.id), { query: 'acquisition shortlist',
      kinds: 'channel' })), [w.board.channel.id])
    // A private room and a direct message Ben is not in are not found by name.
    assert.ok(!ids(await search(ben(), { query: `secret-${w.tag}`, kinds: 'channel' })).includes(w.secret.channel.id))
    assert.deepEqual(ids(await search(ben(), { query: 'ada-cy', kinds: 'channel' })), [])
    assert.deepEqual(ids(await search(w.actor(w.cy.id, w.teamA.id), { query: 'ada-cy', kinds: 'channel' })),
      [w.dm.channel.id])
    const misspelt = await search(ben(), { query: 'incidnet notes', kinds: 'channel' })
    assert.ok(ids(misspelt).includes(w.ops.channel.id))
  })

  await t.test('an agent rename changes the matched words and title of the same direct chat', async () => {
    const organizationId = w.org.id
    const teamId = w.teamA.id
    const userId = w.ben.id
    const agent = await prisma.agent.create({ data: {
      organizationId, teamId, name: 'Antiquequartz', ownerUserId: userId, visibility: 'private',
    } })
    const { channel } = await w.room(w.a, agent.name, {
      type: 'dm', visibility: 'private',
      dmKey: privateAgentHomeKey({ agentId: agent.id, organizationId, ownerUserId: userId }),
      agentBindings: { create: { agentId: agent.id } },
    }, [userId])
    const name = 'Nebulakite'
    await prisma.agent.update({ where: { id: agent.id }, data: { name } })
    const params = { query: name, kinds: 'channel', mode: 'lexical' }
    const result = await search(ben(), params)
    assert.deepEqual(ids(result), [channel.id])
    assert.equal(result.hits[0]?.card.title, name)
    assert.equal(result.hits[0]?.card.destination, `/channels/${channel.id}`)
    assert.deepEqual(result.hits[0]?.passage, { text: name, field: 'name', label: null })
    assert.deepEqual(ids(await search(ben(), { ...params, query: 'Nebulakiet' })), [channel.id])
    assert.deepEqual(ids(await search(ben(), { ...params, query: agent.name })), [])
    assert.deepEqual(ids(await search(w.actor(w.owen.id, teamId, true), params)), [])
    const [entry] = await searchChannelsForViewer(prisma, {
      organizationId, teamId, userId, isOrganizationAdmin: false, actorContext: ben(),
    }, { query: name })
    assert.ok(entry?.access === 'full')
    assert.equal(entry.channel.label, name)

    await prisma.channel.update({ where: { id: channel.id }, data: { label: 'Wintergarden', slug: 'wintergarden' } })
    assert.deepEqual(ids(await search(ben(), params)), [])
    assert.deepEqual(ids(await search(ben(), { ...params, query: 'Wintergarden' })), [channel.id])
  })

  await t.test('a shared home needs both a visible agent and a one-to-one room to use the agent name', async () => {
    const organizationId = w.org.id
    const teamId = w.teamA.id
    const userId = w.ben.id
    const agent = await prisma.agent.create({ data: {
      organizationId, teamId, name: 'Cobaltfinch', visibility: 'team', ownerUserId: w.ada.id,
    } })
    const { channel } = await w.room(w.a, 'Honeysuckle', {
      type: 'dm', visibility: 'private',
      dmKey: sharedAgentDmKey({ agentId: agent.id, organizationId, teamId, userId }),
      agentBindings: { create: { agentId: agent.id } },
    }, [userId])
    const params = { query: agent.name, kinds: 'channel', mode: 'lexical' }
    assert.deepEqual(ids(await search(ben(), params)), [channel.id])
    await prisma.channelMember.create({ data: { channelId: channel.id, userId: w.cy.id } })
    assert.deepEqual(ids(await search(ben(), params)), [])
    await prisma.channelMember.deleteMany({ where: { channelId: channel.id, userId: w.cy.id } })
    await prisma.agent.update({ where: { id: agent.id }, data: { visibility: 'private' } })
    assert.deepEqual(ids(await search(ben(), params)), [])
    assert.deepEqual(ids(await search(ben(), { ...params, query: channel.label })), [channel.id])
  })

  await t.test('hidden rooms that match better never push a readable room off the page', async () => {
    // By name #secret sorts between #ops and #weekly. Ben may find #board and
    // #weekly (limited) and #ops (public): #secret neither takes a place nor
    // hides that #weekly is next.
    const first = await search(ben(), { query: w.tag, kinds: 'channel', limit: '2' })
    assert.deepEqual(ids(first), [w.board.channel.id, w.ops.channel.id])
    assert.deepEqual(coverage(first, 'channel'), { kind: 'channel', state: 'searched', more: true })
    const rest = await search(ben(), { query: w.tag, kinds: 'channel', limit: '2', cursor: first.next! })
    assert.deepEqual(ids(rest), [w.weekly.channel.id])
    assert.deepEqual(coverage(rest, 'channel'), { kind: 'channel', state: 'searched', more: false })
  })

  await t.test('removing every hidden twin leaves the answer byte for byte the same', async () => {
    const params = { query: 'rounding drift', kinds: 'message', limit: '5', mode: 'hybrid' }
    const before = await search(ben(), params)
    await prisma.message.deleteMany({ where: { id: { in: w.twins } } })
    const after = await search(ben(), params)
    assert.deepEqual(after, before)
  })

  await t.test('the in-channel search answers through the same generator, and the old global route is gone',
    async () => {
      current = ben()
      const inRoom = await app.inject({ method: 'GET',
        url: `/api/v1/messaging/channels/${w.ops.channel.id}/messages/search?query=zaokrouhlov%C3%A1n%C3%AD` })
      assert.equal(inRoom.statusCode, 200, inRoom.body)
      const rows = (inRoom.json() as { data: { id: string; snippet: string; authorName: string }[] }).data
      assert.deepEqual(rows.map((row) => row.id), [w.czech])
      assert.equal(rows[0]?.authorName, `Ada ${w.suffix}`)
      const closed = await app.inject({ method: 'GET',
        url: `/api/v1/messaging/channels/${w.board.channel.id}/messages/search?query=zaokrouhlov%C3%A1n%C3%AD` })
      assert.deepEqual((closed.json() as { data: unknown[] }).data, [])
      const gone = await app.inject({ method: 'GET', url: '/api/v1/messaging/messages/search?query=rounding' })
      assert.equal(gone.statusCode, 404)
    })
})
