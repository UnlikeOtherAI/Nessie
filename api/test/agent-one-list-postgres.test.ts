import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { AuthorizedActionContextSchema, type AgentListRow } from '@nessie/schemas'
import { listAgentsPage, type AgentEntitlementScope, type AgentListTab } from '@nessie/team-admin'
import Fastify from 'fastify'
import { registerAgentIndexRoutes } from '../src/routes/agent-index.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import type { RouteDeps } from '../src/routes/types.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/** Every page of a list, following `nextCursor`, so a test sees the whole set. */
const readAll = async (prisma: PrismaClient, scope: AgentEntitlementScope, tab: AgentListTab, q?: string) => {
  const rows: AgentListRow[] = []
  let cursor: string | undefined
  for (let guard = 0; guard < 50; guard++) {
    const page = await listAgentsPage(prisma, scope, tab, { limit: 4, cursor, q })
    rows.push(...page.data)
    if (!page.meta.nextCursor) return { rows, total: page.meta.total }
    cursor = page.meta.nextCursor
  }
  throw new Error('the list did not end')
}

dbTest('the one Agents list is the three old tabs together, by name, searchable and paged both ways', async (t) => {
  const prisma = new PrismaClient()
  const organization = await prisma.organization.create({ data: { name: `one-list-${randomUUID()}` } })
  const otherOrganization = await prisma.organization.create({ data: { name: `one-list-other-${randomUUID()}` } })
  const [ownerId, memberId, colleagueId] = [randomUUID(), randomUUID(), randomUUID()]
  t.after(async () => {
    await prisma.agent.deleteMany({ where: { organizationId: { in: [organization.id, otherOrganization.id] } } })
    await prisma.organization.deleteMany({ where: { id: { in: [organization.id, otherOrganization.id] } } })
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, memberId, colleagueId] } } })
    await prisma.$disconnect()
  })
  await prisma.user.createMany({ data: [ownerId, memberId, colleagueId].map((id) => ({
    id, displayName: id, email: `${id}@example.test`,
  })) })
  await prisma.organizationMember.createMany({ data: [
    { organizationId: organization.id, userId: ownerId, role: 'owner' },
    { organizationId: organization.id, userId: memberId, role: 'member' },
    { organizationId: organization.id, userId: colleagueId, role: 'member' },
  ] })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Selected' } })
  const otherProject = await prisma.project.create({ data: { organizationId: organization.id, name: 'Other' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Selected' } })
  const otherTeam = await prisma.team.create({ data: { projectId: otherProject.id, name: 'Other' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.project.update({ where: { id: otherProject.id }, data: { teamId: otherTeam.id } })
  await prisma.teamMember.createMany({ data: [ownerId, memberId, colleagueId].map((userId) => ({
    teamId: team.id, userId, role: userId === ownerId ? 'owner' : 'member',
  })) })
  const room = await prisma.channel.create({ data: { organizationId: organization.id, projectId: project.id,
    teamId: team.id, label: 'General', slug: 'general' } })
  const otherRoom = await prisma.channel.create({ data: { organizationId: organization.id, projectId: otherProject.id,
    teamId: otherTeam.id, label: 'Elsewhere', slug: 'elsewhere' } })

  const make = async (data: Parameters<typeof prisma.agent.create>[0]['data'], bindTo?: string) => {
    const agent = await prisma.agent.create({ data: { organizationId: organization.id, ...data } })
    if (bindTo) await prisma.agentBinding.create({ data: { agentId: agent.id, channelId: bindTo } })
    return agent
  }
  const assistant = await make({ name: 'Personal Assistant', agentKind: 'personal_assistant', systemManaged: true,
    systemSlug: 'personal-assistant', surfacePolicy: 'dm_only', delegationMode: 'act_as_requesting_user' })
  const designer = await make({ name: 'agent designer', systemManaged: true, systemSlug: 'agent-designer' })
  // Ties on the sort key. A name is unique within a team, so a tie is a team
  // agent beside system agents (which have no team) of the same name; the id
  // decides between them.
  const ties = [
    await make({ name: 'Same', role: 'Writer', teamId: team.id, visibility: 'team' }, room.id),
    ...await Promise.all(['same', 'SAME', 'sAme'].map((name, i) =>
      make({ name, role: 'Writer', systemManaged: true, systemSlug: `same-${i}` }))),
  ]
  const researcher = await make({ name: 'Zed', role: 'Market Researcher', teamId: team.id, visibility: 'team' }, room.id)
  const percent = await make({ name: '100% sure', teamId: team.id, visibility: 'team' }, room.id)
  const mine = await make({ name: 'my notes', teamId: team.id, visibility: 'private', ownerUserId: memberId })
  const colleagues = await make({ name: 'their notes', teamId: team.id, visibility: 'private', ownerUserId: colleagueId })
  const unbound = await make({ name: 'Unbound helper', teamId: team.id, visibility: 'team' })
  const child = await make({ name: 'A child', teamId: team.id, visibility: 'team', parentAgentId: ties[0]!.id }, room.id)
  const foreign = await make({ name: 'A foreign team agent', teamId: otherTeam.id, visibility: 'team' }, otherRoom.id)
  const deleted = await make({ name: 'A deleted agent', teamId: team.id, visibility: 'team', deletedAt: new Date() }, room.id)
  const elsewhere = await prisma.agent.create({ data: { organizationId: otherOrganization.id, name: 'A other org agent',
    systemManaged: true, systemSlug: 'agent-designer' } })

  const scopeOf = (userId: string, admin: boolean): AgentEntitlementScope => ({
    organizationId: organization.id, teamId: team.id, userId, includeUnbound: admin, includeSystemManaged: true,
  })
  const viewers = [
    { name: 'member', scope: scopeOf(memberId, false), sees: [assistant, designer, ...ties, researcher, percent, mine] },
    // An owner reaches every team agent, bound or not, and nobody else's private one.
    { name: 'owner', scope: scopeOf(ownerId, true),
      sees: [assistant, designer, ...ties, researcher, percent, unbound] },
  ]
  for (const viewer of viewers) {
    const all = await readAll(prisma, viewer.scope, 'all')
    const ids = all.rows.map((row) => row.id)
    assert.equal(new Set(ids).size, ids.length, `${viewer.name}: no agent twice`)
    assert.equal(all.total, ids.length, `${viewer.name}: the total counts the list`)
    const tabs = await Promise.all((['mine', 'shared', 'built-in'] as const).map((tab) => readAll(prisma, viewer.scope, tab)))
    assert.deepEqual([...ids].sort(), tabs.flatMap((tab) => tab.rows.map((row) => row.id)).sort(),
      `${viewer.name}: the one list is exactly the three old tabs together`)
    assert.deepEqual([...ids].sort(), viewer.sees.map((agent) => agent.id).sort(), `${viewer.name}: entitlement unchanged`)
    for (const absent of [child, foreign, deleted, elsewhere, colleagues,
      ...(viewer.name === 'member' ? [unbound] : [mine])]) {
      assert.ok(!ids.includes(absent.id), `${viewer.name}: ${absent.name} stays out`)
    }
    // By lower(name), then id.
    const keys = all.rows.map((row) => [row.name.toLowerCase(), row.id] as const)
    const sorted = [...keys].sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0)
    assert.deepEqual(keys.map((key) => key[1]), sorted.map((key) => key[1]), `${viewer.name}: ordered by name, then id`)
    // Backwards from the last page returns the same pages in the same order.
    const forward: string[][] = []
    let cursor: string | undefined
    let last: Awaited<ReturnType<typeof listAgentsPage>> | undefined
    for (;;) {
      last = await listAgentsPage(prisma, viewer.scope, 'all', { limit: 3, cursor })
      forward.push(last.data.map((row) => row.id))
      if (!last.meta.nextCursor) break
      cursor = last.meta.nextCursor
    }
    const backward: string[][] = [forward.at(-1)!]
    let previous = last.meta.prevCursor
    while (previous) {
      const page = await listAgentsPage(prisma, viewer.scope, 'all', { limit: 3, cursor: previous, direction: 'backward' })
      backward.unshift(page.data.map((row) => row.id))
      previous = page.meta.prevCursor
    }
    assert.deepEqual(backward, forward, `${viewer.name}: paging backwards retraces the forward pages`)
  }

  const member = viewers[0]!.scope
  const search = async (q: string) => (await readAll(prisma, member, 'all', q)).rows.map((row) => row.id)
  assert.deepEqual((await search('SAME')).sort(), ties.map((agent) => agent.id).sort(), 'a name matches in any case')
  assert.deepEqual(await search('market res'), [researcher.id], 'the role matches too')
  assert.deepEqual(await search('%'), [percent.id], 'a wildcard character is matched as itself')
  assert.deepEqual(await search('_'), [], 'so is the single-character wildcard')
  assert.deepEqual(await search('their'), [], 'a search never widens the entitlement')
  assert.equal((await listAgentsPage(prisma, member, 'all', { q: 'same', limit: 2 })).meta.total, 4,
    'the total counts the filtered set')

  // The route: `all` and the old tabs answer, and the search box is bounded.
  const actor = AuthorizedActionContextSchema.parse({
    actor: { actorType: 'user', actorId: memberId, roles: ['member'] },
    tenant: { organizationId: organization.id, teamId: team.id },
    actionContext: { requestId: 'one-list' },
  })
  const app = Fastify()
  t.after(() => app.close())
  registerApiErrorHandler(app)
  registerAgentIndexRoutes(app, { prisma, personDisplays: { resolve: async () => [], invalidateOrganization: () => {} },
    requireActorContext: () => actor } as unknown as RouteDeps)
  const get = (query: string) => app.inject({ method: 'GET', url: `/api/agents?scope=all&${query}` })
  const listed = await get('listTab=all&limit=100&q=%20%20same%20')
  assert.equal(listed.statusCode, 200, listed.body)
  assert.equal(listed.json().meta.total, 4, 'the search text is trimmed')
  for (const tab of ['mine', 'shared', 'built-in']) assert.equal((await get(`listTab=${tab}`)).statusCode, 200, tab)
  assert.equal((await get(`listTab=all&q=${'x'.repeat(81)}`)).statusCode, 400, 'a search over 80 characters is refused')
  assert.equal((await get('listTab=all&q=')).json().meta.total, viewers[0]!.sees.length, 'an empty search is no filter')
})
