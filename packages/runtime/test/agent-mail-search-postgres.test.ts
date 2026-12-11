import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { generatorSetOf, searchEntities, type SearchContinuationCodec, type SearchViewer } from '@nessie/retrieval'
import { EMBEDDING_DIMENSIONS, type EntitySearchMode } from '@nessie/schemas'

import { agentMailSourceHash } from '../src/agent-mail-source.js'
import { createAgentMailSearchGenerator, searchAgentMailboxes, type AgentMailReach } from '../src/agent-mail-search.js'
import { listReadableAgentMailboxIds } from '../src/agent-mailbox-access.js'

/**
 * Agent mail in the shared search (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, evals ML-F, ML-H).
 *
 * Team A has Reed, a team agent bound to a room Ada and Ben are in, and Ivo,
 * Ada's private agent. Team B has Bram. Owen is an organisation admin in both
 * teams. Every readable message in Reed's Inbox has hidden twins that outscore
 * it on words and meaning: in Ivo's and Bram's mailboxes, and in Reed's own
 * Spam, Quarantine, Screening and deleted mail.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
const MODEL = 'agent-mail-search-test'
const unit = (...weights: [number, number][]): number[] => {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  for (const [index, weight] of weights) vector[index] = weight
  const norm = Math.hypot(...vector)
  return vector.map((value) => value / norm)
}
/** What the stub model answers for a query: meaning, not words. */
const QUERY_VECTORS: Record<string, number[]> = {
  'delivery promise': unit([3, 1]),
  'delivry promis': unit([0, 1], [1, 0.3]),
}
const codec: SearchContinuationCodec = {
  seal: (payload) => Buffer.from(JSON.stringify(payload)).toString('base64url'),
  open: (token) => JSON.parse(Buffer.from(token, 'base64url').toString('utf8')) as unknown,
}

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID().slice(0, 8)
  const users = await Promise.all(['Ada', 'Ben', 'Dev', 'Owen'].map((name) => prisma.user.create({
    data: { displayName: `${name} ${suffix}`, email: `${name.toLowerCase()}-${suffix}@agent-mail-search.test` } })))
  const [ada, ben, dev, owen] = users as [typeof users[number], typeof users[number], typeof users[number],
    typeof users[number]]
  const org = await prisma.organization.create({ data: { name: `agent-mail-search-${suffix}` } })
  await prisma.organizationMember.createMany({ data: [
    ...[ada, ben, dev].map((user) => ({ organizationId: org.id, userId: user.id, role: 'member' as const })),
    { organizationId: org.id, userId: owen.id, role: 'admin' as const },
  ] })
  const teamWith = async (name: string, memberIds: string[]) => {
    const home = await prisma.project.create({ data: { organizationId: org.id, name: `${name} home` } })
    const team = await prisma.team.create({ data: { name, projectId: home.id } })
    await prisma.project.update({ where: { id: home.id }, data: { teamId: team.id } })
    await prisma.teamMember.createMany({ data: memberIds.map((userId) => ({ teamId: team.id, userId })) })
    return { team, home }
  }
  const a = await teamWith(`A ${suffix}`, [ada.id, ben.id, owen.id])
  const b = await teamWith(`B ${suffix}`, [dev.id, owen.id])
  const room = async (scope: typeof a, label: string, visibility: 'public' | 'private', memberIds: string[]) => {
    const channel = await prisma.channel.create({ data: { organizationId: org.id, teamId: scope.team.id,
      projectId: scope.home.id, label, slug: `${label.toLowerCase().replace(/\W+/g, '-')}-${randomUUID()}`, visibility } })
    if (memberIds.length) {
      await prisma.channelMember.createMany({ data: memberIds.map((userId) => ({ channelId: channel.id, userId })) })
    }
    return channel
  }
  const agentWithMailbox = async (scope: typeof a, name: string, input: {
    visibility: 'team' | 'private'; ownerUserId?: string; boundTo?: string; principalUserId?: string
  }) => {
    const agent = await prisma.agent.create({ data: { organizationId: org.id, teamId: scope.team.id, name,
      visibility: input.visibility, ...(input.ownerUserId ? { ownerUserId: input.ownerUserId } : {}) } })
    if (input.boundTo) await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: input.boundTo } })
    const backing = await room(scope, `${name} mail`, 'private', [])
    const mailbox = await prisma.agentMailbox.create({ data: { organizationId: org.id, agentId: agent.id,
      teamId: scope.team.id, channelId: backing.id, address: `${randomUUID()}@agent.test`,
      principalUserId: input.principalUserId ?? null } })
    return { agent, mailbox, channel: backing }
  }
  const reedRoom = await room(a, 'Supplier desk', 'private', [ada.id, ben.id])
  const reed = await agentWithMailbox(a, 'Reed', { visibility: 'team', boundTo: reedRoom.id })
  const ivo = await agentWithMailbox(a, 'Ivo', { visibility: 'private', ownerUserId: ada.id,
    principalUserId: ada.id })
  const bram = await agentWithMailbox(b, 'Bram', { visibility: 'team',
    boundTo: (await room(b, 'Sibling desk', 'public', [])).id })
  // The organisation's Personal Assistant: one agent, a mailbox per person.
  const assistant = await prisma.agent.create({ data: { organizationId: org.id, name: 'Personal Assistant',
    agentKind: 'personal_assistant', systemManaged: true, visibility: 'team', surfacePolicy: 'dm_only',
    delegationMode: 'act_as_requesting_user' } })
  const adaAssistantMail = await room(a, 'Ada assistant mail', 'private', [])
  const adaAssistant = { agent: assistant, channel: adaAssistantMail,
    mailbox: await prisma.agentMailbox.create({ data: { organizationId: org.id, agentId: assistant.id,
      teamId: a.team.id, channelId: adaAssistantMail.id, address: `${randomUUID()}@agent.test`,
      principalUserId: ada.id } }) }

  let minute = 0
  const message = async (box: typeof reed, subject: string, body: string, vector: number[] | null,
    extra: { folder?: string; deletedAt?: Date } = {}) => {
    const thread = await prisma.thread.create({ data: { channelId: box.channel.id } })
    const occurredAt = new Date(Date.UTC(2026, 11, 1, 9, minute += 1))
    const conversation = await prisma.emailConversation.create({ data: { organizationId: org.id,
      mailboxId: box.mailbox.id, subject, threadId: thread.id, lastMessageAt: occurredAt } })
    const created = await prisma.emailMessage.create({ data: { organizationId: org.id, mailboxId: box.mailbox.id,
      conversationId: conversation.id, direction: 'inbound', rfcMessageId: `<${randomUUID()}@test>`,
      fromAddress: 'supplier@example.test', fromName: 'Supplier', subject, textBody: body, snippet: body.slice(0, 80),
      occurredAt, folder: extra.folder ?? 'inbox', processingVersion: 1, ...(extra.deletedAt ? { deletedAt: extra.deletedAt } : {}) } })
    const sourceHash = agentMailSourceHash(subject, body)
    await prisma.$executeRawUnsafe(`INSERT INTO email_message_processing
      (message_id, version, extracted_text, source_hash, index_state) VALUES ($1::uuid, 1, $2, $3, 'indexed')`,
    created.id, body, sourceHash)
    if (vector) {
      await prisma.$executeRawUnsafe(`INSERT INTO email_message_chunks
        (message_id, chunk_index, version, source_hash, content, embedding, embedding_model)
        VALUES ($1::uuid, 0, 1, $2, $3, $4::vector, $5)`, created.id, sourceHash, body, `[${vector.join(',')}]`, MODEL)
    }
    return created.id
  }
  const loud = 'Delivery promise delivery promise delivery promise for the delivery promise canaryspam'
  const readable: string[] = []
  for (let i = 0; i < 5; i += 1) {
    readable.push(await message(reed, `Supplier delivery promise ${i}`, 'The supplier promised delivery by Tuesday.',
      unit([3, 1], [4, 1])))
  }
  const twins = [
    ...await Promise.all(Array.from({ length: 6 }, () => message(ivo, loud, loud, unit([3, 1])))),
    ...await Promise.all(Array.from({ length: 6 }, () => message(bram, loud, loud, unit([3, 1])))),
    ...await Promise.all(['spam', 'quarantine', 'screening'].flatMap((folder) =>
      Array.from({ length: 3 }, () => message(reed, loud, loud, unit([3, 1]), { folder })))),
    ...await Promise.all(Array.from({ length: 2 }, () => message(reed, loud, loud, unit([3, 1]),
      { deletedAt: new Date() }))),
    ...await Promise.all(Array.from({ length: 2 }, () => message(adaAssistant, loud, loud, unit([3, 1])))),
  ]
  // Rank bait: one of the words, said over and over, outranks a fuller match on `ts_rank_cd` alone.
  const bait = await message(reed, 'Tuesday tuesday tuesday', 'Tuesday tuesday tuesday tuesday tuesday tuesday.', null)
  const czech = await message(reed, 'Dodávka', 'Dodavatel slíbil dodání v úterý.', null)
  const czechTwin = await message(ivo, 'Dodávka', 'Dodavatel slíbil dodání v úterý.', null)
  const german = await message(reed, 'Lieferzusage', 'Die Lieferzusage gilt für Dienstag.', null)
  const meaning = await message(reed, 'Totals arrive late', 'The totals arrive a day late.', unit([0, 1]))
  const meaningTwin = await message(ivo, 'Totals arrive late', 'The totals arrive a day late.', unit([0, 1]))

  const viewer = (userId: string, teamId: string): SearchViewer => ({ organizationId: org.id, teamId, userId })
  const cleanup = async () => {
    await prisma.agentMailbox.deleteMany({ where: { organizationId: org.id } })
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } })
  }
  return { org, ada, ben, dev, owen, teamA: a.team, teamB: b.team, reed, ivo, bram, adaAssistant, reedRoom,
    readable, twins,
    bait, czech, czechTwin, german, meaning, meaningTwin, viewer, cleanup }
}

dbTest('agent mail admits every mailbox inside its query, for the person and the team asking', async (t) => {
  const prisma = new PrismaClient()
  const w = await seed(prisma)
  t.after(async () => {
    await w.cleanup()
    await prisma.$disconnect()
  })
  const reach = (viewer: SearchViewer): AgentMailReach => ({
    readableMailboxIds: () => listReadableAgentMailboxIds(prisma, viewer, { uoaConfigured: false }),
  })
  const search = (viewer: SearchViewer, query: string, mode: EntitySearchMode = 'lexical', limit = 5,
    readableReach = reach(viewer)) => searchEntities({
    viewer, request: { query, mode, kinds: ['mail_message'], limit },
    generators: generatorSetOf(createAgentMailSearchGenerator(prisma, readableReach)),
    embedQuery: async (text) => QUERY_VECTORS[text] ?? null, embeddingModel: MODEL, continuation: codec,
  })
  const ids = (result: Awaited<ReturnType<typeof search>>) => result.hits.map((hit) => hit.card.ref.id)
  const coverage = (result: Awaited<ReturnType<typeof search>>) =>
    result.coverage.find((entry) => entry.kind === 'mail_message')
  const ben = () => w.viewer(w.ben.id, w.teamA.id)

  await t.test('the reach is the mailboxes each person may read in the selected team', async () => {
    assert.deepEqual(await listReadableAgentMailboxIds(prisma, ben(), { uoaConfigured: false }), [w.reed.mailbox.id])
    assert.deepEqual(new Set(await listReadableAgentMailboxIds(prisma, w.viewer(w.ada.id, w.teamA.id),
      { uoaConfigured: false })), new Set([w.reed.mailbox.id, w.ivo.mailbox.id, w.adaAssistant.mailbox.id]))
    // An organisation admin reads the team's mail, never a person's private agent's.
    assert.deepEqual(await listReadableAgentMailboxIds(prisma, w.viewer(w.owen.id, w.teamA.id),
      { uoaConfigured: false }), [w.reed.mailbox.id])
    assert.deepEqual(await listReadableAgentMailboxIds(prisma, w.viewer(w.owen.id, w.teamB.id),
      { uoaConfigured: false }), [w.bram.mailbox.id])
    assert.deepEqual(await listReadableAgentMailboxIds(prisma, w.viewer(w.dev.id, w.teamA.id),
      { uoaConfigured: false }), [])
  })

  await t.test('hidden twins that outscore every readable message change nothing, and Spam is never quoted',
    async () => {
      for (const mode of ['lexical', 'hybrid'] as const) {
        const result = await search(ben(), 'delivery promise', mode)
        // Exactly one page of readable mail: "more" must not light up for the hidden mail above it.
        assert.deepEqual(new Set(ids(result)), new Set(w.readable), mode)
        assert.deepEqual(coverage(result), { kind: 'mail_message', state: 'searched', more: false })
        for (const hit of result.hits) {
          assert.equal(hit.card.state, 'inbox')
          assert.ok(!JSON.stringify(hit).includes('canaryspam'), mode)
          assert.equal(hit.card.destination, `/admin/agents/${w.reed.agent.id}/mailbox?conversation=`
            + `${hit.basis.conversationId}&message=${hit.card.ref.id}`)
          assert.equal(hit.basis.mailboxId, w.reed.mailbox.id)
        }
        assert.equal(result.hits[0]?.passage?.field, 'subject')
      }
    })

  await t.test('an exact id is admitted like any hit: hidden, other-team, Spam and missing ids answer alike',
    async () => {
      const answer = async (query: string) => {
        const { hits, coverage: kinds, next } = await search(ben(), query)
        return { hits, kinds, next }
      }
      const missing = await answer(randomUUID())
      assert.deepEqual(missing.hits, [])
      for (const hidden of [w.twins[0]!, w.twins[6]!, w.twins[12]!, w.twins[15]!, w.twins[18]!, w.twins[21]!,
        w.twins[23]!]) {
        assert.deepEqual(await answer(hidden), missing)
        assert.deepEqual(await answer(`mail_message:${hidden}`), missing)
      }
      // The matched allow on the same build: a readable id is found first, and marked exact.
      const allowed = await answer(`mail_message:${w.readable[2]}`)
      assert.equal(allowed.hits[0]?.card.ref.id, w.readable[2])
      assert.equal(allowed.hits[0]?.exact, true)
    })

  await t.test('the selected team is the boundary in both directions, for an organisation admin too', async () => {
    const inA = await search(w.viewer(w.owen.id, w.teamA.id), 'delivery promise', 'hybrid', 50)
    assert.ok(inA.hits.length > 0)
    assert.ok(inA.hits.every((hit) => hit.basis.mailboxId === w.reed.mailbox.id))
    const inB = await search(w.viewer(w.owen.id, w.teamB.id), 'delivery promise', 'hybrid', 50)
    assert.ok(inB.hits.length > 0)
    assert.ok(inB.hits.every((hit) => hit.basis.mailboxId === w.bram.mailbox.id))
    assert.deepEqual(ids(await search(w.viewer(w.dev.id, w.teamB.id), 'dodání')), [])
    // A team A message named exactly from team B answers as missing.
    assert.deepEqual(ids(await search(w.viewer(w.owen.id, w.teamB.id), w.readable[0]!)), [])
    // The query holds the team itself: a reach that wrongly named team B's mailbox still finds nothing there.
    const widened: AgentMailReach = { readableMailboxIds: async () => [w.reed.mailbox.id, w.bram.mailbox.id] }
    const fenced = await search(w.viewer(w.owen.id, w.teamA.id), 'delivery promise', 'hybrid', 50, widened)
    assert.ok(fenced.hits.length > 0)
    assert.ok(fenced.hits.every((hit) => hit.basis.mailboxId === w.reed.mailbox.id))
  })

  await t.test('a non-English query finds its message by its own words, with no language assumed', async () => {
    const czech = await search(ben(), 'dodání v úterý')
    assert.deepEqual(ids(czech), [w.czech])
    assert.match(czech.hits[0]?.passage?.text ?? '', /dodání/)
    assert.equal(czech.hits[0]?.passage?.field, 'body')
    assert.deepEqual(ids(await search(ben(), 'Lieferzusage Dienstag')), [w.german])
  })

  await t.test('a misspelled query is carried by the meaning arm, only for mail the person may read', async () => {
    const words = await search(ben(), 'delivry promis', 'lexical')
    // Words are any-of: the misspelt word costs itself, and "promis" still reaches the readable mail that says
    // "promise", never a hidden twin and never the message only its meaning reaches.
    assert.ok(ids(words).length > 0 && ids(words).every((id) => w.readable.includes(id)))
    assert.ok(!ids(words).includes(w.meaning))
    assert.deepEqual(coverage(words), { kind: 'mail_message', state: 'searched', more: false })
    const meaning = await search(ben(), 'delivry promis', 'hybrid')
    assert.equal(ids(meaning)[0], w.meaning)
    assert.equal(meaning.hits[0]?.passage, null)
    assert.ok(!ids(meaning).includes(w.meaningTwin))
  })

  await t.test('words are any-of and the message with the most of them leads', async () => {
    const found = ids(await search(ben(), 'delivery promise tuesday', 'lexical', 10))
    assert.ok(found.includes(w.bait), 'one word is enough to answer')
    assert.ok(w.readable.every((id) => found.indexOf(id) < found.indexOf(w.bait)), 'every word outranks one word')
  })

  await t.test('a revoked grant takes the mailbox out of the reach, and the card read asks again', async () => {
    assert.ok(ids(await search(ben(), 'delivery promise')).length > 0, 'the matched allow')
    // Revoked between the candidate read and the card read: nothing is materialised.
    let asked = 0
    const revokedMidway: AgentMailReach = {
      readableMailboxIds: async () => (asked += 1) === 1 ? [w.reed.mailbox.id] : [],
    }
    assert.deepEqual(ids(await search(ben(), 'delivery promise', 'lexical', 5, revokedMidway)), [])
    assert.equal(asked, 2)
    await prisma.channelMember.deleteMany({ where: { channelId: w.reedRoom.id, userId: w.ben.id } })
    assert.deepEqual(await listReadableAgentMailboxIds(prisma, ben(), { uoaConfigured: false }), [])
    assert.deepEqual(ids(await search(ben(), 'delivery promise', 'hybrid')), [])
    // Ada, still in the room, keeps reading it.
    assert.ok(ids(await search(w.viewer(w.ada.id, w.teamA.id), 'Supplier delivery')).length > 0)
  })

  await t.test('one mailbox page and tool use the same search and stamp what it returns', async () => {
    const hits = await searchAgentMailboxes(prisma, {
      viewer: w.viewer(w.ada.id, w.teamA.id),
      reach: { readableMailboxIds: async () => [w.ivo.mailbox.id] },
      query: 'dodání', limit: 20, embedQuery: async () => null, embeddingModel: MODEL,
    })
    assert.deepEqual(hits.map((hit) => hit.card.ref.id), [w.czechTwin])
    const source = await prisma.emailMessage.findUniqueOrThrow({ where: { id: w.czechTwin } })
    assert.deepEqual(hits[0]?.basis, { mailboxId: w.ivo.mailbox.id, conversationId: source.conversationId,
      sourceVersion: '1', sourceHash: agentMailSourceHash(source.subject, source.textBody) })
    assert.deepEqual(await searchAgentMailboxes(prisma, {
      viewer: w.viewer(w.ada.id, w.teamA.id), reach: { readableMailboxIds: async () => [w.ivo.mailbox.id] },
      query: '   ', limit: 20, embedQuery: async () => { throw new Error('no vector for an empty query') },
      embeddingModel: MODEL,
    }), [])
  })

  await t.test('removing every hidden twin leaves the answer byte for byte the same', async () => {
    // Owen, an organisation admin in team A, reads Reed's mail and none of the twins.
    const viewer = w.viewer(w.owen.id, w.teamA.id)
    const before = await search(viewer, 'delivery promise', 'hybrid')
    assert.deepEqual(new Set(ids(before)), new Set(w.readable))
    await prisma.emailMessage.deleteMany({ where: { id: { in: w.twins } } })
    const after = await search(viewer, 'delivery promise', 'hybrid')
    assert.deepEqual(after, before)
  })
})
