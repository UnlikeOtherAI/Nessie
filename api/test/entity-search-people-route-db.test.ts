import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { createLivePersonDisplayResolver } from '@nessie/team-admin'
import type { AuthorizedActionContext, EntitySearchResponse } from '@nessie/schemas'

import { registerSearchRoutes } from '../src/routes/search.js'
import type { RouteDeps } from '../src/routes/types.js'

/**
 * People, agents, projects and apps in `GET /api/v1/messaging/search` (ontology step 2,
 * tranche T5; evals PT-F1, PT-F2, PT-H1, AG-F1–F5, AG-H1).
 *
 * An organisation no identity provider binds, so the roster is the install's
 * own accounts. Team A: Ada, Jiří, Анна, Pía and Owen (an organisation admin
 * seated in both teams), with Dee deactivated. Olga is in the organisation but
 * in no team: the old agent arm found her. Team B: Dev and a cluster of
 * lookalikes that outscore every readable row. Reed is team A's agent, Ivo is
 * Ada's private agent; team B has its own Reed. Every readable project and app
 * has hidden twins: in team B, deleted, protected, or another organisation's.
 */

const dbTest = process.env.DATABASE_URL ? test : test.skip
/** At least three times the largest page the hidden-twin check asks for. */
const CLUSTER = 7

const seed = async (prisma: PrismaClient) => {
  const suffix = randomUUID().slice(0, 8)
  // Letters only, so a name stays one word to every tokenizer.
  const tag = suffix.replace(/\d/g, (digit) => 'ghijklmnop'[Number(digit)]!)
  const org = await prisma.organization.create({ data: { name: `people-search-${suffix}` } })
  const otherOrg = await prisma.organization.create({ data: { name: `people-search-other-${suffix}` } })
  const person = async (key: string, displayName: string, role: 'admin' | 'member' = 'member',
    deactivated = false) => {
    const user = await prisma.user.create({
      data: { displayName, email: `${key}-${suffix}@people-search.test` },
    })
    await prisma.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role,
      ...(deactivated ? { deactivatedAt: new Date() } : {}) } })
    return user
  }
  const ada = await person('ada', 'Ada Lovelace')
  const jiri = await person('jiri', 'Jiří Dvořák')
  const anna = await person('anna', 'Анна Петрова')
  const pia = await person('pia', 'Pía Rasmussen')
  const owen = await person('owen', 'Owen Admin', 'admin')
  const dee = await person('dee', 'Ada Deactivated', 'member', true)
  const olga = await person('olga', 'Ada Orgwide')
  const dev = await person('dev', 'Ada Lovelock')
  const lookalikes = []
  for (let index = 0; index < CLUSTER; index += 1) {
    lookalikes.push(await person(`twin${index}`, 'Ada Lovelace Lovelace'))
  }
  const users = [ada, jiri, anna, pia, owen, dee, olga, dev, ...lookalikes]

  const teamWith = async (name: string, memberIds: string[]) => {
    const home = await prisma.project.create({ data: { organizationId: org.id, name: `${name} home` } })
    const team = await prisma.team.create({ data: { name, projectId: home.id } })
    await prisma.project.update({ where: { id: home.id }, data: { teamId: team.id, channelRoot: true } })
    await prisma.teamMember.createMany({ data: memberIds.map((userId) => ({ teamId: team.id, userId })) })
    const general = await prisma.channel.create({ data: {
      organizationId: org.id, teamId: team.id, projectId: home.id, label: `general-${tag}`, slug: `general-${tag}`,
      visibility: 'public', members: { create: memberIds.map((userId) => ({ userId })) },
    } })
    return { team, home, general }
  }
  const a = await teamWith(`A ${suffix}`, [ada.id, jiri.id, anna.id, pia.id, owen.id, dee.id])
  const b = await teamWith(`B ${suffix}`, [dev.id, owen.id, ...lookalikes.map((user) => user.id)])
  // The direct conversation Jiří already has with Ada is where her card opens.
  const dm = await prisma.channel.create({ data: {
    organizationId: org.id, teamId: a.team.id, projectId: a.home.id, label: 'ada-jiri', type: 'dm',
    visibility: 'private', dmKey: [org.id, a.team.id, ...[ada.id, jiri.id].sort()].join(':'),
    members: { create: [{ userId: ada.id }, { userId: jiri.id }] },
  } })

  const agent = async (team: typeof a, name: string, role: string,
    extra: { ownerUserId?: string; deleted?: boolean; bound?: boolean } = {}) => {
    const created = await prisma.agent.create({ data: {
      name, role, organizationId: org.id, teamId: team.team.id,
      ...(extra.ownerUserId ? { visibility: 'private' as const, ownerUserId: extra.ownerUserId } : {}),
      ...(extra.deleted ? { deletedAt: new Date() } : {}),
    } })
    if (extra.bound ?? !extra.ownerUserId) {
      await prisma.agentBinding.create({ data: { agentId: created.id, channelId: team.general.id } })
    }
    return created
  }
  const reed = await agent(a, `Reed ${tag}`, 'Faktury a účetnictví')
  const ivo = await agent(a, `Ivo ${tag}`, 'Faktury pro Adu', { ownerUserId: ada.id })
  const retired = await agent(a, `Reed retired ${tag}`, 'Faktury', { deleted: true })
  const reedB = await agent(b, `Reed ${tag}`, 'Faktury a účetnictví')
  const agentTwins = []
  for (let index = 0; index < CLUSTER; index += 1) {
    // An agent's name is unique in its team.
    const twin = `Reed ${tag} Reed ${'abcdefghijklmnop'[index]}`
    agentTwins.push(await agent(b, twin, 'Faktury faktury'))
    agentTwins.push(await agent(a, twin, 'Faktury faktury', { ownerUserId: ada.id }))
  }

  const project = async (team: typeof a, name: string, extra: {
    visibility?: 'public' | 'protected'; members?: string[]; deleted?: boolean; description?: string
  } = {}) => prisma.project.create({ data: {
    organizationId: org.id, teamId: team.team.id, name, visibility: extra.visibility ?? 'public',
    description: extra.description ?? null,
    ...(extra.deleted ? { deletedAt: new Date() } : {}),
    members: { create: (extra.members ?? []).map((userId) => ({ userId })) },
  } })
  const ledger = await project(a, `Faktury ${tag}`, { members: [ada.id, jiri.id],
    description: 'Vydané faktury a jejich splatnost' })
  const vault = await project(a, `Trezor ${tag}`, { visibility: 'protected', members: [ada.id],
    description: 'Faktury od dodavatelů' })
  const removed = await project(a, `Faktury smazané ${tag}`, { deleted: true, members: [ada.id, jiri.id] })
  const projectB = await project(b, `Faktury ${tag}`, { members: [dev.id] })
  const projectTwins = []
  for (let index = 0; index < CLUSTER; index += 1) {
    projectTwins.push(await project(b, `Faktury ${tag} faktury`, { visibility: 'protected' }))
  }

  const app = async (organizationId: string, label: string, extra: { ownerUserId?: string } = {}) =>
    prisma.mcpCatalogEntry.create({ data: {
      organizationId, name: `${label}-${randomUUID()}`, label, description: 'Invoices and receipts',
      protocol: 'http', authMethod: 'none', createdBy: randomUUID(),
      moderationState: extra.ownerUserId ? 'curated' : 'approved', trustLevel: 'community',
      visibility: extra.ownerUserId ? 'private' : 'public', status: extra.ownerUserId ? 'draft' : 'published',
      ownerUserId: extra.ownerUserId ?? null, primaryCategory: 'development',
    }, select: { id: true } })
  const fakturoid = await app(org.id, `Fakturoid ${tag}`)
  const draft = await app(org.id, `Fakturoid ${tag} draft`, { ownerUserId: ada.id })
  const foreign = await app(otherOrg.id, `Fakturoid ${tag}`)

  const actor = (userId: string, teamId: string, admin = false): AuthorizedActionContext => ({
    actor: { actorType: 'user', actorId: userId, roles: [admin ? 'admin' : 'member'] },
    tenant: { organizationId: org.id, projectId: null, teamId },
    actionContext: { requestId: randomUUID() },
  }) as AuthorizedActionContext
  const removeTwins = async () => {
    await prisma.agent.deleteMany({ where: { id: { in: agentTwins.map((row) => row.id) } } })
    await prisma.project.deleteMany({ where: { id: { in: projectTwins.map((row) => row.id) } } })
    await prisma.teamMember.deleteMany({ where: { userId: { in: lookalikes.map((user) => user.id) } } })
  }
  const cleanup = async () => {
    await prisma.mcpCatalogEntry.deleteMany({ where: { organizationId: { in: [org.id, otherOrg.id] } } })
    await prisma.organization.deleteMany({ where: { id: { in: [org.id, otherOrg.id] } } })
    await prisma.user.deleteMany({ where: { id: { in: users.map((user) => user.id) } } })
  }
  return {
    tag, ada, jiri, anna, pia, owen, dee, olga, dev, lookalikes, teamA: a.team, teamB: b.team, dm,
    reed, ivo, retired, reedB, ledger, vault, removed, projectB, fakturoid, draft, foreign,
    actor, removeTwins, cleanup,
  }
}

dbTest('people, agents, projects and apps are admitted inside every candidate query', async (t) => {
  const prisma = new PrismaClient()
  const w = await seed(prisma)
  let current = w.actor(w.jiri.id, w.teamA.id)
  const app = Fastify({ logger: false })
  registerSearchRoutes(app, {
    prisma,
    authSecret: 'people-search-route-test-secret',
    personDisplays: createLivePersonDisplayResolver(),
    requireActorContext: () => current,
    requireUserActor: () => true,
    sharedModelClient: null,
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
  const jiri = () => w.actor(w.jiri.id, w.teamA.id)
  const ada = () => w.actor(w.ada.id, w.teamA.id)

  await t.test('a person is found by name, without diacritics, misspelt, in Cyrillic and by email', async () => {
    for (const [query, expected] of [
      ['Ada Lovelace', w.ada.id], ['jiri dvorak', w.jiri.id], ['Dvořák', w.jiri.id], ['Lovelce', w.ada.id],
      ['анна', w.anna.id], ['Петрова', w.anna.id], ['pia', w.pia.id], ['Rasmusen', w.pia.id],
      [w.pia.email!, w.pia.id],
    ] as const) {
      const result = await search(jiri(), { query, kinds: 'person' })
      // Under any-word coverage, the person matching the most query tokens ranks first.
      assert.equal(ids(result)[0], expected, query)
    }
    const [card] = (await search(jiri(), { query: 'ada lovelace', kinds: 'person' })).hits
    assert.deepEqual(card?.card, {
      ref: { kind: 'person', id: w.ada.id }, title: 'Ada Lovelace', context: w.ada.email, state: null,
      updatedAt: null, destination: `/channels/${w.dm.id}`,
      visual: { type: 'person', avatarAttachmentId: null, avatarUrl: null },
    })
    assert.deepEqual(card?.passage, { text: 'Ada Lovelace', field: 'name', label: null })
  })

  await t.test('the team roster admits: no deactivated, team-less or other-team people, for an admin too',
    async () => {
      const inA = await search(jiri(), { query: 'ada', kinds: 'person', limit: '50' })
      assert.deepEqual(ids(inA), [w.ada.id])
      const owenA = await search(w.actor(w.owen.id, w.teamA.id, true), { query: 'ada', kinds: 'person', limit: '50' })
      assert.deepEqual(ids(owenA), [w.ada.id])
      const owenB = await search(w.actor(w.owen.id, w.teamB.id, true), { query: 'ada lovelock', kinds: 'person' })
      assert.equal(ids(owenB)[0], w.dev.id)
      assert.ok(!ids(owenB).includes(w.ada.id))
      const crossing = await search(w.actor(w.owen.id, w.teamB.id, true), { query: 'jiri', kinds: 'person' })
      assert.deepEqual(ids(crossing), [])
      const dev = await search(w.actor(w.dev.id, w.teamB.id), { query: 'Lovelace', kinds: 'person', limit: '50' })
      assert.ok(!ids(dev).includes(w.ada.id))
    })

  await t.test('an agent is found by name or by role, with and without diacritics, misspelt', async () => {
    for (const query of [`reed ${w.tag}`, 'účetnictví', 'ucetnictvi', 'ucetnicvi']) {
      const result = await search(jiri(), { query, kinds: 'agent' })
      assert.deepEqual(ids(result), [w.reed.id], query)
    }
    const [hit] = (await search(jiri(), { query: 'ucetnictvi', kinds: 'agent' })).hits
    assert.equal(hit?.card.destination, `/admin/agents/${w.reed.id}`)
    assert.equal(hit?.card.context, 'Faktury a účetnictví')
    assert.deepEqual(hit?.passage, { text: 'Faktury a účetnictví', field: 'role', label: null })
  })

  await t.test('a private agent is its owner\'s alone; another team\'s and a deleted agent are nobody\'s',
    async () => {
      const ben = await search(jiri(), { query: 'ivo', kinds: 'agent' })
      assert.deepEqual(ids(ben), [])
      const benTagged = await search(jiri(), { query: `ivo ${w.tag}`, kinds: 'agent' })
      assert.ok(!ids(benTagged).includes(w.ivo.id))
      const owner = await search(ada(), { query: `ivo ${w.tag}`, kinds: 'agent' })
      assert.equal(ids(owner)[0], w.ivo.id)
      const admin = await search(w.actor(w.owen.id, w.teamA.id, true), { query: `reed ${w.tag}`, kinds: 'agent',
        limit: '50' })
      assert.ok(!ids(admin).includes(w.reedB.id) && !ids(admin).includes(w.retired.id))
      const inB = await search(w.actor(w.dev.id, w.teamB.id), { query: 'ucetnictvi', kinds: 'agent' })
      assert.deepEqual(ids(inB), [w.reedB.id])
    })

  await t.test('projects: a protected one is a limited card, deleted and other-team ones are absent', async () => {
    const result = await search(jiri(), { query: 'faktury', kinds: 'project', limit: '2' })
    assert.deepEqual(ids(result), [w.ledger.id, w.vault.id])
    assert.deepEqual(coverage(result, 'project'), { kind: 'project', state: 'searched', more: false })
    const [ledger, vault] = result.hits
    assert.equal(ledger?.card.destination, `/projects/${w.ledger.id}`)
    assert.equal(ledger?.card.state, null)
    assert.equal(vault?.card.state, 'limited')
    assert.equal(vault?.card.destination, null)
    assert.equal(vault?.passage?.field, 'description')
    const owenB = await search(w.actor(w.owen.id, w.teamB.id, true), { query: `faktury ${w.tag}`, kinds: 'project',
      limit: '50' })
    assert.ok(ids(owenB).includes(w.projectB.id) && !ids(owenB).includes(w.ledger.id))
  })

  await t.test('apps: the store\'s own rule, and the Admin section decides whether apps are searched', async () => {
    const forJiri = await search(jiri(), { query: `fakturoid ${w.tag}`, kinds: 'app', limit: '50' })
    assert.deepEqual(ids(forJiri), [w.fakturoid.id])
    const { slug } = await prisma.mcpCatalogEntry.findUniqueOrThrow({ where: { id: w.fakturoid.id },
      select: { slug: true } })
    assert.equal(forJiri.hits[0]?.card.destination, `/admin/apps/${encodeURIComponent(slug ?? w.fakturoid.id)}`)
    const forAda = await search(ada(), { query: `fakturoid ${w.tag}`, kinds: 'app', limit: '50' })
    assert.deepEqual(new Set(ids(forAda)), new Set([w.fakturoid.id, w.draft.id]))
    await prisma.teamSectionRule.create({ data: { teamId: w.teamA.id, subject: '', section: 'admin', allowed: false } })
    try {
      const closed = await search(jiri(), { query: 'fakturoid', kinds: 'app,agent' })
      assert.deepEqual(coverage(closed, 'app'), { kind: 'app', state: 'not_offered', reason: 'section_disabled' })
      assert.deepEqual(closed.hits, [])
    } finally {
      await prisma.teamSectionRule.deleteMany({ where: { teamId: w.teamA.id, section: 'admin' } })
    }
  })

  await t.test('an exact id is admitted like any hit: hidden, other-team and missing ids answer alike', async () => {
    const answer = async (query: string, kinds: string) => {
      const result = await search(jiri(), { query, kinds })
      return { hits: result.hits, coverage: result.coverage, next: result.next }
    }
    const cases: [string, string[], string][] = [
      ['person', [w.dee.id, w.olga.id, w.dev.id, w.lookalikes[0]!.id], w.ada.id],
      ['agent', [w.ivo.id, w.retired.id, w.reedB.id], w.reed.id],
      ['project', [w.removed.id, w.projectB.id], w.ledger.id],
      ['app', [w.draft.id, w.foreign.id], w.fakturoid.id],
    ]
    for (const [kind, hidden, allowed] of cases) {
      const missing = await answer(`${kind}:${randomUUID()}`, kind)
      assert.deepEqual(missing.hits, [], kind)
      for (const id of hidden) {
        assert.deepEqual(await answer(`${kind}:${id}`, kind), missing, `${kind} ${id}`)
        assert.deepEqual(await answer(id, kind), missing, `${kind} bare ${id}`)
      }
      const found = await answer(`${kind}:${allowed}`, kind)
      assert.equal(found.hits[0]?.card.ref.id, allowed, kind)
      assert.equal(found.hits[0]?.exact, true, kind)
    }
  })

  await t.test('hidden twins that outscore every readable row change nothing, and are not counted', async () => {
    const queries: [AuthorizedActionContext, Record<string, string>][] = [
      [jiri(), { query: 'ada lovelace', kinds: 'person', limit: '1' }],
      [jiri(), { query: `reed ${w.tag}`, kinds: 'agent', limit: '1' }],
      [jiri(), { query: 'faktury', kinds: 'project', limit: '2' }],
      [jiri(), { query: w.tag, kinds: 'person,agent,project,app' }],
    ]
    const before = []
    for (const [as, params] of queries) before.push(await search(as, params))
    assert.deepEqual(before.slice(0, 3).map((result) => result.coverage.filter((entry) => 'more' in entry)
      .map((entry) => 'more' in entry && entry.more)), [[false], [false], [false]])
    await w.removeTwins()
    for (const [index, [as, params]] of queries.entries()) {
      assert.deepEqual(await search(as, params), before[index], JSON.stringify(params))
    }
  })
})
