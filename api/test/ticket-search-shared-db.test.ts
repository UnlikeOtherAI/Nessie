import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { canUserReadRunDerivedRecord, runIsSearchSafe } from '@nessie/runtime'
import { EMBEDDING_DIMENSIONS, type AuthorizedActionContext, type EntitySearchResponse } from '@nessie/schemas'
import { listAccessibleProjectIds, searchProjectTasks, seedDefaultBoard } from '@nessie/team-admin'

import { registerSearchRoutes } from '../src/routes/search.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * Tickets' comments and custom field values in the shared search
 * (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md, tranche T1;
 * evals TK-F1–F10, TK-U1, TK-H1, TK-H5, TK-J8, O-H and O-U).
 *
 * Team A holds Work (Ada and Ben) and Secret (Ada only); team B holds Sibling
 * (Dev). Owen is an organisation admin in both teams. Every readable match has
 * hidden twins whose comments, field values and option labels outscore it: in
 * Secret, in Sibling, derived by a run in a private room, and archived.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip

const MODEL = 'test-embed'
const unit = (...weights: [number, number][]): number[] => {
  const vector = new Array<number>(EMBEDDING_DIMENSIONS).fill(0)
  for (const [index, weight] of weights) vector[index] = weight
  const norm = Math.hypot(...vector)
  return vector.map((value) => value / norm)
}
/** What the stub model answers for a query: meaning, not words. */
const QUERY_VECTORS: Record<string, number[]> = {
  'vouchr totls': unit([8, 1]),
  'checkout is busted fr': unit([7, 1]),
}
const TWIN = 'TWINCANARY'
const ROOM_CANARY = 'roomcanary'

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID().slice(0, 8)
  const users = await Promise.all(['Ada', 'Ben', 'Dev', 'Owen'].map((name) => prisma.user.create({
    data: { displayName: `${name} ${suffix}`, email: `${name.toLowerCase()}-${suffix}@ticket-search.test` } })))
  const [ada, ben, dev, owen] = users as [typeof users[number], typeof users[number], typeof users[number],
    typeof users[number]]
  const org = await prisma.organization.create({ data: { name: `ticket-search-${suffix}` } })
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
  const project = async (teamId: string, name: string, memberIds: string[]) => {
    const created = await prisma.project.create({ data: { organizationId: org.id, teamId, name } })
    await seedDefaultBoard(prisma, created)
    await prisma.projectMember.createMany({ data: memberIds.map((userId) => ({ projectId: created.id, userId })) })
    const board = await prisma.board.findFirstOrThrow({ where: { projectId: created.id, isDefault: true } })
    const field = async (name: string, type: 'text' | 'number' | 'select' | 'multi_select' | 'user',
      position: number, options: { id: string; label: string }[] = []) =>
      (await prisma.taskFieldDefinition.create({ data: { organizationId: org.id, projectId: created.id, name, type,
        position, options } })).id
    const fields = {
      customer: await field('Customer', 'text', 0),
      estimate: await field('Estimate', 'number', 1),
      area: await field('Area', 'select', 2, [{ id: 'opt-billing', label: 'Fakturace' },
        { id: 'opt-rounding', label: 'Rounding' }]),
      platforms: await field('Platforms', 'multi_select', 3, [{ id: 'opt-ios', label: 'iPhone' },
        { id: 'opt-android', label: 'Android' }]),
      reviewer: await field('Reviewer', 'user', 4),
    }
    return { ...created, board, fields }
  }
  const work = await project(a.team.id, 'Work', [ada.id, ben.id])
  const secret = await project(a.team.id, 'Secret', [ada.id])
  const sibling = await project(b.team.id, 'Sibling', [dev.id])

  // A run in a private room Ben is not in: what it derived is not his to find.
  const agent = await prisma.agent.create({ data: { name: 'Helper', visibility: 'team', organizationId: org.id,
    teamId: a.team.id } })
  const room = await prisma.channel.create({ data: { organizationId: org.id, teamId: a.team.id, projectId: a.home.id,
    label: 'Private room', slug: `private-${suffix}`, visibility: 'private' } })
  const run = await prisma.run.create({ data: { agentId: agent.id,
    threadId: (await prisma.thread.create({ data: { channelId: room.id } })).id, status: 'running' } })
  const runInRoom = async (data: Parameters<typeof prisma.channel.create>[0]['data'], memberIds: string[] = []) => {
    const created = await prisma.channel.create({ data: { organizationId: org.id, teamId: a.team.id,
      projectId: a.home.id, visibility: 'public', ...data } as Parameters<typeof prisma.channel.create>[0]['data'] })
    if (memberIds.length > 0) {
      await prisma.channelMember.createMany({ data: memberIds.map((userId) => ({ channelId: created.id, userId })) })
    }
    const produced = await prisma.run.create({ data: { agentId: agent.id,
      threadId: (await prisma.thread.create({ data: { channelId: created.id } })).id, status: 'running' } })
    return { channel: created, run: produced }
  }
  // A live ordinary public room of team A admits its basis-free run's tickets;
  // a public-stored DM, a system room, a sibling team's room and a deleted room do not.
  const ordinary = await runInRoom({ label: 'Ordinary', slug: `ordinary-${suffix}`, type: 'standard' })
  const dm = await runInRoom({ label: 'DM', slug: null, type: 'dm', dmKey: `dm-${suffix}` }, [ben.id])
  const systemRoom = await runInRoom({ label: 'System', slug: null, type: 'dm', visibility: 'private',
    systemChannelType: 'external_agent', dmKey: `extagent:${randomUUID()}` })
  const siblingRoom = await runInRoom({ label: 'Sibling public', slug: `sibling-${suffix}`, type: 'standard',
    projectId: b.home.id, teamId: b.team.id })
  const deletedRoom = await runInRoom({ label: 'Deleted', slug: `deleted-${suffix}`, type: 'standard',
    deletedAt: new Date() })

  type Extra = { runId?: string; archivedAt?: Date; purpose?: string; fieldValues?: Record<string, unknown> }
  const ticket = async (projectId: string, title: string, extra: Extra = {}, comments: string[] = [],
    vector: number[] | null = null) => {
    const created = await prisma.task.create({ data: { organizationId: org.id, projectId, title, ...extra } })
    for (const body of comments) {
      await prisma.taskComment.create({ data: { organizationId: org.id, taskId: created.id, authorUserId: ada.id,
        body } })
    }
    if (vector) {
      await prisma.$executeRawUnsafe(`INSERT INTO task_embeddings
        (id, task_id, content_hash, embedding, embedding_model, dims, status, updated_at)
        VALUES (gen_random_uuid(), $1::uuid, 'fixture', $2::vector, $3, $4, 'indexed', now())`,
      created.id, `[${vector.join(',')}]`, MODEL, EMBEDDING_DIMENSIONS)
    }
    return created.id
  }

  // The readable tickets, each found only through the place its words are in.
  const voucher = await ticket(work.id, 'Quarterly invoice export', {},
    ['The totals drift by one cent whenever a voucher applies.'], unit([8, 1]))
  const body = await ticket(work.id, 'Export cleanup', { purpose: 'Nightly reconciliation of the ledger.' })
  const customer = await ticket(work.id, 'Bakery account', { fieldValues: { [work.fields.customer]: 'Grünwald Bäckerei' } })
  const estimate = await ticket(work.id, 'Sized work', { fieldValues: { [work.fields.estimate]: 4711 } })
  const choice = await ticket(work.id, 'Area work', { fieldValues: { [work.fields.area]: 'opt-billing' } })
  const multi = await ticket(work.id, 'Platform work', { fieldValues: { [work.fields.platforms]: ['opt-ios'] } })
  const cyrillic = await ticket(work.id, 'Payment failure report', {}, ['Оплата не проходит с картой.'])
  const slang = await ticket(work.id, 'Checkout complaint', {}, ['ngl the checkout is totally borked lol'],
    unit([7, 1]))
  const reviewer = await ticket(work.id, 'Reviewed work', { fieldValues: { [work.fields.reviewer]: ada.id } })
  const deleted = await ticket(work.id, 'Comment gone', {})
  await prisma.taskComment.create({ data: { organizationId: org.id, taskId: deleted, authorUserId: ada.id,
    body: 'zombiemarker still in the row', deletedAt: new Date() } })
  const labelled = await ticket(work.id, 'Unlabelled words only', {})
  const label = await prisma.taskLabel.create({ data: { organizationId: org.id, projectId: work.id,
    boardId: work.board.id, name: 'frontendlabel', normalizedName: 'frontendlabel' } })
  const epic = await ticket(work.id, 'Payments overhaul', {})

  // A mirrored ticket, named by its provider key.
  const connection = await prisma.boardSourceConnection.create({ data: { organizationId: org.id,
    ownerUserId: ben.id, provider: 'linear', externalAccountId: `acct-${suffix}`, externalTenantId: `org-${suffix}` } })
  const source = await prisma.boardSource.create({ data: { organizationId: org.id, projectId: work.id,
    connectionId: connection.id, provider: 'linear', name: 'Engineering', container: { teamId: 'team-1' },
    containerKey: `team-${suffix}`, createdByUserId: ben.id } })
  const mirrored = await ticket(work.id, 'Webhook retries', {})
  await prisma.taskExternalLink.create({ data: { organizationId: org.id, sourceId: source.id, taskId: mirrored,
    externalId: `issue-${suffix}`, externalKey: 'ENG-77', externalUrl: 'https://linear.app/acme/issue/ENG-77',
    inboundFingerprint: 'fixture', outboundFingerprint: 'fixture' } })

  // One page of readable "rounding" matches: one in a comment, one in a field, one in a chosen option.
  const rounding = [
    await ticket(work.id, 'Case one', {}, ['Invoice rounding is off.']),
    await ticket(work.id, 'Case two', {}, ['Rounding again on the export.']),
    await ticket(work.id, 'Case three', { fieldValues: { [work.fields.customer]: 'Rounding Ltd' } }),
    await ticket(work.id, 'Case four', { fieldValues: { [work.fields.area]: 'opt-rounding' } }),
    await ticket(work.id, 'Case five', {}, ['A rounding question.']),
  ]
  // The dominating cluster: hidden twins that outscore every readable match, in every place words are read.
  const loud = `rounding rounding rounding ${TWIN} rounding voucher grünwald fakturace оплата borked 4711`
  const twinsIn = async (projectId: string, fields: typeof work.fields, extra: Extra = {}) => [
    await ticket(projectId, 'Hidden one', extra, [loud, loud], unit([8, 1])),
    await ticket(projectId, 'Hidden two', { ...extra, fieldValues: { [fields.customer]: loud, [fields.estimate]: 4711,
      [fields.area]: 'opt-rounding' } }, [], unit([7, 1])),
    await ticket(projectId, 'Hidden three', { ...extra, fieldValues: { [fields.area]: 'opt-billing',
      [fields.platforms]: ['opt-ios'] } }, [loud]),
  ]
  const twins = [
    ...await twinsIn(secret.id, secret.fields),
    ...await twinsIn(sibling.id, sibling.fields),
    ...await twinsIn(work.id, work.fields, { runId: run.id }),
    ...await twinsIn(work.id, work.fields, { archivedAt: new Date() }),
  ]
  const publicRoomTicket = await ticket(work.id, 'Ordinary room derived', { runId: ordinary.run.id },
    [`${ROOM_CANARY} publicroom`], unit([5, 1]))
  const nonPublicRoomTickets = [
    await ticket(work.id, 'DM derived', { runId: dm.run.id }, [`${ROOM_CANARY} dmroom`], unit([5, 1])),
    await ticket(work.id, 'System room derived', { runId: systemRoom.run.id }, [`${ROOM_CANARY} systemroom`], unit([5, 1])),
    await ticket(work.id, 'Sibling room derived', { runId: siblingRoom.run.id }, [`${ROOM_CANARY} siblingroom`], unit([5, 1])),
    await ticket(work.id, 'Deleted room derived', { runId: deletedRoom.run.id }, [`${ROOM_CANARY} deletedroom`], unit([5, 1])),
  ]

  const actor = (userId: string, teamId: string, admin = false): AuthorizedActionContext => ({
    actor: { actorType: 'user', actorId: userId, roles: [admin ? 'admin' : 'member'] },
    tenant: { organizationId: org.id, projectId: null, teamId },
    actionContext: { requestId: randomUUID() },
  }) as AuthorizedActionContext
  const cleanup = async () => {
    await prisma.organization.delete({ where: { id: org.id } })
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } })
  }
  return { org, ada, ben, dev, owen, teamA: a.team, teamB: b.team, work, secret, sibling, voucher, body, customer,
    estimate, choice, multi, cyrillic, slang, reviewer, deleted, labelled, label, epic, mirrored, rounding, twins,
    publicRoomTicket, nonPublicRoomTickets, ordinary, dm, systemRoom, siblingRoom, deletedRoom, actor, cleanup }
}

dbTest('comments and custom field values are in the ticket document, admitted inside every arm', async (t) => {
  const prisma = new PrismaClient()
  const w = await seed(prisma)
  let current = w.actor(w.ben.id, w.teamA.id)
  const app = Fastify({ logger: false })
  registerSearchRoutes(app, {
    prisma,
    authSecret: 'ticket-search-shared-test-secret',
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
  const ben = () => w.actor(w.ben.id, w.teamA.id)
  const ids = (result: EntitySearchResponse) => result.hits.map((hit) => hit.card.ref.id)
  const ticketCoverage = (result: EntitySearchResponse) => result.coverage.find((entry) => entry.kind === 'ticket')
  const only = async (query: string, mode = 'lexical') => search(ben(), { query, kinds: 'ticket', mode })

  await t.test('TK-F4: words only in a comment find the ticket, with the comment as the passage', async () => {
    const result = await only('voucher')
    assert.deepEqual(ids(result), [w.voucher])
    assert.deepEqual(result.hits[0]?.passage, { field: 'comment', label: null,
      text: 'The totals drift by one cent whenever a voucher applies.' })
    assert.deepEqual(ticketCoverage(result), { kind: 'ticket', state: 'searched', more: false })
  })

  await t.test('TK-F2: words only in the purpose find the ticket, quoted from the body', async () => {
    const result = await only('reconciliation')
    assert.deepEqual(ids(result), [w.body])
    assert.deepEqual(result.hits[0]?.passage, { field: 'body', label: null, text: 'Nightly reconciliation of the ledger.' })
  })

  await t.test('TK-F5: a text, a number, a choice and several choices, each passage naming its field', async () => {
    const cases: [string, string, string, string][] = [
      ['grünwald', w.customer, 'Customer', 'Grünwald Bäckerei'],
      ['4711', w.estimate, 'Estimate', '4711'],
      ['fakturace', w.choice, 'Area', 'Fakturace'],
      ['iphone', w.multi, 'Platforms', 'iPhone'],
    ]
    for (const [query, id, label, text] of cases) {
      const result = await only(query)
      assert.deepEqual(ids(result), [id], query)
      assert.deepEqual(result.hits[0]?.passage, { field: 'custom_field', label, text }, query)
    }
    // A person field holds an id, not a name: names are UOA's and are not searched.
    assert.deepEqual(ids(await only(w.ada.displayName.split(' ')[0]!)), [])
  })

  await t.test('a non-English, a slang and a misspelled query', async () => {
    assert.deepEqual(ids(await only('оплата')), [w.cyrillic], 'Cyrillic, in a comment')
    assert.deepEqual(ids(await only('Grünwald')), [w.customer], 'German, with its umlaut')
    assert.deepEqual(ids(await only('borked')), [w.slang], 'slang, in its own words')
    const slang = await only('checkout is busted fr', 'hybrid')
    assert.equal(ids(slang)[0], w.slang, 'slang, carried by meaning')
    const misspelled = await only('vouchr totls')
    assert.deepEqual(misspelled.hits, [], 'words alone do not guess')
    const meaning = await only('vouchr totls', 'hybrid')
    assert.equal(ids(meaning)[0], w.voucher, 'a misspelling, carried by meaning')
    assert.equal(meaning.hits[0]?.passage, null)
    for (const result of [slang, meaning]) assert.ok(!ids(result).some((id) => w.twins.includes(id)))
  })

  await t.test('TK-F3, TK-F8: an exact id and a pasted key lead; a mirrored card names its source', async () => {
    const key = await only('ENG-77')
    assert.equal(ids(key)[0], w.mirrored)
    assert.equal(key.hits[0]?.exact, true)
    assert.deepEqual(key.hits[0]?.passage, { field: 'external_key', label: null, text: 'ENG-77' })
    const words = await only('webhook')
    assert.deepEqual(ids(words), [w.mirrored])
    assert.match(words.hits[0]?.card.context ?? '', /^WOR-\d+ · Work · Linear ENG-77$/)
    const byId = await only(`ticket:${w.estimate}`)
    assert.deepEqual([ids(byId)[0], byId.hits[0]?.exact], [w.estimate, true])
  })

  await t.test('TK-F6, TK-F7: an epic by its name; a label is not a search target', async () => {
    assert.equal(ids(await only('overhaul'))[0], w.epic)
    await prisma.taskLabelLink.create({ data: { taskId: w.labelled, labelId: w.label.id } })
    const result = await only('frontendlabel')
    assert.deepEqual(result.hits, [])
    assert.deepEqual(ticketCoverage(result), { kind: 'ticket', state: 'searched', more: false })
  })

  await t.test('TK-U1, TK-F9: nothing matches, or only hidden twins match: searched, nothing, no more', async () => {
    for (const query of ['nonexistentwordxyz', TWIN.toLowerCase(), 'zombiemarker']) {
      const result = await only(query)
      assert.deepEqual(result.hits, [], query)
      assert.deepEqual(ticketCoverage(result), { kind: 'ticket', state: 'searched', more: false }, query)
      assert.equal(result.next, null)
    }
  })

  await t.test('TK-H1, O-H: hidden twins that outscore every arm change nothing and are never counted', async () => {
    for (const mode of ['lexical', 'hybrid']) {
      const page = await search(ben(), { query: 'rounding', kinds: 'ticket', limit: '5', mode })
      assert.deepEqual(new Set(ids(page)), new Set(w.rounding), mode)
      // Exactly one page of readable tickets: "more" must not light up for the hidden ones above them.
      assert.deepEqual(ticketCoverage(page), { kind: 'ticket', state: 'searched', more: false }, mode)
      assert.equal(page.next, null)
      // Restricted content is never a passage, a title or a context.
      assert.ok(!JSON.stringify(page).includes(TWIN), mode)
      assert.deepEqual(new Set(page.hits.map((hit) => hit.passage?.field)),
        new Set(['comment', 'custom_field']), mode)
    }
  })

  await t.test('run-derived tickets admit only a live standard public room of the selected team', async () => {
    assert.deepEqual(ids(await only('publicroom')), [w.publicRoomTicket])
    for (const [query, ticketId] of [
      ['dmroom', w.nonPublicRoomTickets[0]!],
      ['systemroom', w.nonPublicRoomTickets[1]!],
      ['siblingroom', w.nonPublicRoomTickets[2]!],
      ['deletedroom', w.nonPublicRoomTickets[3]!],
    ] as const) {
      const result = await only(query)
      assert.deepEqual(result.hits, [], query)
      assert.deepEqual(ticketCoverage(result), { kind: 'ticket', state: 'searched', more: false }, query)
      assert.deepEqual((await search(ben(), { query, kinds: 'ticket', mode: 'hybrid' })).hits, [])
      assert.deepEqual(ids(await only(ticketId)), [], 'exact id is denied too')
    }
    const meaning = await only(ROOM_CANARY, 'hybrid')
    assert.deepEqual(ids(meaning), [w.publicRoomTicket],
      'hidden rooms never crowd out the public room in the vector arm')
    const safe = (runId: string, teamId = w.teamA.id) =>
      runIsSearchSafe(prisma, { runId, organizationId: w.org.id, teamId, viewer: null })
    assert.equal(await safe(w.ordinary.run.id), true)
    for (const hidden of [w.dm, w.systemRoom, w.siblingRoom, w.deletedRoom]) {
      assert.equal(await safe(hidden.run.id), false)
    }
    // Even with team B selected, a ticket of team A's project derived in team B's room stays hidden.
    assert.equal(await safe(w.siblingRoom.run.id, w.teamB.id), true)
    assert.deepEqual(ids(await search(w.actor(w.dev.id, w.teamB.id), { query: 'siblingroom', kinds: 'ticket' })), [])
  })

  await t.test('exact ids: hidden, other-team and missing ids answer alike, with a matched allow', async () => {
    const answer = async (query: string) => {
      const { hits, coverage, next } = await search(ben(), { query, kinds: 'ticket' })
      return { hits, coverage, next }
    }
    const missing = await answer(randomUUID())
    assert.deepEqual(missing.hits, [])
    for (const hidden of [w.twins[0]!, w.twins[3]!, w.twins[6]!, w.twins[9]!]) {
      assert.deepEqual(await answer(hidden), missing)
      assert.deepEqual(await answer(`ticket:${hidden}`), missing)
    }
    const allowed = await answer(`ticket:${w.voucher}`)
    assert.deepEqual([allowed.hits[0]?.card.ref.id, allowed.hits[0]?.exact], [w.voucher, true])
  })

  await t.test('the selected team is the boundary in both directions, for comments and fields too', async () => {
    const projectsOf = async (result: EntitySearchResponse) => new Set((await prisma.task.findMany({
      where: { id: { in: ids(result) } }, select: { projectId: true } })).map((task) => task.projectId))
    const owenA = await search(w.actor(w.owen.id, w.teamA.id, true), { query: 'fakturace', kinds: 'ticket',
      limit: '50' })
    assert.deepEqual(await projectsOf(owenA), new Set([w.work.id, w.secret.id]))
    const owenB = await search(w.actor(w.owen.id, w.teamB.id, true), { query: 'fakturace', kinds: 'ticket',
      limit: '50' })
    assert.deepEqual(await projectsOf(owenB), new Set([w.sibling.id]))
    assert.deepEqual(ids(await search(w.actor(w.dev.id, w.teamB.id), { query: 'reconciliation', kinds: 'ticket' })),
      [])
    assert.deepEqual(ids(await search(w.actor(w.owen.id, w.teamB.id, true), { query: w.voucher, kinds: 'ticket' })),
      [])
  })

  await t.test('TK-F10: the ticket list ticket_search reads finds the same set as the shared search', async () => {
    const viewer = { isOrganizationAdmin: false, organizationId: w.org.id, teamId: w.teamA.id, userId: w.ben.id }
    const projectIds = await listAccessibleProjectIds(prisma, viewer)
    for (const query of ['rounding', 'voucher', 'fakturace', 'grünwald', 'ENG-77', 'оплата']) {
      const shared = ids(await search(ben(), { query, kinds: 'ticket', limit: '50' }))
      const listed = (await searchProjectTasks(prisma, w.org.id, { text: query, limit: 50 }, {
        projectIds,
        teamId: w.teamA.id,
        viewer: w.ben.id,
        isReadable: async (task) => await runIsSearchSafe(prisma, {
          runId: task.runId, organizationId: w.org.id, teamId: w.teamA.id, viewer: w.ben.id,
        }) && canUserReadRunDerivedRecord(prisma, { organizationId: w.org.id, runId: task.runId,
            uoaIdentity: undefined, userId: w.ben.id }),
      })).data.map((task) => task.id)
      assert.deepEqual(new Set(listed), new Set(shared), query)
    }
  })

  await t.test('O-H: removing every hidden twin leaves the answer byte for byte the same', async () => {
    const params = { query: 'rounding', kinds: 'ticket', limit: '5', mode: 'hybrid' }
    const before = await search(ben(), params)
    await prisma.task.deleteMany({ where: { id: { in: w.twins } } })
    assert.deepEqual(await search(ben(), params), before)
  })

  await t.test('TK-J8: a person who loses the project finds nothing of it on the next read', async () => {
    const first = await search(ben(), { query: 'rounding', kinds: 'ticket', limit: '2' })
    assert.ok(first.next)
    await prisma.projectMember.deleteMany({ where: { projectId: w.work.id, userId: w.ben.id } })
    assert.deepEqual((await only('rounding')).hits, [])
    assert.deepEqual((await only(`ticket:${w.voucher}`)).hits, [])
    const continued = await search(ben(), { query: 'rounding', kinds: 'ticket', limit: '2', cursor: first.next! })
    assert.deepEqual(continued.hits, [])
    assert.deepEqual(ticketCoverage(continued), { kind: 'ticket', state: 'searched', more: false })
  })
})
